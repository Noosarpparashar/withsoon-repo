import { useState } from "react";
import { ArchitectureFigure, ArchitectureFlow } from "./AwsArchitectureDiagrams";

const basicFolders = [
  { name: "Production folder", projects: [["Production project", "BigQuery, Cloud Storage, Dataflow and Pub/Sub"]] },
  { name: "Non-production folder", projects: [["Development project", "BigQuery, Cloud Storage, Dataflow and Pub/Sub"]] },
];

const enterpriseFolders = [
  { name: "Shared Services folder", projects: [["Network project", "Shared VPC"], ["Security project", "Cloud KMS and Secret Manager"], ["Monitoring project", "Cloud Logging and Monitoring"], ["CI/CD project", "Deployment automation"]] },
  { name: "Production folder", projects: [["Data ingestion project", "Pub/Sub and Datastream"], ["Data lake project", "Raw, curated and refined Cloud Storage datasets"], ["Data processing project", "Dataflow and Dataproc"], ["Data warehouse project", "BigQuery"], ["Data orchestration project", "Cloud Composer"]] },
  { name: "Staging folder", projects: [["Staging projects", "Integration and production-like testing"]] },
  { name: "Development folder", projects: [["Development projects", "Development and validation"]] },
  { name: "Sandbox folder", projects: [["Experimental projects", "Prototypes and evaluation"]] },
];

function GcpHierarchyDiagram({ enterprise }: { enterprise: boolean }) {
  const folders = enterprise ? enterpriseFolders : basicFolders;
  return (
    <ArchitectureFigure caption={enterprise ? "Example enterprise data platform hierarchy" : "Organization, folders, projects and resources"}>
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">{enterprise ? "Organization · company.com" : "Organization"}</p>
        <p className="text-xs leading-5">Enterprise governance and policy</p>
      </div>
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {folders.map(({ name, projects }) => (
          <li key={name} className="space-y-2 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <p className="text-sm font-bold text-white">{name}</p>
            <ul className="space-y-2">
              {projects.map(([project, resources]) => (
                <li key={project} className="rounded-md border border-neutral-700 bg-neutral-900 p-2 text-xs leading-5">
                  <strong className="block text-white">{project}</strong>
                  {resources}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </ArchitectureFigure>
  );
}

function RecoveryCapacityEstimator() {
  const [backlogGb, setBacklogGb] = useState(833.33);
  const [incomingRate, setIncomingRate] = useState(115.74);
  const [clearanceMinutes, setClearanceMinutes] = useState(30);

  const minimumRate = incomingRate + (backlogGb * 1000) / (clearanceMinutes * 60);
  const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
  const inputs = [
    { label: "Accumulated backlog", unit: "GB", value: backlogGb, min: 100, max: 2000, step: 0.01, update: setBacklogGb },
    { label: "Incoming throughput", unit: "MB/s", value: incomingRate, min: 10, max: 500, step: 0.01, update: setIncomingRate },
    { label: "Target backlog clearance", unit: "min", value: clearanceMinutes, min: 10, max: 120, step: 5, update: setClearanceMinutes },
  ];

  return (
    <ArchitectureFigure caption="Disaster recovery capacity estimator">
      <div className="grid gap-3 sm:grid-cols-3">
        {inputs.map(({ label, unit, value, min, max, step, update }) => (
          <label key={label} className="space-y-2 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs">
            <span className="block font-bold text-white">{label}</span>
            <span className="block">{format.format(value)} {unit}</span>
            <input
              type="range"
              aria-label={label}
              aria-valuetext={`${format.format(value)} ${unit}`}
              min={min}
              max={max}
              step={step}
              value={value}
              onChange={(event) => update(event.currentTarget.valueAsNumber)}
              className="w-full accent-blue-400"
            />
          </label>
        ))}
      </div>
      <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-center">
        <p className="text-xs">Minimum sustained recovery throughput</p>
        <output aria-live="polite" className="text-lg font-bold text-white">{format.format(minimumRate)} MB/s</output>
      </div>
      <p className="text-xs leading-5">Assumes constant incoming traffic and immediate recovery processing. Add capacity for startup time, retries and headroom separately.</p>
    </ArchitectureFigure>
  );
}

function ServerlessBreakEvenEstimator() {
  const [activeHours, setActiveHours] = useState(450);
  const monthlyHours = 730;
  const serverlessHourlyRate = 12;
  const provisionedHourlyRate = 6;
  const serverlessCost = activeHours * serverlessHourlyRate;
  const provisionedCost = monthlyHours * provisionedHourlyRate;
  const breakEvenHours = provisionedCost / serverlessHourlyRate;
  const costDifference = Math.abs(serverlessCost - provisionedCost);
  const cheaperModel = serverlessCost < provisionedCost ? "Serverless" : "Provisioned";
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const costs = [
    { label: "Serverless", value: serverlessCost, color: "bg-blue-400" },
    { label: "Provisioned", value: provisionedCost, color: "bg-amber-400" },
  ];
  const maxCost = monthlyHours * serverlessHourlyRate;

  return (
    <ArchitectureFigure caption="Serverless vs provisioned monthly cost">
      <label className="block space-y-2 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs">
        <span className="flex justify-between gap-2">
          <strong className="text-white">Monthly active processing hours</strong>
          <span>{activeHours} hours</span>
        </span>
        <input
          type="range"
          min={0}
          max={monthlyHours}
          step={1}
          value={activeHours}
          aria-valuetext={`${activeHours} hours`}
          onChange={(event) => setActiveHours(event.currentTarget.valueAsNumber)}
          className="w-full accent-blue-400"
        />
      </label>
      <dl className="space-y-3">
        {costs.map(({ label, value, color }) => (
          <div key={label} className="space-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <dt>{label}</dt>
              <dd className="font-bold text-white">{currency.format(value)}</dd>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-neutral-700" aria-hidden="true">
              <div className={`h-full ${color}`} style={{ width: `${(value / maxCost) * 100}%` }} />
            </div>
          </div>
        ))}
      </dl>
      <output aria-live="polite" className="block text-center text-sm font-bold text-white">
        {costDifference === 0
          ? `Both options cost ${currency.format(provisionedCost)} per month.`
          : `${cheaperModel} is cheaper by ${currency.format(costDifference)} per month.`}
      </output>
      <p className="text-xs leading-5">Break-even is {breakEvenHours} active hours. This model assumes equivalent processing capacity and illustrative rates.</p>
    </ArchitectureFigure>
  );
}

const gcpFlows = {
  "q35-beam-processing": {
    caption: "Beam turns validated events into bounded, tenant-scoped streaming state",
    steps: [
      { title: "Pub/Sub or Kafka → Validate and assign event time", detail: "Verify the event contract, parse timestamps and deduplicate by stable event identity." },
      { title: "Key by tenant and account → Update state", detail: "Maintain rolling features with bounded state and timers. Join related streams within an explicit time horizon and use the appropriate reference-data version." },
      { title: "Evaluate fraud and publish aggregates", detail: "Commit decisions through a replay-safe sink. Publish provisional analytical results and apply versioned corrections when eligible late events arrive." },
    ],
  },
  "q35-outbox": {
    caption: "A transactional outbox and idempotent sink protect the committed financial effect",
    steps: [
      { title: "Source transaction → Business row and outbox row", detail: "Commit the financial change and a durable event with a stable ID in the same source transaction." },
      { title: "CDC or publisher → Pub/Sub → Dataflow", detail: "Retry publication with the same ID. Preserve the source ordering information and use managed processing recovery." },
      { title: "Destination transaction → Business effect and event ledger", detail: "Commit the effect and its unique event key together. On replay, the committed ledger entry prevents the effect from applying twice." },
    ],
  },
  "q35-serving": {
    caption: "Each serving store keeps the representation its workload needs",
    steps: [
      { title: "Pub/Sub and Dataflow → Validated events", detail: "Preserve the original event in Cloud Storage for long-term replay. Propagate event IDs and source versions into derived records." },
      { title: "Operational APIs → Spanner and Bigtable", detail: "Spanner owns financial state and decisions. Bigtable serves recent derived features. Memorystore can cache hot values with a bounded TTL." },
      { title: "Looker and analytical queries → BigQuery", detail: "Publish the fields and aggregates needed for BI. Handle corrections independently of cached and operational data." },
    ],
  },
  "q35-backpressure": {
    caption: "Independent consumers protect fraud processing while analytics catches up",
    steps: [
      { title: "Pub/Sub intake → Durable retention at two million events per second", detail: "Apply producer flow control and monitor retention and regional headroom. Preserve raw events for replay." },
      { title: "Keep fraud and archive paths running", detail: "Use independent subscriptions and processing jobs for Bigtable or Spanner and Cloud Storage. Analytics retains its own backlog when BigQuery is constrained." },
      { title: "Restore BigQuery throughput → Drain and reconcile", detail: "Fix the specific write quota or sink bottleneck. Scale analytics only as needed, verify all affected intervals and reduce excess capacity after recovery." },
    ],
  },
  "q34-ingestion": {
    caption: "A metadata registry routes each source through a reusable ingestion adapter",
    steps: [
      { title: "Metadata registry → Cloud Composer", detail: "Resolve the source adapter, tenant identity, destination, watermark or CDC position, and source-wide concurrency budget." },
      { title: "Database CDC, API extraction and file transfer", detail: "Use Datastream for supported log-based ingestion, Cloud Run Jobs for incremental APIs, and Storage Transfer Service for historical files. Throttle backfills and monitor source-log retention." },
      { title: "Cloud Storage Bronze → Dataflow or Spark → Curated tables", detail: "Land replayable raw input, validate it and publish to Iceberg or BigQuery. Advance the recovery checkpoint after verifying the required commit." },
    ],
  },
  "q34-storage-routing": {
    caption: "Storage format follows the access pattern while processing follows the workload",
    steps: [
      { title: "Cloud Storage Bronze", detail: "Preserve original files and CDC history for audit, backfill and replay." },
      { title: "Curated Silver paths", detail: "Use Spark and Iceberg for open, multi-engine datasets. Use BigQuery for SQL-centric managed tables. Dataflow continuously normalizes CDC where low latency is required." },
      { title: "BigQuery Gold → BI and analytics", detail: "Publish reporting marts and KPIs from the curated inputs. Copy only datasets or aggregates whose serving requirements justify a separate representation." },
    ],
  },
  "q34-peak-freshness": {
    caption: "Five-minute arrivals overlap while the source-to-consumer budget remains 30 minutes",
    steps: [
      { title: "Capture and schedule · 8 minutes", detail: "Budget 3 minutes for source ingestion and 5 minutes for buffering and scheduling. Keep enough capacity for overlapping batches." },
      { title: "Transform · 15 minutes", detail: "Budget 10 minutes for Spark and 5 minutes for BigQuery. A 10-minute Spark stage can overlap two batches arriving five minutes apart." },
      { title: "Validate and publish · 7 minutes", detail: "Budget 3 minutes for quality checks and publication and 4 minutes for contingency. Verify availability at the consumer boundary." },
    ],
  },
  "q34-publication": {
    caption: "Downstream dependencies advance only after validated data is published",
    steps: [
      { title: "Started → Processed", detail: "Track the run and native job outcome independently from data publication." },
      { title: "Validated → Reconciled", detail: "Check schema, tenant routing, quality and source-to-target totals. Hold the dataset if a mandatory rule fails." },
      { title: "Committed and published → Notify downstream", detail: "Record the committed version and emit the asset or dataset readiness signal only after publication succeeds." },
    ],
  },
  "q34-recovery": {
    caption: "Historical replay runs alongside live ingestion and publishes reconciled corrections",
    steps: [
      { title: "Current sources → Immutable Bronze storage", detail: "Keep landing new events. Block publication from the defective path and identify the last known good boundary." },
      { title: "Separate live processing and 24-hour replay", detail: "Protect critical live capacity and run corrected historical processing in isolated tables using independent recovery capacity." },
      { title: "Sequence-aware reconciliation → Atomic correction", detail: "Compare counts, financial totals and CDC positions. Preserve newer live updates and publish the corrected version only after validation." },
    ],
  },
  "q34-platform": {
    caption: "A shared batch platform processes tenant-scoped data from ingestion to serving",
    steps: [
      { title: "Sources → Decoupled ingestion", detail: "Use Datastream for supported databases, Cloud Run Jobs for APIs and Storage Transfer Service for historical files. Route event-driven work through Pub/Sub." },
      { title: "Bronze Cloud Storage → Silver Iceberg or BigQuery", detail: "Keep replayable raw data in tenant-scoped buckets. Spark, Dataflow or BigQuery transforms the data and publishes validated, deduplicated tables." },
      { title: "Gold BigQuery → Business consumers", detail: "Serve facts, dimensions and reporting marts. Keep operational access in a purpose-built store where warranted." },
      { title: "Controls across all layers", detail: "Use Composer and the metadata registry to coordinate work. Enforce tenant IAM, residency, quality gates, lineage and auditing." },
    ],
  },
  "q34-freshness": {
    caption: "The freshness budget spans source readiness through consumer visibility",
    steps: [
      { title: "First 5 minutes · Capture and buffer", detail: "Trigger incremental work as sources become ready. Track arrival time and verify the source boundary." },
      { title: "Next 15 minutes · Transform, validate and publish", detail: "Allow 10 minutes for processing and 5 minutes to reconcile and commit the dataset." },
      { title: "Last 10 minutes · Consumer visibility and contingency", detail: "Allow 5 minutes for serving or refresh and reserve 5 minutes for variance. Measure freshness at the published consumer-facing dataset." },
    ],
  },
  "q34-orchestration": {
    caption: "A repeatable workflow turns source readiness into a validated publication",
    steps: [
      { title: "Metadata registry → Composer DAG template", detail: "Resolve each tenant's source, schedule, ownership, priority, quality rules and destination." },
      { title: "Source readiness → Submit transformation", detail: "Use bounded task mapping and Airflow pools. Submit processing to the relevant service and track the native job ID." },
      { title: "Reconcile → Publish → Notify", detail: "Commit validated output atomically and notify downstream dependencies. Keep backfills in separate capacity or queues." },
    ],
  },
  "q35-fanout": {
    caption: "Independent subscriptions multiply delivery throughput at peak",
    steps: [
      { title: "Publish 1 GB/s to Pub/Sub", detail: "One million events per second at 1 KB per event gives an input payload rate of 1 GB/s." },
      { title: "Three independent subscriptions → 1 GB/s each", detail: "Fraud detection, analytics and archival each read the full stream and maintain their own backlog." },
      { title: "Plan for 4 GB/s of aggregate messaging payload", detail: "Budget 1 GB/s of publishing plus 3 GB/s of deliveries. Size and verify publisher and subscriber quotas separately." },
    ],
  },
  "q35-fraud": {
    caption: "The fraud pipeline updates account state and commits each decision idempotently",
    steps: [
      { title: "Transaction → Validate and deduplicate", detail: "Verify the event contract and stable event identity before updating rolling features." },
      { title: "Key by account → Update state and evaluate", detail: "Use Beam state and timers for recent counts, amounts, locations and failures. Evaluate rules or the model against the updated features." },
      { title: "Commit decision → Notify the operational system", detail: "Use a transactional idempotency record where required and a stable notification key to make retries safe." },
    ],
  },
  "q35-watermark": {
    caption: "Early results remain provisional while late events can update the window",
    steps: [
      { title: "Window open → Emit early results", detail: "Use a processing-time trigger for fast provisional output while the event-time window is still open." },
      { title: "Watermark passes window end → Emit on-time result", detail: "Use the watermark to estimate input completeness. Keep state for the configured allowed-lateness interval if the workload needs corrections." },
      { title: "Late arrival → Apply a versioned correction", detail: "Upsert eligible corrections until the window expires. Route events arriving beyond the retained interval to historical reconciliation." },
    ],
  },
  "q33-pipeline-cost": {
    caption: "A single pipeline incurs charges across processing and dependent services",
    steps: [
      { title: "Pub/Sub → Publish and deliver", detail: "Count bytes published and delivered to each subscription. Include applicable retention, retries and transfer." },
      { title: "Dataflow → Process and write", detail: "Count processing resources, shuffle or Streaming Engine usage, and any applicable disk, logging and transfer charges." },
      { title: "BigQuery → Ingest, store and query", detail: "Include ingestion and storage, plus the downstream query costs or capacity consumed by the workload." },
    ],
  },
  "q33-colocation": {
    caption: "Compatible regional placement reduces unnecessary data movement",
    steps: [
      { title: "Cloud Storage source in us-central1", detail: "Keep the input and temporary objects in an approved location for the workload." },
      { title: "Dataproc processing in us-central1", detail: "Run compute close to the input and inspect regional transfer SKUs for the actual read and write paths." },
      { title: "BigQuery destination in us-central1", detail: "Use a compatible dataset location and keep disaster recovery copies required by the business." },
    ],
  },
  "q33-variance": {
    caption: "Separate expected growth from the cost increase that needs investigation",
    steps: [
      { title: "$50,000 baseline → $55,000 volume-adjusted expectation", detail: "At the previous unit cost, 10% more data would add about $5,000 under the linear assumption." },
      { title: "$90,000 actual → $35,000 above the volume baseline", detail: "Drill down into service, SKU, project and usage drivers. Compare invoice credits, discounts and effective rates." },
      { title: "Attribute to workloads → Validate and prevent recurrence", detail: "Join with job and resource identifiers where available, allocate shared costs explicitly, and verify remediation against net billing and SLA metrics." },
    ],
  },
  "q33-observability": {
    caption: "Billing, workload usage and SLA signals inform cost decisions",
    steps: [
      { title: "Collect billing and operational evidence", detail: "Export Cloud Billing data to BigQuery and collect Monitoring metrics, job usage, labels and pipeline execution metadata." },
      { title: "Attribute and normalize cost", detail: "Group spend by project, service and SKU, then allocate it to workloads where identifiers are available. Track cost per TB, event or validated delivery." },
      { title: "Prioritize changes against SLA signals", detail: "Compare unit costs with freshness, throughput and quality. Rank opportunities by expected savings, implementation effort and service risk." },
    ],
  },
  "q33-partition-pruning": {
    caption: "A date filter lets BigQuery read just the partition for the report",
    steps: [
      { title: "Before → Recompute every business date", detail: "The original job aggregates 365 days, then the downstream report selects a single day." },
      { title: "After → Filter the partition before aggregation", detail: "Use transaction_date = @business_date so only the qualifying daily partition is scanned." },
      { title: "Verify the same daily result and measure usage", detail: "Compare counts and totals, use a dry run for estimated bytes, and measure slot demand and cost under the workload's pricing model." },
    ],
  },
  "q33-rollout": {
    caption: "An optimization is promoted after cost, correctness and SLA checks",
    steps: [
      { title: "Measure a baseline → Choose an optimization", detail: "Record cost per successful delivery, processing volume, latency, freshness, quality and recovery requirements." },
      { title: "Test representative inputs → Roll out gradually", detail: "Compare output and cost at equivalent volume. Use measured performance and guardrails to decide whether the change is ready for production." },
      { title: "Track production savings and regressions", detail: "Promote if savings persist and the SLA holds. Roll back if the change regresses data correctness, latency or reliability." },
    ],
  },
  "q32-manifest": {
    caption: "A Cloud Storage manifest publishes a complete batch in one conditional update",
    steps: [
      { title: "Write immutable batch objects", detail: "Stage the files for a deterministic batch ID. The existing manifest keeps consumers on the last published batch." },
      { title: "Validate all files → Update the manifest", detail: "Point the manifest at the complete batch and use the previous object generation as a precondition. Verify the latest manifest if the update times out or conflicts." },
      { title: "Consumers read the committed manifest", detail: "Read only the referenced immutable files. Retain previous versions as required for recovery and in-flight readers." },
    ],
  },
  "q32-checkpoint-gap": {
    caption: "A retry verifies the destination commit before advancing a stale checkpoint",
    steps: [
      { title: "Checkpoint 1000 → Process offsets 1001–2000", detail: "Bind the input interval to a deterministic batch ID and commit the output." },
      { title: "Destination committed → Pipeline crashes", detail: "The checkpoint still reads 1000. The next attempt sees the same source interval." },
      { title: "Restart → Check commit evidence → Advance to 2000", detail: "If the batch already committed, verify it and advance the checkpoint. If the destination has no commit, retry the batch through an idempotent write." },
    ],
  },
  "q32-dependencies": {
    caption: "Provision shared foundations before deploying data workloads",
    steps: [
      { title: "Organization policies and projects → APIs, IAM and networking", detail: "Create the foundations and approved network paths. Set up service accounts and required keys." },
      { title: "Storage and messaging → Processing and orchestration", detail: "Use resource references within each Terraform state. Across separate states, deploy in dependency order and pass approved outputs." },
      { title: "Monitoring and verification", detail: "Configure alerts and validate each environment. During recovery, compare restored state with surviving resources before proposing changes." },
    ],
  },
  "q32-release": {
    caption: "A pipeline release advances through compatibility and data validation gates",
    steps: [
      { title: "Review code → Run CI → Build immutable artifacts", detail: "Check the code and infrastructure, then build versioned Spark, container or Dataflow artifacts." },
      { title: "Integration and contract checks → Staged deployment", detail: "Validate schema compatibility, expected outputs and reconciliation in isolation before running a canary or shadow release." },
      { title: "Verify production signals → Promote or recover", detail: "Check downstream freshness, quality and latency. If a gate fails, choose a compatible code rollback, state replay, data repair or corrective release." },
    ],
  },
  "q32-shadow-release": {
    caption: "Production and shadow jobs compare equivalent inputs through independent subscriptions",
    steps: [
      { title: "Pub/Sub transactions → Two subscriptions", detail: "The production subscription sends events to Dataflow v1 and its production table. The separate shadow subscription sends comparable events to Dataflow v2 and an isolated shadow table." },
      { title: "Compare the same input interval", detail: "Align event boundaries. Compare counts, financial aggregates, data quality and latency to judge the new version." },
      { title: "Validation passes → Controlled promotion", detail: "Transfer responsibility for production writes at the approved boundary. Preserve a replay and recovery path." },
    ],
  },
  "q32-standby": {
    caption: "A warm standby can take over processing using replicated data and recovery metadata",
    steps: [
      { title: "Source systems → Primary region", detail: "Operational databases, applications and event producers feed the active processing environment." },
      { title: "Primary region → Recovery region", detail: "Replicate protected datasets and retain accessible inputs, checkpoint or commit metadata, deployment artifacts and configuration." },
      { title: "Activate the warm standby", detail: "Verify quotas, keys and connectivity, fence the primary writer, and resume from the last verified recovery point." },
    ],
  },
  "q32-processing": {
    caption: "A durable commit record makes replay safe if checkpoint advancement fails",
    steps: [
      { title: "Read a bounded input range → Stage and validate", detail: "Use an immutable batch, CDC interval or replayable subscription. Keep the same logical batch identity on retry." },
      { title: "Publish atomically → Record the committed batch", detail: "Write idempotently and use a durable record or destination evidence that can identify a previous commit." },
      { title: "Reconcile → Advance the checkpoint", detail: "Verify published counts and invariants. If a retry finds an existing commit, reconcile it and finish advancing the checkpoint without duplicating the write." },
    ],
  },
  "q32-deployment": {
    caption: "Versioned artifacts and infrastructure definitions support reproducible deployments in both regions",
    steps: [
      { title: "Git → Automated tests and policy checks", detail: "Validate Terraform plans, pipeline logic, data contracts and state compatibility." },
      { title: "Build and retain immutable artifacts", detail: "Publish versioned images, JARs and templates. Protect the state backend and make approved artifacts available from the recovery region." },
      { title: "Deploy to primary and standby", detail: "Use region-specific configuration, approved workload identities and staged rollouts. Verify which code and schema versions can be restored together." },
    ],
  },
  "q32-failover": {
    caption: "Failover transfers writer ownership before replay and validated publication",
    steps: [
      { title: "Declare the outage → Verify the recovery point", detail: "Assess replication lag and standby readiness. Confirm recoverable data, capacity, keys and network access." },
      { title: "Fence the primary writer → Promote standby", detail: "Transfer writer authority using a durable lease or failover epoch. Redirect producers and resume from the verified boundary." },
      { title: "Replay and validate → Reopen consumption", detail: "Reconcile outputs and verify consumer-visible freshness before publishing. For failback, resynchronize from the active region and repeat the controlled writer handoff." },
    ],
  },
  "q31-correlation": {
    caption: "A shared run ID connects orchestration, native jobs and incident evidence",
    steps: [
      { title: "Composer creates RUN_101", detail: "Keep the logical run ID across retries and assign each attempt its own ID." },
      { title: "Dataflow DF01 and Dataproc SP01 → BigQuery BQ01", detail: "Propagate the shared ID where supported. Persist native job IDs, project, location and time bounds alongside the run." },
      { title: "Monitoring alert → Execution metadata → Logs and audit events", detail: "Resolve the affected run from service resources and time bounds. Query structured logs for failures and use audit log principal, resource and timestamp fields to check related activity." },
    ],
  },
  "q31-bottlenecks": {
    caption: "Compare stage metrics and throughput to locate the first constrained component",
    steps: [
      { title: "Check source capture and intake", detail: "Compare Pub/Sub publish and consumption rates, backlog age, and Datastream capture and destination latency. Identify whether the backlog starts at the source." },
      { title: "Check processing and downstream writes", detail: "Compare Dataflow system lag and watermark age with stage throughput and sink errors. For Dataproc, inspect executor skew, GC, spill and I/O." },
      { title: "Check BigQuery and consumer freshness", detail: "Compare queue time and runnable units with reservation utilization. Verify when validated data is visible to consumers before choosing a scaling or recovery action." },
    ],
  },
  "q31-delivery": {
    caption: "A delivery counts toward the SLO only when consumers can use validated data",
    steps: [
      { title: "Expected delivery → Confirm input and deadline", detail: "Use the schedule, source checkpoint or delivery manifest to determine what is due and by when." },
      { title: "Check mandatory quality and reconciliation", detail: "Confirm completeness and correctness for the expected batch or source interval." },
      { title: "Verify publication and consumer access", detail: "Count a successful delivery only when consumers can access the validated output within the agreed window." },
    ],
  },
  "q31-investigation": {
    caption: "Trace a silent failure backward from the dashboard to the source",
    steps: [
      { title: "BI dashboard → BigQuery Gold", detail: "Check cache age, filters and metric definitions. Verify the latest published aggregate and its source partition." },
      { title: "BigQuery Silver → Dataflow or Dataproc", detail: "Check completeness, deduplication, stage counts, rejected records and checkpoint movement." },
      { title: "Cloud Storage or Pub/Sub → Datastream and source", detail: "Compare files or messages with the expected source interval and validate CDC positions. Use the first divergence to scope remediation and replay." },
    ],
  },
  "q31-observability": {
    caption: "Central observability connects pipeline telemetry to business data health",
    steps: [
      { title: "Ingestion, orchestration and processing", detail: "Pub/Sub, Datastream, Composer, Dataflow, Dataproc and BigQuery emit native telemetry. Instrumented stages publish execution events with shared run identifiers." },
      { title: "Collect metrics, logs and execution records", detail: "Use Cloud Monitoring for metrics, Cloud Logging for structured logs, Cloud Audit Logs for activity evidence and BigQuery for execution and quality history." },
      { title: "Evaluate freshness, correctness and cost", detail: "Combine quality and reconciliation results, delivery SLOs, anomaly baselines and lineage to identify business impact." },
      { title: "Dashboards, incidents and recovery", detail: "Route actionable alerts to dataset owners and on-call teams. Validate and reconcile replayed data before republishing it." },
    ],
  },
  "q31-quality": {
    caption: "Critical quality rules gate publication and verified freshness",
    steps: [
      { title: "Raw batch → Validate against the data contract", detail: "Check schema and record rules, then reconcile the dataset with the agreed source batch or CDC boundary." },
      { title: "Branch according to quality results", detail: "Publish validated output and update its freshness status if critical checks pass. Quarantine affected output, block publication and notify the owner if a critical check fails." },
      { title: "Record validation outcomes", detail: "Persist rule results, counts and the run ID for successful, warning and failed outcomes. Use the results to guide recovery." },
    ],
  },
  "q31-impact": {
    caption: "Lineage links a transformation defect to affected dashboards",
    steps: [
      { title: "PostgreSQL → Datastream → Bronze Cloud Storage", detail: "Use source and raw-zone evidence to verify that the expected records reached ingestion." },
      { title: "Dataflow → Silver BigQuery transactions", detail: "An incorrect customer filter drops valid records. Compare the job version and reconciliation totals to locate the defect." },
      { title: "Gold financial metrics → Downstream consumers", detail: "Trace the incomplete output to the revenue dashboard, risk dashboard and customer report. Use the lineage to scope reprocessing and notify owners." },
    ],
  },
  "q30-catalog": {
    caption: "Knowledge Catalog brings metadata from distributed assets into one inventory",
    steps: [
      { title: "BigQuery, Cloud Storage, operational databases and external systems", detail: "Use native discovery for supported assets and custom entries or metadata ingestion for external systems." },
      { title: "Knowledge Catalog → Technical and business context", detail: "Link schemas and locations to owners, stewards, glossary terms and sensitivity. Add quality and lineage information." },
      { title: "Governance metadata → Enforced controls", detail: "Map approved classifications to data policies and IAM, retention to lifecycle rules, and quality requirements to publication gates." },
    ],
  },
  "q30-pii-discovery": {
    caption: "Discovery profiles guide targeted PII inspection and remediation",
    steps: [
      { title: "BigQuery tables and Cloud Storage assets", detail: "Configure discovery for supported assets at organization, folder or project scope." },
      { title: "Sensitive Data Protection → Profiles and findings", detail: "Use profiles to identify sensitive assets at scale. Inspect selected assets with built-in or custom infoTypes for detailed findings." },
      { title: "Restricted governance inventory → Approved remediation", detail: "Record classifications and findings, then apply approved masking, column access, tokenization or other required controls." },
    ],
  },
  "q30-privacy-techniques": {
    caption: "Five ways to transform or represent a synthetic identifier",
    steps: [
      { title: "Masking → XXXXXX234F", detail: "Show only the approved characters for display." },
      { title: "Hashing → One-way digest", detail: "Support matching without authorized reversal. Use a keyed hash for predictable identifiers." },
      { title: "Encryption → Ciphertext", detail: "Recover the original through an authorized decryption operation." },
      { title: "Tokenization → TOK_782941", detail: "Use a surrogate identifier. Recovery depends on whether the tokenization scheme supports it." },
      { title: "Pseudonymization → CUSTOMER_001", detail: "Replace direct identifiers. Keep any mapping or other re-identification information separate and protected." },
    ],
  },
  "q30-record-trace": {
    caption: "Record traceability connects a CDC event to the dashboard contribution",
    steps: [
      { title: "Source change → Raw evidence", detail: "Customer C101, event CDC_EVENT_987654 and source position 0/16B6C50 identify the change. Record the raw Cloud Storage object." },
      { title: "Dataflow → BigQuery silver", detail: "Capture the processing run, transformation version, status and destination key for the validated customer record." },
      { title: "BigQuery gold → Looker", detail: "Preserve the contributing snapshot, SQL and semantic model version so the record's role in an aggregate can be investigated." },
    ],
  },
  "q30-eu-boundary": {
    caption: "An EU residency boundary covers processing, storage and secondary copies",
    steps: [
      { title: "Approved EU sources → Ingestion and processing", detail: "Place Datastream, Pub/Sub message storage and processing workloads in approved locations. Verify workers, staging, temporary files and endpoints." },
      { title: "EU BigQuery and Cloud Storage → Approved recovery and governance", detail: "Keep replicas, backups, log buckets and sensitive-data results in approved locations. Use compatible KMS locations and validate restore targets." },
      { title: "Control transfers and administrative access", detail: "Apply location policies, scoped IAM, service perimeters, egress controls and approval workflows. Validate the permitted paths and monitor for drift." },
    ],
  },
  "q30-classification": {
    caption: "Sensitive-data findings inform approved protection policies",
    steps: [
      { title: "Discover assets → Profile and inspect", detail: "Find supported BigQuery, Cloud Storage and database assets. Inspect selected data for identifiers and financial fields." },
      { title: "Classify → Publish metadata", detail: "Record sensitivity, asset ownership and findings in the catalog or centralized results. Refer ambiguous or high-risk classifications for review." },
      { title: "Enforce → Verify continuously", detail: "Apply approved IAM, masking, encryption and column policies. Recheck coverage when new assets or schema changes introduce sensitive data." },
    ],
  },
  "q30-lineage": {
    caption: "Lineage traces a financial dashboard back to its transactional source",
    steps: [
      { title: "PostgreSQL → Datastream → Cloud Storage", detail: "Capture changes to customer and transaction tables and land raw CDC events." },
      { title: "Cloud Storage → Dataflow → BigQuery silver", detail: "Validate, deduplicate and enrich events before publishing customer transactions." },
      { title: "BigQuery silver → BigQuery gold → Looker", detail: "Calculate profitability metrics for the executive dashboard. Capture supported links natively and record missing links with custom lineage events." },
    ],
  },
  "q30-publication": {
    caption: "Quality checks determine whether a batch is ready for publication",
    steps: [
      { title: "Ingest raw data → Validate and reconcile", detail: "Check required fields, uniqueness, business rules, freshness and totals against the source." },
      { title: "Checks pass → Publish curated data", detail: "Publish the validated batch and update certification using freshness, ownership and quality evidence." },
      { title: "Checks fail → Quarantine and alert", detail: "Withhold the affected output, notify the owner and investigate before reprocessing." },
    ],
  },
  "q30-audit": {
    caption: "An aggregated sink routes domain audit events to restricted storage",
    steps: [
      { title: "Finance, customer and processing projects", detail: "Generate administrative, data access and other applicable audit events." },
      { title: "Organization-level aggregated sink → Central log bucket", detail: "Route matching events to a restricted logging project and store them in an approved location with configured retention." },
      { title: "Compliance evidence, alerts and investigations", detail: "Limit log access and use the retained records for reporting, detection and incident response." },
    ],
  },
  "q30-deployment": {
    caption: "Governance policy changes are validated before deployment and checked for drift afterward",
    steps: [
      { title: "Version policy and infrastructure definitions", detail: "Maintain Terraform and governance settings in a reviewed repository." },
      { title: "Validate plans → Approve and deploy", detail: "Run policy and security checks on locations, role bindings, encryption and retention before applying changes." },
      { title: "Detect drift → Remediate and report", detail: "Compare deployed resources with approved controls, assign remediation to owners and record the outcome." },
    ],
  },
  "q29-row-policy": {
    caption: "BigQuery applies row policies to each tenant's query",
    steps: [
      { title: "Shared transactions table", detail: "The table contains Tenant A transactions T101 and T102 and Tenant B transactions T103 and T104." },
      { title: "Query → Applicable row access policies", detail: "BigQuery evaluates the policies for the querying principal, including applicable group memberships." },
      { title: "Tenant-specific results", detail: "Customer A receives T101 and T102. Customer B receives T103 and T104 when each belongs only to its own tenant group." },
    ],
  },
  "q29-envelope": {
    caption: "Envelope encryption stores ciphertext with a wrapped data key",
    steps: [
      { title: "Plaintext → Data encryption key (DEK)", detail: "The service encrypts the payload with a DEK." },
      { title: "DEK → Key encryption key (KEK)", detail: "The KEK protects the DEK. A managed service may use an intermediate key between the DEK and the Cloud KMS key." },
      { title: "Persistent storage", detail: "Store ciphertext, the wrapped key material and a key reference. To read the data, the authorized service unwraps the key material before decrypting the payload." },
    ],
  },
  "q29-authorized-view": {
    caption: "An authorized view exposes approved data without a direct base-table grant",
    steps: [
      { title: "Customer A analyst → Query project", detail: "The analyst has permission to run jobs and read the Customer A view." },
      { title: "Customer A view → Source dataset", detail: "The source dataset authorizes the view. Trusted administrators control its SQL definition." },
      { title: "Approved output → Customer A analyst", detail: "The view returns the approved Tenant A rows and columns. The analyst's direct permissions do not include the source table." },
    ],
  },
  "q29-scoped-workers": {
    caption: "Shared orchestration submits jobs with tenant-specific identities",
    steps: [
      { title: "Authenticated request → Trusted tenant mapping", detail: "Resolve tenant identity server-side and select the approved job configuration." },
      { title: "Shared Composer, Dataflow, Dataproc or BigQuery", detail: "The orchestrator submits approved jobs. Execution permissions belong to the selected tenant identity." },
      { title: "Tenant 001 and Tenant 002 follow separate access paths", detail: "Each worker has permissions for its own dataset, bucket and temporary storage. Apply the same resource and identity mapping through Tenant 100." },
    ],
  },
  "q29-validation": {
    caption: "Test both allowed and denied access with tenant-scoped identities",
    steps: [
      { title: "Same-tenant identity and resource", detail: "Expect a permitted action for correctly scoped resources. Test all 100 own-tenant combinations per access category." },
      { title: "Different tenant identity and resource", detail: "Expect access denial for all 9,900 directed cross-tenant combinations per access category." },
      { title: "Onboarding, policy changes and CI/CD", detail: "Repeat the checks for reads, writes, worker identities, and secondary data paths. Review unexpected results before rollout." },
    ],
  },
  "q29-hierarchy": {
    caption: "Resource hierarchy for a platform with dedicated production tenant projects",
    steps: [
      { title: "Enterprise organization", detail: "Apply organization policies and establish separate production and non-production boundaries." },
      { title: "Security and shared infrastructure folders", detail: "Use separate projects for KMS and central logging, the Shared VPC host, processing and orchestration." },
      { title: "Production tenants folder", detail: "Give Customers A, B and C their own projects, with BigQuery datasets, Cloud Storage buckets and tenant identities scoped to each project." },
    ],
  },
  "q29-bigquery-access": {
    caption: "BigQuery applies complementary controls to queries and the data they return",
    steps: [
      { title: "Query execution project", detail: "Grant the tenant principal permission to submit jobs in the approved project." },
      { title: "Dataset, table or authorized view", detail: "Grant access to the approved resource. An authorized view can expose approved columns or records while keeping the source table private." },
      { title: "Rows and columns", detail: "Row policies restrict tenant records. Policy tags and data policies govern whether sensitive columns are revealed, masked or denied." },
    ],
  },
  "q29-perimeter": {
    caption: "IAM and VPC Service Controls enforce separate conditions",
    steps: [
      { title: "Authenticated principal → Supported Google Cloud API", detail: "IAM checks the required permissions for the operation and resource." },
      { title: "Service perimeter around BigQuery and Cloud Storage", detail: "VPC Service Controls evaluates applicable access, ingress and egress rules for protected services." },
      { title: "Approved request or blocked transfer", detail: "An authorized request can proceed only when the applicable perimeter rules allow it. A disallowed export to an external destination is blocked." },
    ],
  },
  "q29-cmek": {
    caption: "Tenant-specific Cloud KMS keys govern supported services' access to encrypted data",
    steps: [
      { title: "Central KMS project", detail: "Manage key administration, rotation and audit logging centrally. Keep keys in locations compatible with their protected resources." },
      { title: "Separate key and resource pairs", detail: "Tenant A key protects Tenant A data, Tenant B key protects Tenant B data, and Tenant C key protects Tenant C data." },
      { title: "Service encryption and decryption", detail: "Grant each relevant service agent access to its required key. The service uses envelope encryption and operations can fail if the key is unavailable." },
    ],
  },
  "q29-ingestion": {
    caption: "Trusted tenant identity determines the destination throughout the pipeline",
    steps: [
      { title: "Authenticate producer → Resolve tenant", detail: "Derive the tenant from the authenticated identity or verify that the submitted tenant matches that identity before routing the event." },
      { title: "Tenant raw storage → Scoped processing job", detail: "The execution identity reads only approved raw inputs and writes to the assigned curated destination." },
      { title: "Validate output → Publish for authorized consumption", detail: "Check tenant routing and data quality before publication. Apply access controls to the curated data and protect rejected records." },
    ],
  },
  "q28-cloud-sql": {
    caption: "Cloud SQL routes writes to one primary",
    steps: [
      { title: "Application → Primary instance", detail: "The primary handles writes and transactional reads." },
      { title: "Primary → Regional HA standby", detail: "Synchronous storage replication across zones supports automatic failover." },
      { title: "Primary → Optional read replicas", detail: "Asynchronous replication supports read scaling. Replicas can lag behind the primary." },
    ],
  },
  "q28-spanner-splits": {
    caption: "Spanner distributes data and write leadership across key ranges",
    steps: [
      { title: "Application → Distributed SQL layer", detail: "The query or transaction can address several primary-key ranges." },
      { title: "Split A · Split B · Split C", detail: "Each split has its own leader and Paxos group. Different leaders can process writes in parallel." },
      { title: "Replicas in each split", detail: "A voting quorum replicates writes for that split. A transaction can commit atomically across splits." },
    ],
  },
  "q28-spanner-transfer": {
    caption: "Spanner commits both sides of a cross-split transfer atomically",
    steps: [
      { title: "Begin ₹5,000 transfer", detail: "Split A prepares the debit and Split B prepares the credit. Each replicates its prepared state with Paxos." },
      { title: "Coordinate the commit", detail: "The two-phase commit coordinator selects a timestamp that respects the participants' timestamp constraints and TrueTime." },
      { title: "Durable decision and commit wait", detail: "Record the commit decision and wait until TrueTime confirms the commit timestamp is in the past before acknowledging success." },
    ],
  },
  "q28-bigtable-tablets": {
    caption: "Bigtable assigns contiguous row-key ranges to serving nodes",
    steps: [
      { title: "Table rows in lexicographic key order", detail: "Column families group related qualifiers and cells can retain timestamped versions." },
      { title: "Tablet ranges served by nodes", detail: "For example, A000–H999 → Node 1, I000–P999 → Node 2 and Q000–Z999 → Node 3. A node can serve multiple tablets." },
      { title: "Colossus distributed storage", detail: "Persistent data is separate from serving nodes, so tablet assignments can change as traffic shifts." },
    ],
  },
  "q28-bigtable-hotspots": {
    caption: "Illustrative distribution of 100,000 writes per second across four serving nodes",
    steps: [
      { title: "Timestamp-first keys concentrate writes", detail: "Nodes 1–3 each serve 5,000 writes/s. Node 4 serves the newest range and receives 85,000 writes/s." },
      { title: "Balanced prefixes distribute writes", detail: "If key prefixes and traffic are evenly distributed, each node could serve around 25,000 writes/s." },
    ],
  },
  "q28-fraud-ingestion": {
    caption: "Fraud event processing feeds independent operational and analytical stores",
    steps: [
      { title: "Transaction events → Pub/Sub", detail: "Publish committed transaction events for streaming consumption." },
      { title: "Pub/Sub → Dataflow", detail: "Validate and enrich events and update fraud features." },
      { title: "Parallel storage destinations", detail: "Bigtable serves fraud features, BigQuery supports historical analysis, and Cloud Storage holds the raw event archive." },
    ],
  },
  "q28-fraud-serving": {
    caption: "The fraud API uses separate paths for features and investigation documents",
    steps: [
      { title: "Fraud API → Memorystore", detail: "Return cached features on a hit. On a miss, fetch the feature row from Bigtable and populate the cache." },
      { title: "Investigation workflow → Firestore", detail: "Store case notes, status and related investigation fields as documents." },
    ],
  },
  "q28-migration-paths": {
    caption: "The operational migration, analytics CDC and file transfer have separate destinations",
    steps: [
      { title: "PostgreSQL → DMS → AlloyDB", detail: "Load the initial 50 TB and replicate changes while the source remains the production database." },
      { title: "Optional PostgreSQL → Datastream → BigQuery or Cloud Storage", detail: "Create an independent CDC path for analytics or archive change events." },
      { title: "Optional existing exports → Storage Transfer Service → Cloud Storage", detail: "Copy backup and export files into object storage for retention or later processing." },
    ],
  },
  "q28-migration-cutover": {
    caption: "The write pause is reserved for the final replication drain and cutover",
    steps: [
      { title: "Initial dump and load", detail: "DMS loads historical data while the application continues operating on the source." },
      { title: "Continuous CDC and validation", detail: "Apply new changes, monitor lag and reconcile data against the source." },
      { title: "Pause writes → Drain changes → Promote AlloyDB", detail: "Verify the final replication boundary, promote the destination, switch application connections and validate production traffic." },
    ],
  },
  "gcp-alloydb-storage": {
    caption: "AlloyDB separates database compute from distributed storage",
    steps: [
      { title: "Application traffic", detail: "Send writes and reads that require the primary to the primary instance. Route eligible read traffic to a read pool." },
      { title: "Primary and read-pool compute", detail: "The primary handles writes. Read pools scale read-intensive queries independently." },
      { title: "Distributed storage", detail: "Both compute paths use the cluster's storage layer. A read pool adds read capacity." },
    ],
  },
  "gcp-cache-aside": {
    caption: "Cache-aside serves hits from Memorystore and fills misses from the database",
    steps: [
      { title: "Application → Memorystore", detail: "Look up the customer profile by key." },
      { title: "Decide based on lookup result", detail: "Hit: return the cached profile immediately. Miss: fetch the authoritative profile from Cloud SQL or AlloyDB, populate the cache with a TTL, and return the profile." },
    ],
  },
  "gcp-financial-data-platform": {
    caption: "A financial platform can use separate stores for transactions, serving and analytics",
    steps: [
      { title: "Application → Transactional and application stores", detail: "Use AlloyDB or Spanner for loans and payments, Memorystore for cache access and Firestore for application documents." },
      { title: "Committed changes → CDC or event publication", detail: "Choose a capture or publication mechanism supported by the source. Validate and enrich events in Dataflow or Dataproc." },
      { title: "Processed events → Serving, analytics and archive", detail: "Serve fraud features from Bigtable, query historical trends in BigQuery and retain raw objects in Cloud Storage." },
    ],
  },
  "composer-dependency-branches": {
    caption: "The scheduler releases parallel tasks when their upstream dependencies succeed",
    steps: [
      { title: "Extract source data → Spark transformation", detail: "The Spark task becomes eligible after extraction satisfies its trigger rule." },
      { title: "Spark succeeds → Quality checks and BigQuery transformation", detail: "The two tasks can run in parallel when pool, executor and worker capacity are available." },
      { title: "Both branches succeed → Publish completion", detail: "Airflow evaluates the configured trigger rule before scheduling the final task." },
    ],
  },
  "composer-concurrency-limits": {
    caption: "A task needs scheduling eligibility, pool capacity and a worker slot",
    steps: [
      { title: "DAG and task eligibility", detail: "Dependencies and trigger rules must be satisfied. Active run and task limits control how much work can advance." },
      { title: "Resource and executor capacity", detail: "A task consumes its configured pool slots. Scheduling throughput and executor limits determine how much eligible work reaches the queue." },
      { title: "Available workers", detail: "Worker count and per-worker concurrency bound in-flight execution. Autoscaling can increase worker slots within configured limits." },
    ],
  },
  "composer-queue-diagnosis": {
    caption: "Task state identifies where to investigate orchestration delays",
    steps: [
      { title: "Before dispatch · Parsing or scheduled", detail: "Check DAG processor time, scheduler loops, metadata latency, pool slots and active DAG or task limits." },
      { title: "Queued → Running", detail: "Check executor routing, available workers, autoscaling limits, worker resource saturation and downstream I/O." },
      { title: "Deferred → Resumed", detail: "Check triggerer load, external job status and the scheduler's ability to requeue the task." },
    ],
  },
  "orchestration-daily-data-schedule": {
    caption: "A scheduled trigger starts a workflow even when file arrivals are irregular",
    steps: [
      { title: "02:00 schedule → Cloud Scheduler", detail: "Invoke the workflow at the configured time and time zone." },
      { title: "Workflows → BigQuery → Dataflow", detail: "Run the stored procedure and launch the batch job when the preceding step succeeds." },
      { title: "Job completion → Downstream processing", detail: "Check for success before advancing and use a stable run identity to handle retries." },
    ],
  },
  "orchestration-idempotent-launch": {
    caption: "Claim the object generation once and reconcile uncertain job submissions",
    steps: [
      { title: "Eventarc → Cloud Run", detail: "Build the same processing key for every delivery of the same bucket, object name and generation." },
      { title: "Atomic claim and outbox → Dispatcher", detail: "Persist the work request. Duplicate handlers inspect the existing record and avoid starting independent work." },
      { title: "External job → Durable completion", detail: "Persist or recover the job ID after a timeout. Validate and merge output idempotently before marking the file complete." },
    ],
  },
  "orchestration-job-completion": {
    caption: "Workflows waits for external compute and publishes only after validation succeeds",
    steps: [
      { title: "Cloud Storage → Eventarc → Workflows", detail: "Validate the object generation and reserve its processing identity." },
      { title: "Submit Dataflow or Dataproc → Record job ID", detail: "Run heavy computation outside the workflow and track it with a supported connector, callback or bounded status polling." },
      { title: "Success → BigQuery checks → Publish", detail: "Validate and merge output, then update the processing ledger. On failure, reconcile the job and use the configured retry or terminal failure path." },
    ],
  },
  "composer-gen3-architecture": {
    caption: "Composer Gen 3 separates DAG parsing, scheduling, execution and deferred waiting",
    steps: [
      { title: "CI/CD → DAG bucket → DAG processors", detail: "Deploy Python files. DAG processors import them and persist serialized definitions in the Airflow metadata database." },
      { title: "Metadata database ↔ Schedulers", detail: "Create DAG runs and evaluate dependencies, concurrency and pool availability before tasks enter the executor." },
      { title: "Executor → Task queue → Workers", detail: "Workers run operators, send heavy compute to BigQuery, Dataflow or Dataproc, and report task state." },
      { title: "Deferred tasks → Triggerers → Scheduler", detail: "Triggerers wait asynchronously. When a trigger fires, the scheduler can queue the task to resume on a worker." },
    ],
  },
  "composer-task-lifecycle": {
    caption: "Airflow schedules, queues and runs each eligible task instance",
    steps: [
      { title: "Scheduled → Queued", detail: "Dependencies are satisfied, and the scheduler submits the task when its pool and concurrency limits permit." },
      { title: "Queued → Running", detail: "An available worker picks up the task and executes its operator." },
      { title: "Success, retry or failure", detail: "Airflow records the outcome. Success can release downstream tasks, retry follows the configured delay, and terminal failure follows the DAG's trigger rules." },
    ],
  },
  "composer-deferrable-path": {
    caption: "Deferral releases the worker slot while Dataproc completes an external job",
    steps: [
      { title: "Worker submits the external job", detail: "The deferrable operator starts Dataproc and records enough state to resume." },
      { title: "Triggerer waits asynchronously", detail: "The task is deferred and frees its worker slot. Pool occupancy depends on the pool configuration." },
      { title: "Trigger fires → Worker resumes", detail: "The scheduler queues the task to check the final result and record success or failure." },
    ],
  },
  "orchestration-service-layers": {
    caption: "Choose a trigger, an orchestrator when needed, and an execution service",
    steps: [
      { title: "Trigger · Cloud Scheduler or Eventarc", detail: "Start from a time-based schedule or a supported event. Composer can also use its built-in DAG schedule." },
      { title: "Orchestrate · Composer or Workflows", detail: "Use an Airflow DAG for data dependencies and backfills, or Workflows for service calls, branching, retries and waiting." },
      { title: "Execute · Cloud Run or a data engine", detail: "Run custom container code in Cloud Run. Send distributed workloads or SQL to Dataflow, Dataproc or BigQuery." },
    ],
  },
  "orchestration-airflow-runtime": {
    caption: "Airflow schedules eligible tasks and records their state",
    steps: [
      { title: "Python DAG → Scheduler", detail: "Evaluate task dependencies, schedules and capacity using the DAG and metadata database." },
      { title: "Executor → Workers", detail: "Dispatch eligible tasks. Airflow operators can submit or monitor BigQuery, Dataflow and Dataproc jobs." },
      { title: "Workers → Metadata database", detail: "Record task state so the scheduler can retry failures and release downstream tasks." },
    ],
  },
  "orchestration-warehouse": {
    caption: "Composer coordinates a scheduled warehouse pipeline",
    steps: [
      { title: "Composer DAG → Ingest and validate", detail: "Schedule the business date, check source readiness and validate inputs." },
      { title: "Dataflow → BigQuery staging", detail: "Run distributed transformations and load staging tables." },
      { title: "BigQuery SQL → Curated tables", detail: "Run quality checks and publish validated output. Composer tracks dependencies and enables reruns and backfills." },
    ],
  },
  "orchestration-workflows-runtime": {
    caption: "Workflows retains execution state while external jobs run",
    steps: [
      { title: "Validate → Submit", detail: "Check workflow inputs and submit a BigQuery or Dataflow job." },
      { title: "Wait → Check job state", detail: "Use a supported connector, callback, or bounded polling loop. Route terminal failures to an error path." },
      { title: "Success → Publish", detail: "Start the next job or invoke a downstream Cloud Run service after the dependency succeeds." },
    ],
  },
  "orchestration-scheduled-trigger": {
    caption: "Cloud Scheduler starts a recurring workload",
    steps: [
      { title: "Daily schedule · 01:00 UTC", detail: "Configure the cron expression and its time zone." },
      { title: "Cloud Scheduler → Target", detail: "Publish a Pub/Sub message or call an authorized HTTP endpoint such as a workflow or Cloud Run job API." },
      { title: "Target → Idempotent processing", detail: "Use a stable scheduled-run identity so a retry cannot create duplicate output." },
    ],
  },
  "orchestration-file-arrival": {
    caption: "Eventarc routes a finalized object to the processing path",
    steps: [
      { title: "Cloud Storage → Object finalized", detail: "An object generation becomes available and emits an event." },
      { title: "Eventarc → Cloud Run or Workflows", detail: "Route matching events to a file validator or an orchestrator for several dependent steps." },
      { title: "Processing → Dataflow or BigQuery", detail: "Send large transformations or analytical SQL to a dedicated engine. Deduplicate by object generation." },
    ],
  },
  "orchestration-order-process": {
    caption: "Workflows coordinates an order across multiple APIs",
    steps: [
      { title: "Order event → Eventarc → Workflows", detail: "Start an execution and validate the order." },
      { title: "Reserve inventory → Request payment", detail: "Use stable idempotency keys. If payment fails, follow the configured compensation path, such as releasing the reservation." },
      { title: "Payment succeeds → Publish confirmation", detail: "Record completion and publish a confirmation that is safe to retry." },
    ],
  },
  "datastream-backfill-overlap": {
    caption: "A late backfill row must preserve a newer CDC update or delete",
    steps: [
      { title: "Historical scan reads C101", detail: "The backfill captures ₹10,000 before a later source transaction changes the row." },
      { title: "Newer CDC change arrives first", detail: "Apply the update to ₹30,000 or record the delete using the source ordering metadata." },
      { title: "Delayed backfill arrives", detail: "Keep the newer balance or the delete marker. The historical row cannot overwrite or resurrect C101." },
    ],
  },
  "datastream-replication-recovery": {
    caption: "Recover from retained logs or rebuild and reconcile the affected objects",
    steps: [
      { title: "Locate the last good source position", detail: "Check stream health, source log availability and the destination's last verified state." },
      { title: "Resume or resynchronize", detail: "If the required history exists, resume with replay-safe writes. If it has expired, rebuild the affected objects and establish a new CDC boundary." },
      { title: "Validate before publishing", detail: "Compare counts, keyed state and deletes at a comparable source position. Use archived events if missing history must be reconstructed." },
    ],
  },
  "messaging-managed-connect": {
    caption: "Kafka Connect moves data between external systems and Managed Kafka",
    steps: [
      { title: "External databases → Source connectors", detail: "Capture changes and keep durable source offsets. Use a separate Connect runtime if a required plugin is unavailable in managed Connect." },
      { title: "Managed Kafka topics", detail: "Partition raw event logs, compact entity-state topics and use Kafka transactions where required." },
      { title: "Sink connectors → External destinations", detail: "Read Kafka partitions and deliver records to supported systems, with independent progress and retry handling." },
    ],
  },
  "messaging-log-compaction": {
    caption: "Kafka compaction can remove older values while preserving retained offsets",
    steps: [
      { title: "Before compaction", detail: "100: C101 CREATED · 101: C102 CREATED · 102: C101 UPDATED · 103: C101 ACTIVE." },
      { title: "After eligible compaction", detail: "101: C102 CREATED · 103: C101 ACTIVE. Compaction is asynchronous and leaves gaps in the offset sequence." },
    ],
  },
  "messaging-kafka-transaction": {
    caption: "Kafka can commit output records and consumed offsets in one transaction",
    steps: [
      { title: "Consume input · Partition 0, offset 500", detail: "Read the event and begin the producer transaction." },
      { title: "Produce outputs and stage offset 501", detail: "Send the result and audit event, then include the next offset and consumer-group metadata in the transaction." },
      { title: "Commit the transaction", detail: "The output and offset commit succeed together. Consumers using read_committed do not see aborted output." },
    ],
  },
  "messaging-gcp-analytics": {
    caption: "A GCP-native streaming pipeline using Pub/Sub",
    steps: [
      { title: "Applications → Pub/Sub topic", detail: "Producers publish events without managing brokers or partition assignments." },
      { title: "Subscription → Dataflow", detail: "A streaming pipeline validates, enriches and aggregates events." },
      { title: "BigQuery or Cloud Storage", detail: "Publish analytical results or persist processed events for downstream use." },
    ],
  },
  "messaging-kafka-cdc": {
    caption: "A Kafka-based CDC pipeline preserves partition ordering and connector offsets",
    steps: [
      { title: "Database logs → Debezium on Kafka Connect", detail: "Capture row changes and track source positions for recovery." },
      { title: "Partitioned Kafka topics", detail: "Route related events by key and retain them for offset-based replay." },
      { title: "Processing and sink consumers", detail: "Kafka Streams, Spark or sink connectors read using independent consumer progress." },
    ],
  },
  "datastream-cdc-lifecycle": {
    caption: "Datastream converts committed database log entries into structured CDC events",
    steps: [
      { title: "Source transaction commits", detail: "The database records row changes in its native log, such as PostgreSQL WAL or MySQL binlogs." },
      { title: "Datastream reads the log position", detail: "The source-specific connector reads the configured tables and generates insert, update and delete events." },
      { title: "Datastream writes events and metadata", detail: "The destination receives row data, operation type, event UUID and source ordering information. Delivery may repeat or arrive out of order." },
    ],
  },
  "datastream-postgres-bigquery": {
    caption: "PostgreSQL order data is replicated into BigQuery for analytics",
    steps: [
      { title: "PostgreSQL · Orders and payments", detail: "Configure a publication, replication slot, dedicated user and sufficient WAL retention." },
      { title: "Datastream · Backfill and CDC", detail: "Read existing rows and capture concurrent changes. Monitor table-level backfill and replication lag." },
      { title: "BigQuery · Keyed replica", detail: "Use merge mode for keyed tables. Reconcile row counts and business aggregates at a comparable replication point before using the replica for reporting." },
    ],
  },
  "dataflow-release-lifecycle": {
    caption: "Promoting a versioned Flex Template",
    steps: [
      { title: "Git commit and pinned dependencies", detail: "Run Beam unit tests, integration tests and data-quality checks." },
      { title: "Publish immutable release", detail: "Push the container to Artifact Registry and store the versioned Flex Template specification in Cloud Storage." },
      { title: "Validate in development and QA", detail: "Exercise schema compatibility, IAM, throughput and recovery before approval." },
      { title: "Deploy to production", detail: "Choose a compatible update or controlled replacement and validate output after cutover." },
    ],
  },
  "dataflow-release-data-path": {
    caption: "Data continuity across the streaming pipeline",
    steps: [
      { title: "Durable source", detail: "Pub/Sub retains messages during the cutover. Kafka offsets and retention or tracked Cloud Storage inputs provide other replay paths." },
      { title: "Dataflow workers and managed state", detail: "Workers execute Beam logic. Dataflow recovers supported state and transfers eligible state during a compatible update." },
      { title: "Idempotent destination", detail: "BigQuery, Bigtable or Cloud Storage uses the appropriate write and deduplication strategy. Compare sink output with source and pipeline metrics." },
    ],
  },
  "dataflow-release-recovery": {
    caption: "Recover after an incorrect production release",
    steps: [
      { title: "Contain and identify", detail: "Stop further incorrect writes and identify the affected records or event-time windows." },
      { title: "Recover the processing version", detail: "Redeploy the approved artifact through a compatible update or rebuild state through an eligible snapshot or replay." },
      { title: "Repair the sink", detail: "Replay affected input, replace incorrect output and reconcile destination records before resuming normal operation." },
    ],
  },
  "dataflow-classic-template": {
    caption: "Classic Template builds the graph before launch",
    steps: [
      { title: "Build", detail: "Construct the Beam graph and stage the template and required artifacts." },
      { title: "Launch", detail: "Dataflow instantiates the stored graph with supported runtime parameter values." },
    ],
  },
  "dataflow-flex-template": {
    caption: "Flex Template builds the graph at launch",
    steps: [
      { title: "Build", detail: "Publish a versioned launcher image and store its template specification in Cloud Storage." },
      { title: "Launch", detail: "Dataflow starts the launcher VM and pulls the image." },
      { title: "Submit", detail: "The launcher reads parameters, constructs the Beam graph and submits it to Dataflow." },
    ],
  },
  "dataflow-reusable-transforms": {
    caption: "Reusable transforms from source to sink",
    steps: [
      { title: "Parse and validate", detail: "Check the input contract and route invalid records." },
      { title: "Normalize and enrich", detail: "Standardize event fields and add customer attributes." },
      { title: "Assign windows and aggregate", detail: "Apply event-time rules and compute keyed results." },
      { title: "Write results", detail: "Send records through the BigQuery sink configured by the pipeline." },
    ],
  },
  "dataflow-drain-window": {
    caption: "What happens to an open window during drain",
    steps: [
      { title: "12:00 hourly window opens", detail: "Events contribute to the 12:00–13:00 aggregation." },
      { title: "12:30 drain requested", detail: "The old job stops accepting new input and processes buffered work." },
      { title: "Watermark advances", detail: "The open window closes and can emit a partial total. Reconcile the remaining interval during the handoff." },
    ],
  },
  "dataflow-state-migration": {
    caption: "Deciding whether state can carry over",
    steps: [
      { title: "Compare old and new graphs", detail: "Check transform identities, state IDs, coders, and window and trigger semantics." },
      { title: "Validate the update", detail: "Map compatible renames and test pending records and state reads." },
      { title: "Choose a migration path", detail: "Transfer eligible state through a compatible update, or rebuild and reconcile state before cutover." },
    ],
  },
  "dataflow-schema-cutover": {
    caption: "Parallel migration with isolated outputs",
    steps: [
      { title: "Pub/Sub topic", detail: "Create separate subscriptions for v1 and v2 and agree on replay coverage." },
      { title: "Run both versions in parallel", detail: "V1 writes to the current BigQuery destination. V2 writes to an isolated staging or versioned table." },
      { title: "Reconcile", detail: "Compare unique keys, rejected records and totals over matching event-time ranges." },
      { title: "Cut over", detail: "Switch consumers after validation and keep the prior output and replay path available for rollback." },
    ],
  },
  "dataflow-managed-execution": {
    caption: "Worker responsibilities with managed Dataflow services",
    steps: [
      { title: "Worker-based shuffle", detail: "Worker VMs run Beam logic and store, transfer and retrieve intermediate shuffle data." },
      { title: "Batch with Dataflow Shuffle", detail: "Workers run Beam logic. Managed shuffle stores and redistributes intermediate records." },
      { title: "Streaming with Streaming Engine", detail: "Workers run Beam logic. The backend manages supported streaming shuffle, state and timers." },
    ],
  },
  "dataflow-autoscaling-loop": {
    caption: "How streaming workers scale with demand",
    steps: [
      { title: "Traffic increases", detail: "Incoming events outpace processing and backlog accumulates." },
      { title: "Dataflow estimates capacity", detail: "The autoscaler evaluates backlog duration, throughput, CPU and available keys." },
      { title: "Worker count increases", detail: "Worker limits, quotas and network capacity bound provisioning. Independent work redistributes as workers become ready." },
      { title: "Traffic subsides", detail: "As backlog clears and demand falls, Dataflow can scale down." },
    ],
  },
  "dataflow-stage-capacity": {
    caption: "Aggregation limits this pipeline to 350,000 events/sec",
    steps: [
      { title: "Pub/Sub ingestion", detail: "650,000 events/sec" },
      { title: "Parsing and validation", detail: "700,000 events/sec" },
      { title: "Stateful aggregation", detail: "350,000 events/sec. At 500,000 arrivals/sec the backlog grows by 150,000 events/sec." },
      { title: "BigQuery sink", detail: "600,000 events/sec" },
    ],
  },
  "dataflow-diagnostic-stages": {
    caption: "Diagnostic signals from Pub/Sub through BigQuery",
    steps: [
      { title: "Pub/Sub ingestion", detail: "Compare publish rate, delivery throughput and subscription backlog." },
      { title: "Beam transformations", detail: "Inspect DoFn execution, CPU and processing throughput." },
      { title: "Shuffle", detail: "Inspect redistribution delays and backlogged keys." },
      { title: "Stateful processing", detail: "Inspect state access, commit latency and timers." },
      { title: "BigQuery sink", detail: "Inspect write throughput, request latency and quota errors." },
    ],
  },
  "dataflow-bigquery-limit": {
    caption: "BigQuery throttling propagates backlog upstream",
    steps: [
      { title: "Pub/Sub", detail: "500,000 incoming events/sec" },
      { title: "Parsing", detail: "700,000 equivalent events/sec of capacity" },
      { title: "Aggregation", detail: "650,000 equivalent events/sec of capacity" },
      { title: "BigQuery writes", detail: "300,000 equivalent events/sec with quota errors. Backlog grows by 200,000 events/sec." },
    ],
  },
  "dataflow-scalable-streaming": {
    caption: "Streaming ingestion, processing and independent raw archival",
    steps: [
      { title: "Event producers", detail: "Applications, CDC sources and devices publish to Pub/Sub with batching and flow control." },
      { title: "Pub/Sub subscriptions", detail: "The processing subscription buffers incoming events. A separate archival subscription can preserve raw records in Cloud Storage." },
      { title: "Dataflow workers and Streaming Engine", detail: "Autoscaling workers run Beam validation and aggregation. Streaming Engine manages supported shuffle, state and timers." },
      { title: "BigQuery and dead-letter output", detail: "Sharded writes deliver valid results to BigQuery. Invalid records go to a dead-letter destination." },
      { title: "Cloud Monitoring and Cloud Logging", detail: "Track source backlog, stage latency, worker utilization and destination errors across the pipeline." },
    ],
  },
  "dataflow-merchant-fanout": {
    caption: "Selective fanout spreads Merchant A across ten partial aggregations",
    steps: [
      { title: "Identify the hot key", detail: "Merchant A sends 400,000 of 500,000 events/sec. Merchants B, C and D send 50,000, 30,000 and 20,000 events/sec respectively." },
      { title: "Fan out Merchant A", detail: "Ten shards process about 40,000 events/sec each if work is evenly distributed. The other merchants retain their original keys." },
      { title: "Combine partial totals", detail: "Merge the partial aggregates by merchant to recover the original result. This requires a mergeable aggregation." },
    ],
  },
  "dataflow-backlog-recovery": {
    caption: "Backlog grows to 60 million events, then drains in 6 minutes 40 seconds",
    steps: [
      { title: "Minute 0", detail: "500,000 events/sec arrive while the pipeline handles 400,000 events/sec. The backlog grows by 100,000 events/sec." },
      { title: "Minute 10", detail: "The backlog reaches 60 million events. Processing scales to 650,000 events/sec, leaving 150,000 events/sec to drain pending work." },
      { title: "Minute 16:40", detail: "The backlog clears if arrival and processing rates stay constant after scaling." },
    ],
  },
  "dataflow-processing-mode-comparison": {
    caption: "How each streaming mode handles a retried ₹500 transaction",
    steps: [
      { title: "Same input in both modes", detail: "T101 is retransmitted after its acknowledgement is lost." },
      { title: "Exactly-once outcome", detail: "The retry is deduplicated. The committed total stays ₹500." },
      { title: "At-least-once outcome", detail: "Both deliveries may contribute. The total can reach ₹1,000." },
    ],
  },
  "dataflow-dofn-retry": {
    caption: "Two DoFn executions produce one committed output",
    steps: [
      { title: "Input", detail: "Transaction T101 has an amount of ₹500." },
      { title: "Attempt 1 on worker A", detail: "The DoFn computes ₹1,000. The worker fails before committing the result." },
      { title: "Attempt 2 on worker B", detail: "The DoFn computes ₹1,000 again and the result commits once." },
    ],
  },
  "dataflow-keyed-state": {
    caption: "A stateful ParDo maintains separate state for each customer",
    steps: [
      { title: "Key incoming transactions", detail: "C101 receives ₹100 and ₹200. C102 receives ₹300." },
      { title: "Update managed state", detail: "The ParDo reads and updates state scoped to its transform, key, window and state identifier." },
      { title: "Keep separate totals and timers", detail: "Each customer has a ₹300 total in independent state. Timers schedule callbacks and cleanup for the corresponding key and window." },
    ],
  },
  "dataflow-session-timer": {
    caption: "An event-time timer closes a session after ten minutes of inactivity",
    steps: [
      { title: "10:00 activity", detail: "Start the session and schedule its inactivity timer for 10:10." },
      { title: "10:04 and 10:09 activity", detail: "Extend the timer to 10:14 and then 10:19." },
      { title: "Watermark passes 10:19", detail: "The timer becomes eligible to emit the session summary and clear its state." },
    ],
  },
  "dataflow-payment-retry-risk": {
    caption: "An external charge can succeed before Dataflow commits the work",
    steps: [
      { title: "Worker A charges P101", detail: "The provider successfully charges ₹5,000." },
      { title: "Worker A fails", detail: "The bundle result has not committed, so Dataflow retries the work." },
      { title: "Worker B repeats the request", detail: "Without provider-side idempotency, the customer may be charged ₹10,000 in total." },
    ],
  },
  "dataflow-transactional-outbox": {
    caption: "A transactional outbox records intent before executing an external operation",
    steps: [
      { title: "Pub/Sub and Dataflow", detail: "Validate and deduplicate incoming business events." },
      { title: "One database transaction", detail: "Write the business record and an outbox row with a unique operation ID together." },
      { title: "Outbox dispatcher", detail: "Claim the row and reuse its operation ID as the provider idempotency key on every attempt." },
      { title: "Provider and reconciliation", detail: "Persist the provider reference and reconcile uncertain outcomes before authorizing a new request." },
    ],
  },
  "dataflow-fault-tolerance": {
    caption: "Dataflow fault-tolerance architecture",
    steps: [
      { title: "Replayable source", detail: "Pub/Sub, Kafka, Cloud Storage or BigQuery, using connector-supported recovery." },
      { title: "Dataflow backend and workers", detail: "The backend tracks progress and schedules bundles across available workers." },
      { title: "Durable processing state", detail: "Managed shuffle, keyed state, timers, checkpoints and deduplication metadata support recovery. Placement depends on the execution mode." },
      { title: "Destination connector", detail: "Publishes results using the supported commit or idempotency mechanism." },
    ],
  },
  "dataflow-worker-recovery": {
    caption: "Worker failure and recovery lifecycle",
    steps: [
      { title: "Worker terminates", detail: "The backend identifies affected work while healthy workers continue processing." },
      { title: "Restore committed progress", detail: "Recover applicable state, timers and intermediate outputs." },
      { title: "Retry unfinished work", detail: "An available worker processes the affected bundle." },
      { title: "Continue processing", detail: "Exactly-once mode suppresses duplicate contributions from recognized records." },
    ],
  },
  "dataflow-lost-ack": {
    caption: "Two deliveries, one committed contribution",
    steps: [
      { title: "Commit R101", detail: "The downstream stage records the identity and commits ₹500." },
      { title: "Acknowledgement lost", detail: "The upstream stage cannot confirm delivery and resends R101." },
      { title: "Recognize committed identity", detail: "The downstream stage suppresses the duplicate. The committed total stays ₹500." },
    ],
  },
  "dataflow-end-to-end-commit": {
    caption: "End-to-end exactly-once processing boundaries",
    steps: [
      { title: "Source", detail: "Retain replayable events and assign stable identities." },
      { title: "Dataflow", detail: "Retry work from recoverable state and deduplicate committed contributions." },
      { title: "Destination", detail: "Commit transactionally or apply each stable event ID idempotently." },
    ],
  },
  "dataflow-business-dedup": {
    caption: "How record identity affects the committed total",
    steps: [
      { title: "Three messages arrive", detail: "M101 and M102 both represent T501. M103 represents T502." },
      { title: "Count by message ID", detail: "Three distinct messages contribute ₹1,700." },
      { title: "Count by transaction ID", detail: "Two unique transactions contribute ₹1,200." },
    ],
  },
  "dataflow-external-side-effect": {
    caption: "Recover an external action after an uncertain response",
    steps: [
      { title: "Persist action intent", detail: "Store one outbox entry per business action ID." },
      { title: "Charge ₹5,000", detail: "Send the operation to the provider with the key charge:P101." },
      { title: "Resolve a lost response", detail: "Look up provider status or resend the same request with charge:P101. A provider honoring the key returns the existing result." },
      { title: "Record the outcome", detail: "Persist the receipt for the single ₹5,000 charge and reconcile any uncertain outcome." },
    ],
  },
  "dataflow-sales-time-comparison": { caption: "The grouping clock changes five-minute revenue totals", steps: [
    { title: "Group by event time", detail: "10:00–10:05 receives T101 and T102 for ₹3,000. 10:05–10:10 receives T103 for ₹3,000." },
    { title: "Group by processing time", detail: "T102 is processed at 10:07, moving ₹2,000 to the next interval. The totals become ₹1,000 and ₹5,000." },
  ] },
  "dataflow-session-bridge": { caption: "A late event bridges two sessions for the same customer", steps: [
    { title: "Before the delayed event", detail: "10:00 and 10:04 form [10:00, 10:09). The 10:12 event forms [10:12, 10:17)." },
    { title: "The 10:08 event arrives", detail: "Its five-minute interval [10:08, 10:13) overlaps both existing sessions." },
    { title: "Merge into [10:00, 10:17)", detail: "The grouping transform can merge the intervals while the required state remains available. Reconcile any obsolete published results." },
  ] },
  "dataflow-source-watermark": { caption: "An outstanding source partition can constrain shared progress", steps: [
    { title: "Partition progress", detail: "P1 is at 10:20, P2 at 10:18, and P3 at 10:05 with older outstanding work." },
    { title: "Combined watermark stays at 10:05", detail: "In this example, downstream progress cannot advance beyond the slowest contributing partition." },
  ] },
  "dataflow-stage-watermark": { caption: "A slow enrichment stage delays downstream event-time processing", steps: [
    { title: "Read and parse", detail: "The source watermark is at 10:20 and validation has advanced to 10:19." },
    { title: "External API enrichment stalls at 10:05", detail: "Outstanding calls hold back the stage watermark." },
    { title: "Aggregate and write", detail: "Downstream watermarks remain at 10:05, delaying on-time panes, timers and eventual state cleanup." },
  ] },
  "dataflow-trigger-example": { caption: "Four firings for the same 10:00–10:05 sales window", steps: [
    { title: "Two early firings", detail: "The accumulating total rises from ₹1,000 to ₹3,000 before the watermark crosses the window end." },
    { title: "On time at 10:06", detail: "The watermark passes 10:05 and the total reaches ₹5,000." },
    { title: "Late firing", detail: "The ₹500 transaction is still eligible, raising the cumulative total to ₹5,500." },
  ] },
  "dataflow-late-sales-architecture": { caption: "Streaming panes and historical corrections share version-aware BigQuery publication", steps: [
    { title: "Publish transactions to Pub/Sub", detail: "Carry a stable transaction ID, event timestamp, store ID and exact amount." },
    { title: "Process streaming and archive raw events", detail: "Dataflow validates and deduplicates events, then stages five-minute panes. An independent archive retains the original events for reconciliation." },
    { title: "Publish and reconcile in BigQuery", detail: "A coordinated writer applies authoritative revisions for streaming panes and historical recomputations. Dashboards can use provisional results while financial reporting reconciles them." },
  ] },
  "dataflow-late-sales-correction": { caption: "A two-hour-late transaction corrects its original sales window", steps: [
    { title: "10:06 · On-time total", detail: "The 10:00–10:05 window publishes ₹60,000." },
    { title: "10:30 and 12:03 · Late corrections", detail: "Eligible transactions add ₹5,000 and then ₹10,000. The latest version replaces the previous cumulative total with ₹75,000." },
  ] },
  "dataflow-event-clocks": { caption: "One transaction has three different timestamps", steps: [
    { title: "10:02 · Event time", detail: "The sale occurs. Its event-time window is 10:00–10:05." },
    { title: "10:07 · Ingestion time", detail: "The ingestion system receives the transaction." },
    { title: "10:08 · Processing time", detail: "Dataflow processes it. Grouping by processing time would put it in 10:05–10:10." },
  ] },
  "dataflow-window-types": { caption: "Choose a window based on how events should contribute to an aggregate", steps: [
    { title: "Fixed", detail: "A 10:07 event belongs to the single five-minute window [10:05, 10:10)." },
    { title: "Sliding", detail: "For ten-minute windows starting every five minutes, the same event belongs to [10:00, 10:10) and [10:05, 10:15)." },
    { title: "Session", detail: "Activity for the same key merges into a session as long as successive events fall within the configured gap." },
  ] },
  "dataflow-watermark-lateness": { caption: "The watermark defines the on-time firing and lateness boundary for a window", steps: [
    { title: "Before 10:05 watermark time", detail: "Events in [10:00, 10:05) can contribute before the on-time pane." },
    { title: "Watermark passes 10:05", detail: "The on-time trigger can fire. An event timestamped 10:03 can still contribute if the window remains eligible for late data." },
    { title: "Watermark passes 10:35", detail: "With 30 minutes of allowed lateness, window state can expire. Later arrivals may be dropped at the windowed aggregation." },
  ] },
  "dataflow-pane-timing": { caption: "One five-minute sales window can produce multiple panes", steps: [
    { title: "10:04 · Early", detail: "A processing-time trigger emits a provisional total of ₹1,000." },
    { title: "10:06 · On time", detail: "The watermark crosses the window end and the cumulative total is ₹3,000." },
    { title: "10:12 and 10:20 · Late", detail: "Eligible late events produce two corrections, raising the cumulative total to ₹5,000 and then ₹5,500." },
  ] },
  "dataflow-window-state": { caption: "Each customer and window has its own aggregation lifecycle", steps: [
    { title: "Assign key and window", detail: "Use the customer identifier and event timestamp to find the applicable state." },
    { title: "Update state and evaluate the trigger", detail: "Update the running aggregate. Emit a pane when the configured trigger fires." },
    { title: "Retain or expire state", detail: "Eligible late events can update the aggregate. The runner can release state after the lateness boundary." },
  ] },
  "beam-group-vs-combine": { caption: "Two keyed transforms produce different outputs from the same records", steps: [
    { title: "Input", detail: "A has values 100, 300 and 500. B has values 200 and 400." },
    { title: "GroupByKey", detail: "Groups individual values for each key and window: A → [100, 300, 500], B → [200, 400]. Iterable order is unspecified." },
    { title: "CombinePerKey(sum)", detail: "Can partially combine before shuffle, then merge accumulators: A → 900, B → 600." },
  ] },
  "dataflow-high-fanout": { caption: "A redistribution boundary can expose parallel work after expansion", steps: [
    { title: "Ten non-splittable source files", detail: "Each file expands to one million records." },
    { title: "With restrictive fusion", detail: "Expensive downstream work may inherit the ten source work units. In the example, only 10 of 50 processing units are occupied." },
    { title: "With redistribution after expansion", detail: "Reshuffle makes the expanded records available to more workers. Compare increased parallelism with the added shuffle cost." },
  ] },
  "dataflow-bundle-scheduling": { caption: "Bundles are scheduling units for groups of elements", steps: [
    { title: "Source splits expose independent input", detail: "The source and runner determine where input can be split." },
    { title: "Runner assigns bundles", detail: "Groups of elements are scheduled across available worker runtimes. Sizes and assignments can change." },
    { title: "Workers process elements", detail: "SDK harnesses execute transforms and request additional work as capacity becomes available." },
  ] },
  "dataflow-hot-key-fanout": { caption: "Partial aggregation distributes work for a disproportionately common key", steps: [
    { title: "Customer A represents 85% of records", detail: "A has 850,000 records. B, C and D have 50,000 each." },
    { title: "Fan out a combinable aggregate", detail: "Distribute A across temporary shards and compute partial totals in parallel." },
    { title: "Merge partial totals", detail: "Combine shard results back into one aggregate for customer A." },
  ] },
  "dataflow-runner-architecture": { caption: "The Dataflow Runner turns a Beam graph into a managed job", steps: [
    { title: "Beam SDK builds the logical graph", detail: "Transforms consume and produce PCollections, from the source through the sink." },
    { title: "Dataflow Runner submits the job", detail: "Stage dependencies and send the pipeline graph to the Dataflow service." },
    { title: "Dataflow optimizes and schedules work", detail: "Provision worker VMs and assign bundles to SDK harnesses. Managed batch shuffle or Streaming Engine handles intermediate data as configured." },
    { title: "Connector publishes results", detail: "Write to BigQuery, Cloud Storage, Pub/Sub or another supported destination using the connector's commit behavior." },
  ] },
  "dataflow-fusion": { caption: "Dataflow can fuse compatible transforms around a shuffle boundary", steps: [
    { title: "Fused upstream stage", detail: "Read, parse, filter, key and partially combine records without materializing every intermediate collection." },
    { title: "Shuffle boundary", detail: "Redistribute partial amounts so values for a customer reach the same logical grouping." },
    { title: "Fused downstream stage", detail: "Finish the aggregation, format BigQuery rows and pass them to the connector. Actual stage boundaries depend on the optimized graph." },
  ] },
  "dataflow-work-rebalancing": { caption: "Dataflow can redistribute the unprocessed portion of splittable work", steps: [
    { title: "A worker has a long remaining range", detail: "Other workers finish their ranges and free up processing capacity." },
    { title: "Split remaining work", detail: "The runner keeps the active portion on the original worker and assigns splittable residual work to available workers." },
  ] },
  "dataflow-key-shuffle": { caption: "Combining by customer key reduces the data sent through shuffle", steps: [
    { title: "Partially aggregate across workers", detail: "Workers combine local amounts by customer when the operation permits it." },
    { title: "Redistribute by key", detail: "Managed shuffle groups partial values for the same customer." },
    { title: "Finalize and write", detail: "Downstream workers merge the partial values and publish customer totals." },
  ] },
  "dataflow-streaming-progress": { caption: "Beam windows and triggers determine when streaming results appear", steps: [
    { title: "Assign events to windows", detail: "Use each event's timestamp to place it in a logical window." },
    { title: "Track event-time progress", detail: "A watermark estimates progress and triggers decide when to emit results." },
    { title: "Handle late arrivals", detail: "Allowed lateness and trigger configuration determine whether and when a late event updates a result." },
  ] },
  "dataflow-worker-scaling": { caption: "Autoscaling responds to demand when the work can run in parallel", steps: [
    { title: "Backlog or remaining work grows", detail: "The autoscaler evaluates throughput, demand and the available parallelism." },
    { title: "Worker pool adjusts", detail: "Dataflow adds or removes worker VMs within configured limits. A hot key or throttled sink can still limit throughput." },
  ] },
  "dataproc-diagnostic-correlation": { caption: "Correlate the same job, stage and time window across tools", steps: [
    { title: "Spark UI", detail: "Locate the failed or slow stage, task attempt and executor." },
    { title: "YARN ResourceManager", detail: "Match the Spark application and inspect pending or failed containers and their worker hosts." },
    { title: "Cloud Logging", detail: "Find the first relevant driver, executor or worker error around the failure timestamp." },
    { title: "Cloud Monitoring", detail: "Compare worker and cluster metrics across the same window to test the suspected resource or infrastructure cause." },
  ] },
  "dataproc-memory-boundaries": { caption: "An illustrative executor container requests 20 GiB", steps: [
    { title: "16 GiB JVM heap", detail: "Includes Spark execution and storage memory, user memory and reserved heap. Joins, sorting, aggregation and caching can compete for space." },
    { title: "4 GiB memory overhead", detail: "Allows for JVM non-heap, native allocations and Python workers when PySpark memory is not separately configured." },
    { title: "YARN container limit", detail: "Separately configured Spark off-heap or PySpark memory can increase the full container request." },
  ] },
  "dataproc-gcs-read-path": { caption: "Storage and network delays can leave Spark executors idle", steps: [
    { title: "Cloud Storage objects", detail: "The job needs relevant object metadata and byte ranges from Parquet files." },
    { title: "Cloud Storage connector", detail: "Lists and opens objects, translates filesystem calls and issues remote reads." },
    { title: "Spark executors", detail: "Tasks wait if listing, request retries or network throughput cannot keep up with compute capacity." },
  ] },
  "dataproc-small-files": { caption: "File size changes the number of objects Spark must open", steps: [
    { title: "10 million files × 1 MB", detail: "Approximately 10 TB with high metadata and file-opening overhead." },
    { title: "About 39,063 files × 256 MB", detail: "Approximately the same data volume, with roughly 256 times fewer opens if each object is opened once." },
  ] },
  "dataproc-partial-append": { caption: "Blindly appending a replay can duplicate committed data", steps: [
    { title: "First attempt commits 80 million rows", detail: "Another 20 million remain unwritten when the job fails." },
    { title: "Retry appends all 100 million", detail: "The 80 million rows from the first attempt remain visible." },
    { title: "Target contains 180 million rows", detail: "There are 80 million extra rows. Verify actual destination commits before choosing a recovery path." },
  ] },
  "dataproc-incident-triage": { caption: "Production Dataproc troubleshooting and recovery sequence", steps: [
    { title: "Capture the incident", detail: "Record the Dataproc job ID, Spark and YARN application IDs, failure time and affected input boundaries." },
    { title: "Correlate evidence", detail: "Use the failed Spark stage, executor logs, YARN container status and worker metrics to locate the bottleneck or failure." },
    { title: "Fix the cause and confirm commit state", detail: "Apply a targeted correction and inspect the target commit and last successful checkpoint before restarting." },
    { title: "Replay and reconcile", detail: "Resume from a durable boundary with idempotent publication. Validate output and SLA recovery." },
  ] },
  "dataproc-slow-join-stage": { caption: "Stage timings identify the join as the first place to investigate", steps: [
    { title: "Read and filter", detail: "Parquet scan takes 45 seconds and filtering takes 20 seconds." },
    { title: "Shuffle and join · 900 seconds", detail: "Check the join plan and task distribution. This stage has 2.5 TB of shuffle reads, 800 GB of disk spill and a task that runs for 850 seconds." },
    { title: "Aggregate · 60 seconds", detail: "Focus the initial investigation on the join rather than tuning every stage." },
  ] },
  "dataproc-executor-recovery": { caption: "Spark can recover distributed work after losing an executor", steps: [
    { title: "Executor fails", detail: "Active tasks on the executor stop. Its cached partitions and local shuffle output may be unavailable." },
    { title: "Driver reschedules tasks", detail: "Healthy executors retry affected tasks and recompute missing intermediate output when lineage and inputs are available." },
    { title: "Application continues or fails", detail: "Recovery continues within Spark retry limits. Validate external output separately before replaying a failed application." },
  ] },
  "dataproc-batch-recovery": { caption: "Advance the batch checkpoint after confirmed target publication", steps: [
    { title: "Read immutable input", detail: "Record the logical batch ID and exact object, partition or offset boundaries." },
    { title: "Stage and validate", detail: "Write each attempt to isolated staging. Check counts, schema, duplicates and reconciliation results." },
    { title: "Publish and verify the commit", detail: "Use a table snapshot, idempotent MERGE or conditional manifest as appropriate. Record the destination commit identifier." },
    { title: "Advance the checkpoint", detail: "Mark the batch successful. If publication succeeded but checkpoint advancement failed, replay with the same logical batch identity." },
  ] },
  "dataproc-stream-recovery": { caption: "Restart compatible Structured Streaming processing from durable state", steps: [
    { title: "Recover query state", detail: "Reuse the same query’s compatible checkpoint for source offsets, micro-batch commits and stateful operators." },
    { title: "Replay unfinished work", detail: "Spark can reprocess an unfinished micro-batch. For foreachBatch, use a batch ID or stable event IDs to make writes repeatable." },
    { title: "Verify the sink", detail: "Check destination progress and reconciliation before treating the pipeline as fully recovered." },
  ] },
  "dataproc-low-parallelism": { caption: "Partition count limits task concurrency even when workers are available", steps: [
    { title: "1,200 potential task slots", detail: "100 workers × three executors per worker × four one-core tasks per executor." },
    { title: "200 runnable partitions", detail: "At most 200 slots can be active for this stage, or 16.7% of the available slots. Check input splits, shuffle partition counts and AQE coalescing." },
  ] },
  "dataproc-spot-shuffle-loss": { caption: "Losing a Spot worker can invalidate completed shuffle work", steps: [
    { title: "Map stage", detail: "Executors on regular and Spot workers write intermediate shuffle blocks to local disks." },
    { title: "Worker reclaimed", detail: "Its active tasks and cached partitions are lost. Local shuffle blocks can become unavailable even if an external shuffle service previously served them from that VM." },
    { title: "Reduce stage and recovery", detail: "A failed block fetch can cause Spark to recompute the lost map output and retry affected work, increasing runtime." },
  ] },
  "dataproc-efm-concentration": { caption: "Primary-worker shuffle increases disk demand per storage worker", steps: [
    { title: "Conventional shuffle across 100 workers", detail: "If 15 TB were evenly distributed and retained at once, each worker would hold about 150 GB." },
    { title: "EFM shuffle across 20 primary workers", detail: "The same output averages 750 GB per primary worker, five times as much. Validate occupancy and throughput under skew and concurrent jobs." },
  ] },
  "dataproc-task-tail": { caption: "Task duration percentiles expose a long-running tail", steps: [
    { title: "Typical tasks", detail: "Median 12 seconds, P75 18 seconds and P95 30 seconds." },
    { title: "Slowest task", detail: "600 seconds. Compare that task’s input size, shuffle reads and spill with typical tasks to identify skew or another straggler." },
  ] },
  "dataproc-primary-saturation": { caption: "Cluster averages can hide a primary-worker shuffle bottleneck", steps: [
    { title: "20 primary workers serve shuffle", detail: "Illustrative utilization: disk throughput 98%, network 95%, CPU 45%." },
    { title: "80 secondary workers wait for shuffle", detail: "Illustrative utilization: disk throughput 20%, network 35%, CPU 20%. Cluster-wide CPU averages 25%." },
  ] },
  "dataproc-executor-layout": { caption: "Example executor allocation on one n2-standard-16 worker", steps: [
    { title: "Worker capacity", detail: "16 vCPUs and 64 GB nominal RAM. Check allocatable YARN resources after accounting for the OS and cluster services." },
    { title: "Three executor containers", detail: "Each has 4 cores, 14 GiB heap and 3 GiB memory overhead. Together they request 12 cores and at least 51 GiB." },
    { title: "Up to 12 concurrent tasks", detail: "Assumes one core per task and all executors are active. Additional off-heap or separately configured PySpark memory can increase the container request." },
  ] },
  "dataproc-partition-waves": { caption: "How partition count affects 600 available task slots", steps: [
    { title: "100 partitions", detail: "Up to 100 tasks run, leaving 500 slots unused in that stage." },
    { title: "600 partitions", detail: "All 600 slots can be occupied in one wave." },
    { title: "2,400 partitions", detail: "About four waves of tasks if task durations are similar." },
  ] },
  "dataproc-efm": { caption: "Enhanced Flexibility Mode moves shuffle storage to primary workers", steps: [
    { title: "Conventional shuffle", detail: "Executors may write shuffle output to local disks on secondary workers. Losing a worker can force Spark to recompute lost output." },
    { title: "EFM primary-worker shuffle", detail: "Secondary workers run elastic compute while primary workers store shuffle output and serve reduce-side reads. Size primary disks and network throughput for this load." },
  ] },
  "dataproc-job-lifecycle": { caption: "A Dataproc Jobs API submission runs as a Spark application on YARN", steps: [
    { title: "Jobs API → Dataproc agent", detail: "The service registers the job. The agent acquires it and launches spark-submit when submission resources are available." },
    { title: "Spark driver ↔ YARN", detail: "YARN allocates containers. In cluster mode it starts the ApplicationMaster before the driver. NodeManagers launch executors, which register with the driver." },
    { title: "Driver → executors", detail: "The driver schedules stages and tasks. Executors read partitions, exchange shuffle data and write output." },
    { title: "Agent → job status and logs", detail: "The agent reports completion or failure and YARN releases application containers." },
  ] },
  "dataproc-ephemeral-workflow": { caption: "An ephemeral cluster lives for the workflow", steps: [
    { title: "Composer or a workflow template", detail: "Provision a cluster with the machine types and dependencies required by the job." },
    { title: "Run Spark jobs and validate output", detail: "Read and publish persistent data outside the cluster." },
    { title: "Delete the cluster", detail: "Arrange cleanup on success and failure so idle infrastructure does not remain billable." },
  ] },
  "dataproc-job": { caption: "How a Dataproc cluster runs a submitted Spark job", steps: [
    { title: "Submit the application", detail: "Dataproc receives the PySpark script, dependencies and configuration and launches the job on the selected cluster." },
    { title: "Start the driver and request executors", detail: "The driver coordinates execution. YARN allocates containers on available worker VMs." },
    { title: "Execute Spark stages", detail: "Executors scan and filter partitions, partially aggregate by customer and shuffle records for final aggregation." },
    { title: "Write results and release resources", detail: "Executors write the output. Dataproc reports job status and logs, and YARN releases the containers." },
  ] },
  "dataproc-autoscaling": { caption: "Spark and Dataproc scale at different layers", steps: [
    { title: "Spark sees pending tasks", detail: "With dynamic allocation, Spark requests more executors from YARN when additional parallelism is useful." },
    { title: "YARN signals resource pressure", detail: "The Dataproc policy evaluates YARN demand over its configured interval and applies worker limits." },
    { title: "Dataproc adds worker VMs", detail: "New NodeManagers provide capacity for executor containers. Scale-down follows the policy and decommissioning behavior." },
  ] },
  "dataproc-lakehouse": { caption: "Native Spark batch processing for an Iceberg lakehouse", steps: [
    { title: "Cloud Storage Parquet", detail: "Read transaction files from the data lake." },
    { title: "Dataproc Spark", detail: "Run custom transformations and distributed joins, then write to a compatible Apache Iceberg table." },
    { title: "BigQuery analytics", detail: "Query supported Iceberg tables through a compatible integration, or load curated output into BigQuery." },
  ] },
  "dataflow-event-pipeline": { caption: "Managed event processing with Dataflow", steps: [
    { title: "Pub/Sub events", detail: "Ingest incoming events continuously." },
    { title: "Dataflow with Apache Beam", detail: "Apply event-time windows, stateful aggregation and deduplication." },
    { title: "BigQuery", detail: "Write analytical results for downstream consumers." },
  ] },
  "dataproc-enterprise-platform": { caption: "Spark batch and Beam streaming feed shared data products", steps: [
    { title: "Ingest and process", detail: "Send database changes through Datastream. Use Dataproc for complex batch processing and Dataflow for streaming events." },
    { title: "Persist raw and curated data", detail: "Store data in Cloud Storage, compatible Iceberg tables or BigQuery according to the workload." },
    { title: "Publish analytical models", detail: "Use BigQuery and Dataform for dimensional models and aggregates serving BI, reporting and ML. Cloud Composer, Cloud Monitoring and IAM support the platform." },
  ] },
  "bq-commitment-allocation": { caption: "A 1,000-slot commitment covers the combined ETL and BI baselines", steps: [
    { title: "Administration project", detail: "Purchase 1,000 committed slots in the US multi-region for Enterprise Edition." },
    { title: "Allocate reservation baselines", detail: "Set 600 baseline slots for ETL and 400 for BI. Additional autoscaling is billed separately." },
    { title: "Assign jobs", detail: "Route ETL and BI query jobs from their respective execution projects to the corresponding pools." },
  ] },
  "bq-team-contention": { caption: "Dedicated capacity protects BI during simultaneous ETL and ad hoc demand", steps: [
    { title: "Shared pool example", detail: "Of 1,000 slots, ad hoc uses 600 and ETL uses 300, leaving 100 for BI when it needs 300." },
    { title: "Dedicated pools", detail: "Give BI 300 baseline slots and size the ETL and ad hoc pools separately. Use borrowing for spare capacity when appropriate." },
  ] },
  "bq-mixed-workloads": { caption: "Execution projects route workloads to independently sized reservations", steps: [
    { title: "Central administration", detail: "Manage Enterprise reservations and consider commitments after validating 1,000 baseline slots of combined demand." },
    { title: "Separate job routing", detail: "Assign ETL, BI, ad hoc and backfill execution projects to their own reservations. Give ETL and BI dedicated baselines." },
    { title: "Shared datasets", detail: "Each workload queries the same enterprise datasets where IAM permits access, with independently managed compute." },
  ] },
  "bq-daily-workload-demand": { caption: "Example demand patterns across a day", steps: [
    { title: "Scheduled ETL", detail: "Batch transformations create recurring peaks around scheduled runs and data-delivery deadlines." },
    { title: "Business-hours BI", detail: "Concurrent dashboard refreshes and user queries sustain daytime demand." },
    { title: "Ad hoc analytics", detail: "Demand arrives irregularly. A separate capped reservation limits exposure to bursts." },
  ] },
  "bq-reservation-scaling": { caption: "A 500-slot baseline supports steady ETL demand", steps: [
    { title: "Steady demand", detail: "The reservation has 500 baseline slots available throughout the day." },
    { title: "Peak demand", detail: "Autoscaling can add up to 1,000 slots, for a configured total of 1,500 in this example." },
    { title: "Demand falls", detail: "Autoscaled capacity scales down under the applicable billing rules. The baseline stays available." },
  ] },
  "bq-snowflake-schema": { caption: "A snowflake schema separates reusable dimension hierarchies", steps: [
    { title: "Transaction fact", detail: "Stores measures and references customer and product dimensions." },
    { title: "Customer branch", detail: "Customer references city, which references country." },
    { title: "Product branch", detail: "Product references category, which references department." },
  ] },
  "bq-nested-order": { caption: "Order 1001 stores customer details and line items in one row", steps: [
    { title: "Order record", detail: "Order ID and order date identify the parent row." },
    { title: "Customer STRUCT", detail: "Customer ID 101 and name Amit form a nested record." },
    { title: "Items ARRAY of STRUCT", detail: "Three repeated records each contain a product ID, quantity and price." },
  ] },
  "bq-scd-write": { caption: "Commit both changes to a Type 2 dimension in one transaction", steps: [
    { title: "Validate staged change", detail: "Confirm the source sequence and effective timestamp for the customer." },
    { title: "Expire current version", detail: "Set valid_to to the effective timestamp and clear is_current." },
    { title: "Insert and commit", detail: "Insert a new current version with its own surrogate key. Roll back both changes on failure." },
  ] },
  "bq-scd-late-correction": { caption: "A late change splits a historical interval", steps: [
    { title: "Before the correction", detail: "Mumbai is valid from April 1 through August 31. Pune becomes current on September 1." },
    { title: "Late change effective June 1", detail: "A source event shows that the customer moved to Bangalore on June 1." },
    { title: "After reconstruction", detail: "Mumbai ends on June 1 and Bangalore ends on September 1. Pune stays current." },
  ] },
  "bq-merge-scan": { caption: "A static date filter narrows the target search", steps: [
    { title: "Key-only match", detail: "BigQuery may search all 12 date partitions to locate 100 changed transactions." },
    { title: "Match with target date filter", detail: "The same batch can search only its affected partitions when the transaction date is stable." },
  ] },
  "bq-cdc-tombstone": { caption: "A delete tombstone prevents a stale update from reviving a row", steps: [
    { title: "Insert at sequence 100", detail: "Create customer 101 with city Delhi." },
    { title: "Delete at sequence 103 arrives early", detail: "Store the key and sequence 103 with is_deleted set to true." },
    { title: "Updates 101 and 102 arrive late", detail: "Reject both as stale. A valid insert at sequence 104 can recreate the customer." },
  ] },
  "bq-dml-queue": { caption: "BigQuery schedules standalone mutating DML per target table", steps: [
    { title: "Submit write jobs", detail: "CDC, backfill and correction pipelines submit UPDATE, DELETE or MERGE jobs." },
    { title: "Run up to two", detail: "Up to two standalone mutating statements execute concurrently per table." },
    { title: "Queue up to 20", detail: "Pending jobs wait for capacity. Requests beyond the queue limit fail." },
  ] },
  "bq-dml-conflicts": { caption: "Partition overlap determines whether standalone mutations can conflict", steps: [
    { title: "Disjoint partitions", detail: "An UPDATE on Nov 26 and a DELETE on Nov 27 can run concurrently." },
    { title: "Overlapping partitions", detail: "A MERGE and an UPDATE both changing Nov 27 can conflict and require a retry." },
  ] },
  "bq-dml-coordination": { caption: "Independent ingestion feeds a coordinated writer", steps: [
    { title: "Stage independently", detail: "CDC, historical backfills and corrections write to separate staging tables." },
    { title: "Coordinate publication", detail: "Group by partition or key, consolidate changes and order them by source sequence." },
    { title: "Publish the curated table", detail: "Apply idempotent mutations, validate business keys and record completed batches." },
  ] },
  "bq-dimensional-pipeline": { caption: "Incremental data from source changes to BI models", steps: [
    { title: "Capture changes and retain replayable input", detail: "Use CDC, streaming offsets or batch watermarks. Preserve operation types, source positions and batch identities in append-only storage." },
    { title: "Validate, order and apply changes to BigQuery", detail: "Deduplicate current-state updates and preserve intermediate changes where dimension history requires them." },
    { title: "Publish facts, dimensions and aggregates", detail: "Use Dataform or Cloud Composer to coordinate transformations, assertions and publication for governed analytics." },
  ] },
  "bq-watermark": { caption: "Process a bounded incremental interval", steps: [
    { title: "Read the last confirmed watermark and capture an upper bound", detail: "Use a stable source position and a batch ID that identifies the interval." },
    { title: "Extract, validate and merge the changes", detail: "Use a composite cursor or a deduplicated overlap window when timestamp collisions or delayed visibility are possible." },
    { title: "Confirm publication, then advance the watermark", detail: "If progress recording fails, reconcile or replay the same batch using idempotent writes." },
  ] },
  "bq-scd-history": { caption: "Customer 101 keeps an effective-dated history", steps: [
    { title: "Key 1001 · Delhi · January 1 to April 1", detail: "April 1 ends the Delhi version and starts the next one." },
    { title: "Key 1002 · Mumbai · April 1 to September 1", detail: "A July transaction resolves to the Mumbai surrogate key." },
    { title: "Key 1003 · Pune · September 1 onward", detail: "An open-ended interval represents the current version. Facts resolve against the interval containing the event time." },
  ] },
  "bq-incremental-merge": { caption: "Prune source and target partitions for an incremental MERGE", steps: [
    { title: "Identify the affected business dates", detail: "Filter staged records by a bounded date range and deduplicate their business keys." },
    { title: "Apply eligible filters to the target", detail: "Use the date and key in the match along with a bounded target predicate. Verify the partitions scanned." },
    { title: "Account for records that move between partitions", detail: "If the partition date can change, reconcile the old partition location as well as the new one to avoid duplicate keys." },
  ] },
  "bq-runnable-slots": { caption: "Runnable work waits when slot capacity is constrained", steps: [
    { title: "A stage has 12 runnable work units", detail: "The work is ready to execute without waiting for upstream input." },
    { title: "Four units execute and eight wait", detail: "Sustained runnable units alongside reservation saturation support a slot contention diagnosis. Compare against other jobs in the reservation." },
  ] },
  "bq-limit-scan": { caption: "LIMIT reduces output after the scan", steps: [
    { title: "Start with a 10 TB non-clustered table", detail: "SELECT * without an eligible filter can require the full scan." },
    { title: "Execute the distributed read", detail: "The query reads its required inputs before producing the requested output." },
    { title: "LIMIT returns at most 100 rows", detail: "Reduce scan bytes by selecting necessary columns and using eligible partition or block filters." },
  ] },
  "bq-bi-engine": { caption: "BI Engine accelerates eligible dashboard queries", steps: [
    { title: "A BI dashboard submits BigQuery SQL", detail: "Repeated dashboard queries often access a common working set." },
    { title: "BI Engine accelerates eligible stages", detail: "Use in-memory data and vectorized execution where supported. Unsupported work uses regular BigQuery execution." },
    { title: "Inspect acceleration statistics", detail: "Verify full, partial or no acceleration before attributing latency changes to BI Engine." },
  ] },
  "bq-slow-baseline": { caption: "Compare a 30-second baseline with a 15-minute regression", steps: [
    { title: "Previous execution · 30 seconds", detail: "Find a comparable successful job with similar parameters and cache behavior." },
    { title: "Current execution · 900 seconds", detail: "Split that duration into queue and execution time, then compare slot-time, shuffle and stage output against the baseline." },
  ] },
  "bq-root-cause": { caption: "Work through a BigQuery regression by diagnostic signal", steps: [
    { title: "Check queue time and scan volume", detail: "Higher queue time points to concurrency or scheduling. Increased bytes processed point to input growth or weaker pruning." },
    { title: "Check slot usage, join output and shuffle", detail: "Correlate runnable work with reservation utilization. Look for intermediate data growth and spill." },
    { title: "Check skew, acceleration and dependencies", detail: "Compare maximum and average worker times. Check cache, materialized views, BI Engine, indexes and changes to upstream data or views." },
    { title: "Validate fixes using comparable runs", detail: "Confirm output correctness and compare cost and latency. Several bottlenecks can contribute to the same regression." },
  ] },
  "bq-regression-workflow": { caption: "Investigate a BigQuery regression before changing SQL or capacity", steps: [
    { title: "Compare the current job to a comparable baseline", detail: "Check input size, cache behavior, bytes billed, slot-time, queue time and execution time." },
    { title: "Locate the expensive stage or capacity constraint", detail: "Use the execution graph for record counts, skew and shuffle. Check runnable units and reservation metrics for contention." },
    { title: "Apply a targeted change and validate it", detail: "Compare cost, latency and output correctness under equivalent test conditions." },
  ] },
  "bq-join-stage": { caption: "A join stage dominates this example execution graph", steps: [
    { title: "Stages 1 and 2 · scan both inputs", detail: "The transaction scan reads 500 million records in 10 seconds. The customer scan reads 20 million records in 5 seconds." },
    { title: "Stage 3 · join and shuffle · 240 seconds", detail: "Five billion output records and 800 GB of shuffle indicate that join cardinality and key uniqueness are worth investigating." },
    { title: "Stages 4 and 5 · aggregate and write", detail: "Customer-level aggregation takes 35 seconds and writing takes 2 seconds. These hypothetical stage timings can overlap in a real plan." },
  ] },
  "bq-preaggregate": { caption: "Pre-aggregation can shrink the input to a join", steps: [
    { title: "Before · join 500 million transaction rows", detail: "The join processes the detailed input before grouping the result." },
    { title: "After · group the same input into 1 million customer totals", detail: "Join the smaller input when it preserves the required business results. Check the cost of the pre-aggregation and verify the actual plan." },
  ] },
  "bq-benchmark": { caption: "Compare cost and work after optimizing the query", steps: [
    { title: "Before · 5 TB processed and 300 seconds elapsed", detail: "The hypothetical baseline uses 100,000 slot-seconds and produces 800 GB of shuffle." },
    { title: "After · 500 GB processed and 40 seconds elapsed", detail: "The example uses 18,000 slot-seconds and produces 80 GB of shuffle. That is 90% less data processed and 82% less slot-time." },
    { title: "Verify the change under comparable conditions", detail: "Use the same inputs and business logic, disable query result caching, and compare counts and aggregates." },
  ] },
  "bq-late-partition": { caption: "A late event lands in different partitions depending on the table design", steps: [
    { title: "The event occurs November 20 and arrives November 27", detail: "The business timestamp and arrival timestamp describe different moments." },
    { title: "Ingestion-time table · November 27", detail: "The default placement follows when BigQuery receives the data." },
    { title: "Time-unit column table · November 20", detail: "The stored business timestamp determines the partition even when the event arrives late." },
  ] },
  "bq-cluster-order": { caption: "How the leading clustering column narrows the scan", steps: [
    { title: "Unclustered · customer 101 appears in several blocks", detail: "The same customer is interleaved with customers 201 and 302." },
    { title: "Clustered · group by customer first, then status", detail: "The query for customer 101 and SUCCESS can skip blocks limited to customers 201 and 302. Block boundaries are illustrative." },
  ] },
  "bq-or-pruning": { caption: "AND and OR filters select different partitions", steps: [
    { title: "November 27 AND status is FAILED", detail: "Rows in other date partitions cannot satisfy both conditions, so those partitions can be pruned." },
    { title: "November 27 OR status is FAILED", detail: "A failure from any date can match. The date predicate alone cannot prune older partitions." },
  ] },
  "bq-cluster-only": { caption: "Compare customer lookups across all dates", steps: [
    { title: "Clustering alone organizes customer ranges across the table", detail: "A selective customer filter can skip unrelated blocks without the query supplying a date." },
    { title: "Partitioned clustering organizes each date separately", detail: "Without a date filter, the engine may need to find matching customer blocks in every date partition." },
  ] },
  "bq-transaction-layout": { caption: "Daily partitions and customer-first clustering for a 50 TB table", steps: [
    { title: "Use approximately 730 daily partitions", detail: "Two years of uniformly distributed data would average about 68.5 GB per day." },
    { title: "Select the November 27 partition", detail: "Skip other dates, including November 25 and 26." },
    { title: "Prune within the selected partition", detail: "Use the leading customer ID and then status to narrow the scan where block metadata allows it. BigQuery manages actual block boundaries." },
  ] },
  "bq-50tb-pruning": { caption: "Illustrative scan sizes for the 50 TB transaction table", steps: [
    { title: "Full table · 50 TB", detail: "Assume 730 equally sized daily partitions and decimal storage units." },
    { title: "30 days · 2.05 TB · 7 days · 479.5 GB", detail: "Each date restriction reduces the number of partitions read." },
    { title: "One day · 68.5 GB · With block pruning · 3.42 GB", detail: "Assuming 95% block pruning within the selected day, the scan is approximately 14,600 times smaller than the full-table example. Actual results depend on layout, columns and filters." },
  ] },
  "bq-cluster-blocks": { caption: "Clustering makes storage blocks easier to prune", steps: [
    { title: "Before clustering · customer IDs are scattered", detail: "A filter for customer 103 may require checking every block because their customer ranges overlap." },
    { title: "After clustering · related IDs share blocks", detail: "In this example, the block containing IDs 101–105 can match. Metadata lets BigQuery skip blocks whose range excludes 103." },
  ] },
  "bq-recluster": { caption: "Automatic reclustering maintains data locality", steps: [
    { title: "Writes add rows to existing clustered data", detail: "New values can be less localized than the existing ranges." },
    { title: "BigQuery reclusters in the background", detail: "For a partitioned table, reclustering works within individual partitions as new data arrives." },
  ] },
  "bq-layout-choice": { caption: "Choose a layout using real query filters", steps: [
    { title: "Look for consistent date or range filters", detail: "If queries regularly restrict a range and partitions will be large enough, start with partitioning." },
    { title: "Look for selective filters within the selected data", detail: "Cluster by frequently filtered columns, putting the most useful leading filter first. Evaluate clustering alone if partitioning offers little benefit." },
    { title: "Benchmark queries before and after the change", detail: "Compare bytes billed, slot-time and latency using representative queries with caching disabled." },
  ] },
  "bq-layout-savings": { caption: "Illustrative scan reduction from 10 TB to 10 GB", steps: [
    { title: "Without pruning · 10 TB", detail: "Assume 100 equal daily partitions and decimal storage units." },
    { title: "After partition pruning · 100 GB", detail: "A date filter selects one daily partition." },
    { title: "After block pruning · 10 GB", detail: "If clustering eliminates 90% of the selected partition, the combined reduction is 99.9%. Actual bytes and savings vary." },
  ] },
  "bq-default-stream": { caption: "Default stream · append with immediate visibility", steps: [
    { title: "The producer sends AppendRows to the default stream", detail: "BigQuery provides the stream automatically. The producer does not assign offsets." },
    { title: "Successful rows become queryable", detail: "Retrying an uncertain append can duplicate rows. Use stable event IDs when deduplication is required." },
  ] },
  "bq-committed-stream": { caption: "Committed stream · append at expected row offsets", steps: [
    { title: "Create a COMMITTED stream", detail: "Persist the stream name and assign each batch its starting row offset." },
    { title: "Append at offsets 0, 1,000 and 2,000", detail: "For batches of 1,000 rows, each successful append advances the next expected offset and makes its rows queryable." },
  ] },
  "bq-pending-stream": { caption: "Pending streams · publish several writers atomically", steps: [
    { title: "Workers append to separate pending streams", detail: "Rows remain invisible to queries while the workers write." },
    { title: "Finalize and verify every required stream", detail: "Recover failed work before preparing the entire batch for publication." },
    { title: "Call BatchCommitWriteStreams for one destination table", detail: "A successful commit publishes the selected streams atomically." },
  ] },
  "bq-buffered-stream": { caption: "Buffered stream · make rows visible with FlushRows", steps: [
    { title: "Append records to an application-created BUFFERED stream", detail: "Accepted rows remain buffered until explicitly flushed." },
    { title: "Flush through the chosen offset", detail: "Rows through the flushed offset become queryable. Use this mode when a supported connector needs explicit incremental visibility." },
  ] },
  "bq-offset-retry": { caption: "Retry a lost acknowledgement at the original offset", steps: [
    { title: "Append 1,000 rows at offset 1,000", detail: "BigQuery persists the batch and expects offset 2,000 next, but the acknowledgement is lost." },
    { title: "Retry the same payload at offset 1,000", detail: "BigQuery returns ALREADY_EXISTS. Verify the original batch mapping before treating the error as confirmation." },
    { title: "Confirm 2,000 stream rows and advance progress", detail: "The retry adds no rows to the existing stream." },
  ] },
  "bq-crash-recovery": { caption: "Recover an uncertain write after a producer crash", steps: [
    { title: "Persist the write intent before sending", detail: "Record the original stream, destination offset, source range and batch identity." },
    { title: "Recover and retry the exact original batch", detail: "An unprotected retry can duplicate all 1,000 rows. Retrying a committed append at the original offset protects that position." },
    { title: "Advance the checkpoint after confirming the outcome", detail: "Reconcile any uncertain result and acknowledge the durable source when appropriate." },
  ] },
  "bq-high-volume": { caption: "Quota-aware ingestion for billions of daily records", steps: [
    { title: "Buffer events in Pub/Sub or Kafka", detail: "Keep source data replayable and allow backlog when the sink is temporarily saturated." },
    { title: "Dataflow scales validation and batching", detail: "Route invalid records to controlled dead-letter storage. Limit parallel writes to available destination capacity." },
    { title: "Append raw data and publish curated results", detail: "Use Storage Write API connections efficiently, then deduplicate by business key and sequence before applying curated changes." },
  ] },
  "bq-ingestion": { caption: "Batch, streaming and CDC ingestion into BigQuery", steps: [
    { title: "Capture from sources according to their delivery model", detail: "Use files and batch extraction for periodic loads, Pub/Sub or Kafka for streams, and Datastream or Debezium for database changes." },
    { title: "Validate and buffer before writing", detail: "Retain replayable raw data, deduplicate where appropriate and route invalid records to restricted dead-letter storage." },
    { title: "Write through the appropriate BigQuery path", detail: "Use load jobs for bulk files, Storage Write API for low-latency streams or managed replication for supported CDC targets." },
    { title: "Reconcile and publish curated tables", detail: "Track committed batches, enforce business rules and publish validated tables for downstream consumers." },
  ] },
  "bq-batch": { caption: "Load immutable staged files and reconcile before publication", steps: [
    { title: "Extract a bounded batch to Cloud Storage", detail: "Keep batch-specific Parquet or Avro paths and validate the expected files and schema." },
    { title: "Submit an atomic load job to BigQuery staging", detail: "Use a deterministic job ID and look up the job after an uncertain response." },
    { title: "Publish to curated tables", detail: "Reconcile counts and rejected records, then merge or replace the affected partitions before advancing source progress." },
  ] },
  "bq-stream": { caption: "Buffer streaming traffic and validate writes", steps: [
    { title: "Pub/Sub or Kafka buffers producer events", detail: "Scale consumers against arrival rate and monitor backlog and lag." },
    { title: "Dataflow validates, enriches and batches", detail: "Route invalid messages to a dead-letter destination with enough context for controlled replay." },
    { title: "Write valid events to BigQuery", detail: "Reuse connections and apply bounded retries. Use the supported connector mode that matches your throughput and delivery requirements." },
  ] },
  "bq-cdc": { caption: "Replicate database changes with their source ordering", steps: [
    { title: "Capture from transaction logs", detail: "Use Datastream or Debezium for supported databases and retain the operation, key and authoritative source position." },
    { title: "Choose managed replication or a custom pipeline", detail: "Replicate directly when supported, or land raw changes for ordering, validation and enrichment." },
    { title: "Apply changes to curated BigQuery tables", detail: "Use managed CDC or a sequence-aware merge. Track deletes and tombstones so older events cannot restore deleted records." },
  ] },
  "bq-checkpoint": { caption: "Confirm BigQuery publication before advancing source progress", steps: [
    { title: "Read a recoverable batch or stream position", detail: "Validate the input and retain stable batch or event IDs for reconciliation." },
    { title: "Write and confirm the destination result", detail: "Check the load job, stream append or curated commit before recording published progress." },
    { title: "Persist progress and acknowledge where applicable", detail: "If progress recording fails after the write, reconcile the committed result or replay through idempotent processing." },
  ] },
  "bigquery-lifecycle": { caption: "From submitted SQL to returned results", steps: [
    { title: "Submit, parse and validate", detail: "Check SQL, table references, data types and access. Return eligible cached results when available." },
    { title: "Optimize and schedule distributed stages", detail: "Plan scans, filters and parallel work units. Allocate available slots as stages become runnable." },
    { title: "Execute in parallel and exchange intermediate results", detail: "Compute partial aggregates and use shuffle where stages need data regrouped by key. Adapt the execution graph if needed." },
    { title: "Finalize and return results", detail: "Complete aggregation and sorting, materialize output and expose execution statistics." },
  ] },
  "bigquery-stage-slots": { caption: "Slots process a stage's parallel work units", steps: [
    { title: "A stage has 2,000 runnable work units", detail: "The amount of parallel work depends on the query plan and data distribution." },
    { title: "1,000 slots are available in this example", detail: "Some work starts immediately. Pending work waits for capacity." },
    { title: "Freed slots take the remaining work", detail: "Stages can overlap, and their slot usage can change during execution." },
  ] },
  "bigquery-fair-slots": { caption: "Example fair scheduling in a 1,000-slot reservation", steps: [
    { title: "Both projects have sufficient runnable demand", detail: "Project A has one query and project B has 20. In this example, each project receives about 500 slots, then its share is distributed among its jobs." },
    { title: "Project A only needs 100 slots", detail: "Project B can use the remaining 900 slots. The scheduler redistributes capacity as workload demand changes." },
  ] },
  "bigquery-broadcast": { caption: "Broadcast a small dimension table to fact-table workers", steps: [
    { title: "Partition the 5 TB transaction input across workers", detail: "Each worker scans its assigned fact data." },
    { title: "Replicate the 10 MB customer input", detail: "Each worker receives the small dimension and joins it locally with its fact partition. The optimizer chooses the actual join strategy." },
  ] },
  "bigquery-hash-join": { caption: "Shuffle two large inputs by the same join key", steps: [
    { title: "Hash transaction_id on both inputs", detail: "Transactions and payments with matching keys are directed to the same execution partition." },
    { title: "Workers perform local hash joins", detail: "Each worker joins the corresponding buckets. Uneven key frequencies can overload a partition." },
  ] },
  "bigquery-same-scan": { caption: "Illustrative job comparison when both queries scan 1 TB", steps: [
    { title: "SUM(amount) · 20 s and 10,000 slot-seconds", detail: "Merge compact partial sums. The example produces 0.01 GB of shuffle output." },
    { title: "COUNT(DISTINCT amount) · 180 s and 90,000 slot-seconds", detail: "A high-cardinality input can require distributed deduplication. The example produces 200 GB of shuffle output." },
  ] },
  "bigquery-skew": { caption: "A hot partition can delay an otherwise parallel stage", steps: [
    { title: "Balanced · 250 million records per worker", detail: "Four workers handle roughly equal portions of the one billion records." },
    { title: "Skewed · one worker receives 850 million records", detail: "The other workers receive 50 million each. Compare maximum and average worker time to find stragglers." },
  ] },
  "bigquery-architecture": { caption: "BigQuery distributed query architecture", steps: [
    { title: "SQL submission and planning", detail: "Validate references and permissions, check for reusable results and build a distributed execution graph when work is required." },
    { title: "Dremel executes stages using slots", detail: "Parallel workers scan, filter and aggregate. Distributed shuffle exchanges intermediate data between stages." },
    { title: "Colossus stores compressed columnar data", detail: "Capacitor organizes native table data for analytical reads. Jupiter connects compute and storage, and Borg provides underlying infrastructure scheduling." },
  ] },
  "bigquery-column-scan": { caption: "Parallel scanning reads only the required data", steps: [
    { title: "Prune partitions and storage blocks", detail: "Use eligible filters and table layout to identify data ranges that can match the request." },
    { title: "Project customer_id, amount and transaction_date", detail: "Workers scan the required columns across their assigned ranges and skip unrelated columns." },
  ] },
  "bigquery-shuffle": { caption: "Partial aggregation, shuffle and global Top 100", steps: [
    { title: "Parallel workers compute local totals", detail: "Four workers produce partial totals of 5,000, 7,000, 3,000 and 10,000 for customer C101." },
    { title: "Shuffle groups partial totals by customer ID", detail: "A downstream worker combines the partial totals for C101 into 25,000. Other workers aggregate other customer groups." },
    { title: "Final stages combine and rank results", detail: "Return the 100 highest revenue totals. Inspect shuffle output and spill in the execution graph when this path is slow." },
  ] },
  "bigquery-compute-storage": { caption: "Query compute scales independently of persistent storage", steps: [
    { title: "Small and large queries receive managed compute capacity", detail: "BigQuery schedules work using slots according to available capacity, concurrent workloads and stage parallelism." },
    { title: "Workers access the same persistent data in Colossus", detail: "Changes in query compute capacity leave the underlying stored dataset in place." },
  ] },
  "bigquery-scan-reduction": { caption: "Illustrative scan reduction with partition and column pruning", steps: [
    { title: "Start with a 10 TB table", detail: "Assume 100 equally sized daily partitions and 100 equally sized columns, using decimal units." },
    { title: "Filter to one day · approximately 100 GB", detail: "The partition filter prunes the other 99 days." },
    { title: "Read five columns · approximately 5 GB", detail: "Under these assumptions the estimated scan falls to one two-thousandth of a full-table scan. Actual bytes vary by table and query." },
  ] },
  "lakehouse-partial-write": { caption: "Atomic table publication protects readers during a partial write", steps: [
    { title: "A Spark job stops after writing 700 of 1,000 files", detail: "Readers scanning the destination prefix directly can discover incomplete output." },
    { title: "The table format publishes only after a successful commit", detail: "Iceberg readers continue using snapshot S1. Delta Lake readers continue using the previous committed transaction-log version." },
  ] },
  "iceberg-conflicts": { caption: "Resolve concurrent Iceberg commits against the latest snapshot", steps: [
    { title: "Spark and Flink both start from snapshot S1", detail: "Both writers can create files while readers continue using the committed state." },
    { title: "Spark commits S2 first", detail: "Flink detects the catalog reference change, refreshes metadata, and validates its proposed operation." },
    { title: "Retry compatible changes or recompute conflicting work", detail: "Independent appends can often be rebased. Overlapping updates or deletes can require coordination, recomputation or aborting the write." },
  ] },
  "bigquery-table-types": { caption: "Where BigQuery table data and metadata live", steps: [
    { title: "Native table · BigQuery stores and manages the data", detail: "Use native BigQuery storage and metadata for warehouse workloads." },
    { title: "External table · BigQuery queries externally managed files", detail: "A standard external table describes the files. A BigLake external table adds delegated access through a connection service account." },
    { title: "BigQuery-managed Iceberg · BigQuery manages the table on Cloud Storage", detail: "BigQuery coordinates writes and maintenance on customer-owned storage. Compatible external engines can read the Iceberg dataset." },
  ] },
  "iceberg-lakehouse": { caption: "Transactional lakehouse from raw events to governed reads", steps: [
    { title: "Ingest source data into Cloud Storage bronze", detail: "Use Datastream, Dataflow or Cloud Run to capture replayable database changes, streams, API data and files." },
    { title: "Transform and publish silver and gold Iceberg tables", detail: "Validate and transform data with supported engines. Commit table snapshots through the authoritative Iceberg REST catalog." },
    { title: "Serve shared committed datasets", detail: "Use compatible BigQuery, Spark and Trino integrations for analytics, BI and ML. Apply orchestration, IAM and governance across the pipeline." },
  ] },
  "iceberg-ownership": { caption: "Choose who owns Iceberg metadata and writes", steps: [
    { title: "Multi-engine platform · Lakehouse runtime catalog", detail: "Compatible Spark, Flink and Trino integrations can access Cloud Storage tables through the shared REST catalog. BigQuery reads are supported and eligible DML is in Preview." },
    { title: "BigQuery-centric platform · BigQuery-managed Iceberg", detail: "BigQuery manages table metadata and writes. External engines use the read-only REST catalog integration for direct Iceberg reads." },
  ] },
  "iceberg-cdc": { caption: "Apply CDC changes through a transactional Iceberg commit", steps: [
    { title: "Capture source database changes", detail: "Use Datastream or Debezium and retain source ordering metadata in a supported landing destination or stream." },
    { title: "Validate, deduplicate and order changes", detail: "Use the business key and authoritative source position. Preserve delete state to protect against late events." },
    { title: "Merge and publish atomically", detail: "A compatible writer applies inserts, updates and deletes through the catalog commit boundary. Advance the external processing watermark after successful publication." },
  ] },
  "iceberg-commit": { caption: "Iceberg publishes new files through an atomic catalog commit", steps: [
    { title: "Read committed snapshot S1", detail: "Resolve the current table state through the authoritative catalog." },
    { title: "Write data files and build new metadata", detail: "Generate manifests and a candidate snapshot without changing what the table currently exposes." },
    { title: "Validate conflicts and attempt the commit", detail: "If the commit succeeds, the table moves to S2. If it fails, readers continue using the current committed snapshot and the writer can reconcile before retrying." },
  ] },
  "iceberg-interoperability": { caption: "Compatible engines share the catalog and committed dataset", steps: [
    { title: "Spark, BigQuery and Trino use supported integrations", detail: "Choose engines by transformation and query needs. Check their supported Iceberg reads and writes independently." },
    { title: "The authoritative catalog resolves table metadata", detail: "Readers discover committed snapshots through a shared table reference." },
    { title: "Cloud Storage holds the shared data and metadata", detail: "Avoid unnecessary copies. Materialize selected native BigQuery tables when performance or feature requirements justify it." },
  ] },
  "lake-formats": { caption: "Reading one column from row-oriented and columnar files", steps: [
    { title: "Avro stores each record together", detail: "ID, name and salary are encoded together within data blocks. This suits record-oriented ingestion and exchange." },
    { title: "Parquet and ORC group values by column", detail: "A compatible reader can fetch salary chunks or streams for SUM(salary) while skipping ID and name data." },
  ] },
  "native-bigquery-load": { caption: "External reads and native BigQuery loads", steps: [
    { title: "External query · read files in Cloud Storage", detail: "Parquet, Avro or ORC layout affects the external read. Supported readers can take advantage of columnar metadata." },
    { title: "Native load · convert to BigQuery storage", detail: "BigQuery ingests each supported format into its own columnar storage. Native partitioning, clustering and query design drive later reads." },
  ] },
  "lake-maintenance": { caption: "Concurrent lake maintenance with committed snapshots", steps: [
    { title: "Isolate ingestion, backfills and maintenance", detail: "Assign separate compute capacity and bounded work to each workload. Coordinate operations that touch the same partitions." },
    { title: "Validate changes and commit table metadata", detail: "Use compatible Iceberg writers and conflict validation to publish an atomic snapshot." },
    { title: "Readers continue on committed snapshots", detail: "BigQuery, Spark or Trino consumers use supported table integrations. Retain files needed by active readers and recovery procedures." },
  ] },
  "lake-incremental": { caption: "Advance incremental progress after a verified commit", steps: [
    { title: "Read changes from a known source position", detail: "Use CDC sequences, offsets or watermarks to identify the batch." },
    { title: "Validate, deduplicate and commit", detail: "Apply inserts, updates and deletes with an idempotent or transactional write." },
    { title: "Record the successful processing boundary", detail: "Advance the checkpoint after verifying publication. If the checkpoint update fails, reconcile before replaying." },
  ] },
  "lake-snapshot-rewrite": { caption: "Iceberg compaction keeps the logical table stable", steps: [
    { title: "S1 references the original files", detail: "Existing readers use the committed snapshot while compaction rewrites an eligible file group." },
    { title: "S2 references compacted files after commit", detail: "New readers can use the compacted layout. Retain older files for snapshots and readers that still need them." },
  ] },
  "petabyte-lake": { caption: "Petabyte-scale data lake from ingestion to consumption", steps: [
    { title: "Databases, APIs, files and event streams feed ingestion", detail: "Use Datastream, Pub/Sub, Dataflow or Cloud Run according to the source and freshness target." },
    { title: "Bronze preserves replayable source data", detail: "Land original extracts and CDC events in Cloud Storage with the source metadata needed for recovery." },
    { title: "Silver validates and standardizes", detail: "Dataproc or Dataflow cleans and deduplicates data. Use Parquet and compatible Iceberg tables for curated datasets." },
    { title: "Gold publishes business-ready data", detail: "Use Spark or BigQuery for joins, aggregates and business rules. Serve through BigQuery, BigLake, Spark, Trino or Vertex AI as appropriate." },
    { title: "Operate shared controls across layers", detail: "Use Cloud Composer for orchestration, catalog and lineage tooling for governance, IAM for access and Cloud Monitoring for operations." },
  ] },
  "lake-boundaries": { caption: "Organize lake buckets around operational boundaries", steps: [
    { title: "Production · domain-owned datasets", detail: "Separate finance and customer buckets where their IAM, region or retention policies differ. Keep historical archive data under its own policy." },
    { title: "Non-production · development and staging", detail: "Use isolated projects and bucket policies for experimental data and integration tests." },
    { title: "Shared services · governance and monitoring", detail: "Centralize catalog, security and observability where data residency and organizational boundaries permit." },
  ] },
  "iceberg-metadata": { caption: "How Iceberg metadata guides an analytical read", steps: [
    { title: "The engine resolves the table entry through its catalog", detail: "The catalog points to committed table metadata and provides a compatible commit boundary for writers." },
    { title: "The engine reads snapshot and manifest metadata", detail: "Partition information and file statistics help select candidate files without listing every object." },
    { title: "Read selected Parquet files from Cloud Storage", detail: "Supported engines can apply further column and predicate pruning as they read the selected files." },
  ] },
  "lake-pruning": { caption: "A date filter prunes unrelated partitions", steps: [
    { title: "Query requests transactions for November 27", detail: "The engine matches the date filter to the partition layout or Iceberg partition transform." },
    { title: "Read November 27 and skip other partitions", detail: "In this example, November 24–26 and November 28–30 are excluded before file reads." },
  ] },
  "lake-compaction": { caption: "Compact roughly 1 TB without changing the logical dataset", steps: [
    { title: "Before · 1,000,000 files of 1 MB each", detail: "Listing, opening and scheduling many small files adds overhead." },
    { title: "After · approximately 3,907 files of 256 MB", detail: "Rewrite selected files through table-aware maintenance and commit the updated file set atomically." },
  ] },
  "lake-lifecycle": { caption: "Illustrative age-based lifecycle for archive candidates", steps: [
    { title: "Standard · first 30 days", detail: "Keep active data available for frequent processing and queries." },
    { title: "Nearline · days 31–90", detail: "Transition objects whose access has become infrequent." },
    { title: "Coldline · days 91–365", detail: "Check retrieval requirements for rarely accessed historical data." },
    { title: "Archive · after 365 days", detail: "Use for eligible long-term retention and account for retrieval charges and minimum storage duration." },
  ] },
  "storage-namespaces": { caption: "Compare flat object names and hierarchical folders", steps: [
    { title: "Flat namespace · slashes are part of the object name", detail: "Applications list by prefix. Moving a folder-like prefix generally means copying and deleting each object." },
    { title: "Hierarchical namespace · folders are resources", detail: "A supported folder rename updates the folder atomically. Use a compatible connector and committer to take advantage of it." },
  ] },
  "storage-conflict": { caption: "Generation matching prevents a lost update", steps: [
    { title: "Writers A and B read generation 1001", detail: "Both prepare a write with ifGenerationMatch=1001." },
    { title: "Writer A succeeds and creates generation 2045", detail: "The precondition matches at the time of the write." },
    { title: "Writer B receives HTTP 412", detail: "Reload the current object and reconcile the intended changes before retrying." },
  ] },
  "storage-compose": { caption: "Combine concurrently uploaded object parts", steps: [
    { title: "Split a 4 GB source into four temporary parts", detail: "Upload the four 1 GB components in parallel." },
    { title: "Compose the components in order", detail: "Create one complete destination object from the uploaded parts." },
    { title: "Verify and clean up", detail: "Validate the final object and remove temporary components if retention policies allow." },
  ] },
  "storage-resume": { caption: "Resume an interrupted 10 GB upload", steps: [
    { title: "Start a resumable session and upload chunks", detail: "The connection drops after the service accepts 7 GB in this example." },
    { title: "Query the server-confirmed offset", detail: "Resume the same session and send the remaining 3 GB." },
    { title: "Finalize the complete object", detail: "Keep the session URI private and verify integrity after the upload completes." },
  ] },
  "storage-range": { caption: "Spark reads selected ranges of a Parquet object", steps: [
    { title: "Read the Parquet footer", detail: "Use metadata to locate the row groups and columns needed by the query." },
    { title: "Fetch only the required byte ranges", detail: "Distribute reads across workers and pin related requests to the same object generation." },
  ] },
  "spark-partial-write": { caption: "A Spark job can fail after writing only part of its output", steps: [
    { title: "Spark expects 1,000 output objects", detail: "Each successfully finalized object can become visible independently." },
    { title: "The job stops with 650 written and 350 missing", detail: "A reader scanning the final prefix directly could process incomplete output. A separate publication marker or commit controls when the dataset becomes available." },
  ] },
  "storage-staging": { caption: "Validate isolated staging output before publishing", steps: [
    { title: "Write to a unique run-specific path", detail: "Keep consumers on the previously published version." },
    { title: "Check completion, schema, counts and business rules", detail: "Publish only when validation passes. Investigate failed runs and clean up abandoned files safely." },
  ] },
  "storage-manifest": { caption: "Publish an immutable dataset through an atomic pointer", steps: [
    { title: "current.json points to committed batch 002", detail: "Consumers read the immutable files listed by that version." },
    { title: "Batch 003 fails before validation completes", detail: "The manifest continues to point to batch 002. On future successful publication, update the pointer using a generation precondition." },
  ] },
  "storage-iceberg": { caption: "An Iceberg snapshot controls which files readers see", steps: [
    { title: "Snapshot S1 is committed and readable", detail: "Spark writes new files separately from the currently published snapshot." },
    { title: "Attempt an atomic catalog commit", detail: "On success, readers using Iceberg metadata can see S2. On failure, S1 remains active and the new files stay unreferenced." },
  ] },
  "storage-architecture": { caption: "Conceptual Cloud Storage architecture", steps: [
    { title: "Dataproc, Dataflow and BigQuery access objects", detail: "Processing engines use supported connectors, SDKs or the Cloud Storage API." },
    { title: "The API authenticates and authorizes the request", detail: "IAM and applicable policies control access to the bucket and object." },
    { title: "Managed storage maintains object data and metadata", detail: "Google manages redundancy and recovery. Object metadata includes the name, generation and integrity information." },
  ] },
  "storage-io": { caption: "Write a new generation and read the committed object", steps: [
    { title: "Upload bytes through an authorized request", detail: "Cloud Storage processes the content and maintains integrity information." },
    { title: "Finalize a complete object generation", detail: "A successful replacement creates a new generation. Readers see whole committed objects." },
    { title: "Read the object or selected byte ranges", detail: "Spark and other engines can fetch metadata and relevant Parquet ranges in parallel. Use a generation to keep related reads consistent." },
  ] },
  "storage-tiers": { caption: "Choose a storage class by access frequency and retention", steps: [
    { title: "Standard · frequently accessed data", detail: "Use for active datasets with no minimum storage duration." },
    { title: "Nearline and Coldline · infrequent access", detail: "Compare retrieval charges with their 30-day and 90-day minimum storage durations." },
    { title: "Archive · long-term retention", detail: "Objects stay accessible online. Account for the 365-day minimum duration and retrieval costs." },
  ] },
  "storage-lakehouse": { caption: "Use Cloud Storage as the persistent layer of a data lake", steps: [
    { title: "Ingest database changes, APIs and events", detail: "Use Datastream, Dataflow or Cloud Run as appropriate and land replayable files in bronze storage." },
    { title: "Validate and standardize silver data", detail: "Use Dataproc or Dataflow to clean and deduplicate data. Publish Parquet files or Iceberg tables through supported writers." },
    { title: "Publish gold datasets for analytics and ML", detail: "Use curated data in BigQuery, Vertex AI or other consumers. Apply shared orchestration, IAM, monitoring and lifecycle controls." },
  ] },
  "spark-deployment": { caption: "Spark execution on VMs, Kubernetes and managed infrastructure", steps: [
    { title: "Compute Engine · self-managed Spark", detail: "Install Spark and dependencies, configure a cluster manager such as YARN or standalone mode, and operate the worker VMs." },
    { title: "GKE · driver and executor pods", detail: "The driver requests executor pods and Kubernetes assigns them to nodes. Control images, scheduling and resource quotas." },
    { title: "Managed Service for Apache Spark · managed provisioning", detail: "Submit the workload to a managed cluster or serverless runtime. Your team still tunes the Spark application." },
  ] },
  "cloud-run-models": { caption: "Choose a Cloud Run execution model by lifecycle", steps: [
    { title: "Service · receive a request and return a response", detail: "Scale instances for HTTP or supported event deliveries." },
    { title: "Job · start tasks and wait for completion", detail: "Trigger scheduled or on-demand executions and configure parallelism and task retries." },
    { title: "Function · handle a focused HTTP request or event", detail: "Use the function deployment model for small handlers such as validating an uploaded object." },
  ] },
  mig: { caption: "A regional managed instance group runs a worker fleet", steps: [
    { title: "Instance template defines the worker VM", detail: "Specify the machine type, image, disks, network and startup configuration." },
    { title: "The regional group distributes workers across zones", detail: "The group manages lifecycle and rolling updates for the common template." },
    { title: "Autoscaling changes fleet size and autohealing replaces unhealthy workers", detail: "Set capacity bounds and health checks appropriate to the ingestion workload." },
  ] },
  autoscaling: { caption: "Scale workers using demand and downstream capacity", steps: [
    { title: "Observe backlog, lag or utilization", detail: "Choose a metric that tracks the processing bottleneck for the workload." },
    { title: "Add workers within configured limits", detail: "Account for provisioning delay and downstream limits such as database connections." },
    { title: "Scale in as demand falls", detail: "Preserve required baseline capacity and let workers checkpoint or drain when the service supports it." },
  ] },
  "compute-capacity": { caption: "Combine baseline commitments with elastic capacity", steps: [
    { title: "Predictable baseline · evaluate commitments", detail: "Commit only to eligible usage you expect to sustain. Evaluate reservations separately if physical capacity matters." },
    { title: "Variable demand · scale standard capacity", detail: "Keep room for startup time, service quotas and peak SLA requirements." },
    { title: "Retryable work · consider Spot VMs", detail: "Use checkpointing, idempotent writes and standard-capacity fallback where required." },
  ] },
  "api-ingestion": { caption: "Scheduled REST API ingestion with Cloud Run", steps: [
    { title: "Cloud Scheduler starts a Cloud Run job", detail: "Use a scoped identity to invoke the job on schedule." },
    { title: "The job reads the source API", detail: "Handle pagination, rate limits and retries using credentials from Secret Manager." },
    { title: "Land source data in Cloud Storage", detail: "Publish validated data to BigQuery and advance the extraction watermark after success." },
  ] },
  "spark-batch": { caption: "Distributed Spark batch processing", steps: [
    { title: "Cloud Composer submits a Spark job", detail: "Choose a managed cluster or Serverless Spark based on workload frequency and runtime needs." },
    { title: "Spark reads Cloud Storage and transforms the data", detail: "Distribute joins and aggregations. Monitor skew, shuffle, spill and retries." },
    { title: "Publish validated results", detail: "Commit Iceberg tables or load curated BigQuery outputs." },
  ] },
  "beam-streaming": { caption: "Continuous event processing with Dataflow", steps: [
    { title: "Pub/Sub or Kafka provides a durable stream", detail: "Buffer incoming events and retain enough history for recovery." },
    { title: "Dataflow validates, deduplicates and aggregates", detail: "Use Apache Beam state, windows and watermarks according to the business lateness policy." },
    { title: "Write results to BigQuery or Cloud Storage", detail: "Monitor lag and protect correctness with sink behavior appropriate to retries and replay." },
  ] },
  "compute-responsibility": { caption: "How compute responsibilities shift across GCP services", steps: [
    { title: "Compute Engine · manage the VM guest environment", detail: "Google manages the physical infrastructure and virtualization. Your team manages the guest OS, runtime, application and VM capacity." },
    { title: "GKE Standard · manage Kubernetes workloads and node pools", detail: "Google manages the control plane. Your team configures containers, pods and node pools. Autopilot also manages node provisioning." },
    { title: "Cloud Run · deploy the container or function", detail: "Your team manages application code and dependencies. Google manages the host environment, scheduling and execution infrastructure." },
  ] },
  "compute-platform": { caption: "Combine compute services in an enterprise data platform", steps: [
    { title: "Ingest through workload-specific services", detail: "Use Cloud Run for REST APIs, Debezium on GKE for database changes, and Pub/Sub for application events." },
    { title: "Retain batch inputs and buffer streams", detail: "Land historical data in Cloud Storage and use Pub/Sub to decouple streaming producers from consumers." },
    { title: "Process with Spark or Beam", detail: "Use Dataproc for distributed historical ETL and Dataflow for continuous streaming transformations." },
    { title: "Publish to BigQuery and coordinate dependencies", detail: "Use BigQuery for SQL transformations and serving, and Cloud Composer for scheduled orchestration. Apply shared IAM, networking and observability controls." },
  ] },
  "connectivity-options": { caption: "Choose the connectivity mechanism by what needs to be reachable", steps: [
    { title: "Shared VPC · projects share one network", detail: "A host project manages subnets that attached service projects can use." },
    { title: "VPC Peering · two networks exchange routes", detail: "Each VPC remains independently managed. Peering does not automatically connect a third network." },
    { title: "PSC · expose an individual service", detail: "The consumer uses a private endpoint for a supported producer service." },
    { title: "PSA · connect to compatible managed service networks", detail: "Allocate a non-overlapping range for the service producer and establish the service networking connection." },
  ] },
  "dataproc-connectivity": { caption: "Private Dataproc workers use different paths for APIs and the internet", steps: [
    { title: "Dataproc cluster · internal IPs only", detail: "Place the master and workers in the selected regional subnet and use the cluster service account for API authorization." },
    { title: "Google APIs · Private Google Access or a PSC endpoint", detail: "Configure the required DNS and routes for Google Cloud Storage, BigQuery and other supported APIs." },
    { title: "External services · Cloud NAT or approved repositories", detail: "Use controlled egress for external APIs and dependencies. Review firewall or proxy rules separately." },
  ] },
  "hybrid-connectivity": { caption: "Two paths from an on-premises database to Google Cloud", steps: [
    { title: "HA VPN · encrypted tunnels", detail: "Connect through the internet with IPsec and redundant tunnels. Validate sustained capacity and latency for CDC and recovery traffic." },
    { title: "Cloud Interconnect · private links", detail: "Use dedicated or partner connectivity for sustained throughput. Add an approved encryption mechanism where required." },
    { title: "Choose using the ingestion window and failure budget", detail: "Compare peak volume, historical migration time, operational cost and throughput during a link failure." },
  ] },
  "postgres-diagnostics": { caption: "Trace a Dataflow worker connection to private PostgreSQL", steps: [
    { title: "Dataflow worker · 10.10.1.25", detail: "Confirm the worker uses the expected region, VPC and subnet." },
    { title: "Resolve the database hostname and validate routes", detail: "Verify DNS, the forward route and the database network's return route over the intended private connection." },
    { title: "Check firewall and TCP reachability", detail: "Confirm that approved worker sources can reach TCP 5432 and check the applicable ingress and egress controls." },
    { title: "PostgreSQL · 10.20.1.10:5432", detail: "Once TCP connects, test TLS, database authentication and connection capacity." },
  ] },
  "private-platform": { caption: "Private network paths for a GCP data platform", steps: [
    { title: "On-premises databases connect over HA VPN or Cloud Interconnect", detail: "Use redundant links and Cloud Router for BGP route exchange. Encrypt database sessions with TLS." },
    { title: "A production Shared VPC hosts regional workload subnets", detail: "Place ingestion, Dataflow, Dataproc and Cloud Composer in approved subnets. Use PSA or PSC for supported private Cloud SQL connectivity." },
    { title: "Route traffic by destination", detail: "Use Private Google Access or PSC for BigQuery, Cloud Storage, Pub/Sub and Secret Manager APIs. Send approved external traffic through Cloud NAT or a proxy." },
    { title: "Apply independent security controls", detail: "Use firewall rules, workload IAM, service perimeters and audit logging to control reachability, authorization and data movement." },
  ] },
  "shared-vpc": { caption: "Shared VPC separates network ownership from workload ownership", steps: [
    { title: "Production host project owns the network", detail: "The network team manages Shared VPC, regional subnets, firewall policies, private DNS, NAT and hybrid routes." },
    { title: "Attached service projects run the workloads", detail: "Dataflow, Dataproc and Cloud Composer teams deploy into approved shared subnets using scoped identities and permissions." },
  ] },
  "nat-egress": { caption: "Outbound internet access for workers with private IPs", steps: [
    { title: "A worker initiates an approved outbound connection", detail: "A private Dataflow or Dataproc worker may need to reach a package repository or external API." },
    { title: "Cloud NAT translates the outgoing connection", detail: "The remote service replies through the existing connection. Use firewall policy or a proxy for destination restrictions." },
    { title: "The worker receives the response", detail: "Monitor NAT logs and resource usage to investigate connection failures and port pressure." },
  ] },
  "iam-decision": { caption: "How an IAM request is evaluated", steps: [
    { title: "Identify the principal, resource and permission", detail: "Find the applicable resource and ancestor policies." },
    { title: "Check eligibility and explicit denies", detail: "Evaluate applicable principal access boundaries and deny rules, including exceptions and conditions." },
    { title: "Require an applicable allow grant", detail: "The requested permission must be granted. Other controls such as VPC Service Controls may still block the operation." },
  ] },
  "service-account-identity": { caption: "Separate service account authentication, impersonation and permissions", steps: [
    { title: "Get credentials for the service account", detail: "An attached workload obtains credentials through its runtime. An authorized impersonator obtains temporary credentials for the target account." },
    { title: "Send an authenticated request", detail: "The destination evaluates the request under the service account identity." },
    { title: "Apply the account's resource permissions", detail: "Grant roles on the required resources separately from the permissions to attach or impersonate the account." },
  ] },
  "adc-order": { caption: "Application Default Credentials discovery order", steps: [
    { title: "Credential file from GOOGLE_APPLICATION_CREDENTIALS", detail: "Check the explicitly configured file first." },
    { title: "Local ADC credential file", detail: "If no file is configured through the variable, look for credentials created by application-default login." },
    { title: "Metadata server for the attached service account", detail: "In supported runtimes, use the attached identity when neither earlier source is available." },
  ] },
  federation: { caption: "Exchange an external workload identity for short-lived Google credentials", steps: [
    { title: "The external identity provider issues credentials", detail: "The workload uses its AWS, Azure, CI or other supported identity." },
    { title: "Google STS exchanges the credential", detail: "The workload identity provider validates issuer trust, attribute mapping and configured conditions." },
    { title: "Use the federated token or impersonate a service account", detail: "Grant the federated principal direct access where supported, or allow it to obtain a short-lived token for a specific service account." },
  ] },
  "worker-identity": { caption: "Find the identity used for a cross-project Dataflow write", steps: [
    { title: "Project A · Dataflow worker service account", detail: "Verify this account on the running job and match it to the principal in audit logs." },
    { title: "Project B · BigQuery destination", detail: "Check access to the analytics.transactions table or its containing dataset for that worker identity." },
  ] },
  "iam-pipeline-troubleshooting": { caption: "Trace the failing BigQuery operation and fix its scope", steps: [
    { title: "Source read succeeds", detail: "The worker can access the Cloud Storage source. Inspect the error for the specific BigQuery operation and permission." },
    { title: "Check the destination and job execution project", detail: "Scope data access to the destination dataset. Grant job creation in the project that runs jobs only if the write method requires it." },
    { title: "Check other restrictions and retest", detail: "Review applicable denies, service perimeters and encryption key access. Verify the write under the worker identity." },
  ] },
};

const storageRates = [
  { name: "Standard", storage: 0.02, retrieval: 0 },
  { name: "Nearline", storage: 0.01, retrieval: 0.01 },
  { name: "Coldline", storage: 0.004, retrieval: 0.02 },
  { name: "Archive", storage: 0.0012, retrieval: 0.05 },
];

function GcpStorageCostCalculator() {
  const [volume, setVolume] = useState(100);
  const [retrievalPercent, setRetrievalPercent] = useState(20);
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const costs = storageRates.map(({ name, storage, retrieval }) => {
    const storageCost = volume * 1024 * storage;
    const retrievalCost = volume * 1024 * retrievalPercent / 100 * retrieval;
    return { name, storageCost, retrievalCost, total: storageCost + retrievalCost };
  });
  const cheapest = costs.reduce((lowest, cost) => cost.total < lowest.total ? cost : lowest);

  return (
    <ArchitectureFigure caption="Illustrative monthly Cloud Storage class costs">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-2 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs">
          <span className="block">Stored data ({volume} TiB)</span>
          <input type="range" min={1} max={1000} value={volume} onChange={(event) => setVolume(event.currentTarget.valueAsNumber)} className="w-full accent-blue-400" />
        </label>
        <label className="space-y-2 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs">
          <span className="block">Data retrieved monthly ({retrievalPercent}%)</span>
          <input type="range" min={0} max={200} value={retrievalPercent} onChange={(event) => setRetrievalPercent(event.currentTarget.valueAsNumber)} className="w-full accent-blue-400" />
        </label>
      </div>
      <dl className="grid gap-2 sm:grid-cols-2">
        {costs.map(({ name, storageCost, retrievalCost, total }) => (
          <div key={name} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs">
            <dt className="font-bold text-white">{name}</dt>
            <dd className="tabular-nums">
              <span className="block text-sm font-bold text-white">{currency.format(total)}/mo</span>
              Storage {currency.format(storageCost)} · Retrieval {currency.format(retrievalCost)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-sm font-bold text-white" aria-live="polite">Lowest estimated cost: {cheapest.name}</p>
      <p className="text-xs leading-5">Uses sample USD rates. Operations, transfer, early deletion and other charges are excluded.</p>
      <button type="button" className="rounded-md border border-neutral-600 px-3 py-2 text-xs font-semibold hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400" onClick={() => { setVolume(100); setRetrievalPercent(20); }}>Reset assumptions</button>
    </ArchitectureFigure>
  );
}

function BigQueryIngestionCapacityCalculator() {
  const [dailyBillions, setDailyBillions] = useState(5);
  const [recordKb, setRecordKb] = useState(1);
  const [peakMultiplier, setPeakMultiplier] = useState(5);
  const averageRecords = dailyBillions * 1_000_000_000 / 86_400;
  const peakRecords = averageRecords * peakMultiplier;
  const peakMb = peakRecords * recordKb / 1000;
  const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
  const results = [
    ["Daily payload", `${format.format(dailyBillions * recordKb)} TB`],
    ["Average records/s", Math.round(averageRecords).toLocaleString("en-US")],
    ["Peak records/s", Math.round(peakRecords).toLocaleString("en-US")],
    ["Peak throughput", `${format.format(peakMb)} MB/s`],
    ["Required throughput with 30% headroom", `${format.format(peakMb * 1.3)} MB/s`],
  ];

  return (
    <ArchitectureFigure caption="BigQuery ingestion capacity estimator">
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Daily records (billions)", value: dailyBillions, min: 0.5, max: 20, step: 0.5, update: setDailyBillions },
          { label: "Average record size (KB)", value: recordKb, min: 0.1, max: 10, step: 0.1, update: setRecordKb },
          { label: "Peak traffic multiplier", value: peakMultiplier, min: 1, max: 10, step: 0.5, update: setPeakMultiplier },
        ].map(({ label, value, min, max, step, update }) => (
          <label key={label} className="space-y-2 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs">
            <span className="block">{label} · {format.format(value)}</span>
            <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => update(event.currentTarget.valueAsNumber)} className="w-full accent-blue-400" />
          </label>
        ))}
      </div>
      <dl className="grid gap-2 sm:grid-cols-2" aria-live="polite">
        {results.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs">
            <dt>{label}</dt>
            <dd className="mt-1 text-sm font-bold tabular-nums text-white">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">Estimates use decimal units and exclude serialization, compression and protocol overhead.</p>
      <button type="button" className="rounded-md border border-neutral-600 px-3 py-2 text-xs font-semibold hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400" onClick={() => { setDailyBillions(5); setRecordKb(1); setPeakMultiplier(5); }}>Reset assumptions</button>
    </ArchitectureFigure>
  );
}

const pricingInputs = [
  { key: "tib", label: "Monthly billable data (TiB)", step: 1 },
  { key: "slots", label: "Average billable slots", step: 1 },
  { key: "hours", label: "Charged hours per month", step: 1, max: 744 },
  { key: "tibRate", label: "On-demand rate (USD/TiB)", step: 0.01 },
  { key: "slotRate", label: "Capacity rate (USD/slot-hour)", step: 0.001 },
] as const;

function BigQueryPricingEstimator() {
  const [inputs, setInputs] = useState<Record<(typeof pricingInputs)[number]["key"], string>>({
    tib: "3000", slots: "500", hours: "730", tibRate: "6.25", slotRate: "0.06",
  });
  const valid = pricingInputs.every(({ key }) =>
    inputs[key] !== "" && Number.isFinite(Number(inputs[key])) && Number(inputs[key]) >= 0
  ) && Number(inputs.hours) <= 744;
  const onDemand = Number(inputs.tib) * Number(inputs.tibRate);
  const capacity = Number(inputs.slots) * Number(inputs.hours) * Number(inputs.slotRate);
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const breakEven = Number(inputs.tibRate) > 0 ? capacity / Number(inputs.tibRate) : null;

  return (
    <ArchitectureFigure caption="Estimate monthly BigQuery compute costs using illustrative rates">
      <div className="grid gap-3 sm:grid-cols-2">
        {pricingInputs.map((input) => (
          <label key={input.key} className="text-xs font-semibold">
            {input.label}
            <input
              className="mt-1 block w-full rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1 text-white"
              type="number"
              min={0}
              max={"max" in input ? input.max : undefined}
              step={input.step}
              value={inputs[input.key]}
              onChange={(event) => setInputs({ ...inputs, [input.key]: event.currentTarget.value })}
            />
          </label>
        ))}
      </div>
      <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-sm" aria-live="polite">
        {valid && Number.isFinite(onDemand) && Number.isFinite(capacity) ? (
          <dl className="grid grid-cols-2 gap-1">
            <dt>On-demand</dt><dd>{currency.format(onDemand)}</dd>
            <dt>Capacity-based</dt><dd>{currency.format(capacity)}</dd>
            <dt>Monthly difference</dt><dd>{currency.format(Math.abs(onDemand - capacity))}</dd>
            <dt>Break-even volume</dt><dd>{breakEven !== null && Number.isFinite(breakEven) ? breakEven.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " TiB" : "Unavailable"}</dd>
          </dl>
        ) : <p>Enter nonnegative values and up to 744 charged hours.</p>}
      </div>
      <p className="text-xs leading-5">Estimates exclude free allowances, discounts, storage and ingestion.</p>
    </ArchitectureFigure>
  );
}

const workerSizingInputs = [
  { label: "Input dataset size (TB)", step: 0.1 },
  { label: "Processing SLA (hours)", step: 0.1 },
  { label: "Measured throughput per worker (MB/s)", step: 0.1 },
  { label: "Throughput headroom (%)", step: 1 },
];

function DataprocWorkerEstimator() {
  const [values, setValues] = useState(["20", "4", "30", "30"]);
  const [size, hours, workerThroughput, headroom] = values.map(Number);
  const required = size * 1000 / (hours * 3600);
  const target = required * (1 + headroom / 100);
  const workers = Math.ceil(target * 1000 / workerThroughput);
  const valid = values.every((value) => value.trim() !== "" && Number.isFinite(Number(value))) &&
    size > 0 && hours > 0 && workerThroughput > 0 && headroom >= 0 &&
    workers > 0 && Number.isSafeInteger(workers * 16);

  return (
    <ArchitectureFigure caption="Estimate Dataproc workers from measured throughput and the processing deadline">
      <div className="grid gap-3 sm:grid-cols-2">
        {workerSizingInputs.map(({ label, step }, index) => (
          <label key={label} className="text-xs font-semibold">
            {label}
            <input
              className="mt-1 block w-full rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1 text-white"
              type="number"
              min={0}
              step={step}
              value={values[index]}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setValues((previous) => previous.map((entry, position) => position === index ? value : entry));
              }}
            />
          </label>
        ))}
      </div>
      <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-sm" aria-live="polite">
        {valid ? (
          <dl className="grid grid-cols-2 gap-1">
            <dt>Required throughput</dt><dd>{required.toFixed(2)} GB/s</dd>
            <dt>Throughput with headroom</dt><dd>{target.toFixed(2)} GB/s</dd>
            <dt>Estimated workers</dt><dd>{workers.toLocaleString("en-US")}</dd>
            <dt>Worker vCPUs</dt><dd>{(workers * 16).toLocaleString("en-US")}</dd>
            <dt>Spark executors</dt><dd>{(workers * 3).toLocaleString("en-US")}</dd>
            <dt>Concurrent task slots</dt><dd>{(workers * 12).toLocaleString("en-US")}</dd>
          </dl>
        ) : <p>Enter positive sizing inputs and nonnegative headroom within a calculable range.</p>}
      </div>
      <p className="text-xs leading-5">Uses decimal throughput units and assumes linear scaling, 16 vCPUs and three four-core executors per worker. Benchmark end-to-end throughput including shuffle and output.</p>
    </ArchitectureFigure>
  );
}

const pubSubFlows: Record<string, { caption: string; steps: { title: string; detail: string }[] }> = {
  "pubsub-ack-gap": {
    caption: "A committed business update can outlive an unacknowledged delivery",
    steps: [
      { title: "Receive → Commit", detail: "The worker commits the business update and its deduplication record in one transaction." },
      { title: "Worker fails before ACK", detail: "Pub/Sub has no successful acknowledgement. The delivery becomes eligible for retry after the deadline expires." },
      { title: "Redelivery → Deduplicate → ACK", detail: "The next worker recognizes the committed event ID, skips the duplicate update and acknowledges the current delivery." },
    ],
  },
  "pubsub-ordered-redelivery": {
    caption: "A failed delivery can make later messages for the same ordering key eligible for redelivery",
    steps: [
      { title: "One key · M1 → M2 → M3", detail: "Messages are delivered in sequence for this key. Other keys can progress independently." },
      { title: "M2 misses its acknowledgement deadline", detail: "Pub/Sub can redeliver M2 and subsequent messages for that key, including M3 under default delivery semantics." },
      { title: "Process the retry idempotently", detail: "Preserve the sequence and use event IDs to avoid repeating already committed effects." },
    ],
  },
  "pubsub-dead-letter": {
    caption: "Persistent delivery failures go to a separate subscription for investigation",
    steps: [
      { title: "Orders subscription → Worker", detail: "Commit and acknowledge valid orders. Retry recoverable errors with backoff." },
      { title: "Repeated failure → Dead-letter topic", detail: "With forwarding configured and IAM in place, Pub/Sub can forward persistently failing messages." },
      { title: "Dead-letter subscription → Controlled replay", detail: "Investigate the error, fix the cause and replay at a controlled rate with the original business event identity." },
    ],
  },
  "pubsub-isolated-replay": {
    caption: "An isolated recovery path stages and verifies corrections before updating production",
    steps: [
      { title: "Retained messages → Recovery subscription", detail: "Seek to a valid pre-incident snapshot or the verified publish-time boundary." },
      { title: "Corrected application → Staging", detail: "Filter to the affected scope, bound the replay rate and write using stable event IDs." },
      { title: "Reconcile → Merge", detail: "Validate missing and duplicate records, compare business totals and merge only confirmed corrections." },
    ],
  },
  "pubsub-delivery-lifecycle": {
    caption: "Publication confirms durable acceptance. A subscription ACK records processing progress.",
    steps: [
      { title: "Publisher → Pub/Sub topic", detail: "Pub/Sub stores the message durably and confirms publication." },
      { title: "Subscription → Consumer", detail: "Pub/Sub delivers the message with an acknowledgement deadline. A pull client can extend the lease while processing." },
      { title: "Consumer → Durable output", detail: "Commit the required downstream operation using a stable business event ID." },
      { title: "ACK or redelivery", detail: "A successful ACK records progress for this subscription. A NACK or expired deadline makes the message eligible for redelivery." },
    ],
  },
  "pubsub-replay-path": {
    caption: "Replay restores delivery eligibility so corrected processing can rebuild downstream results",
    steps: [
      { title: "Identify the recovery boundary", detail: "Use an unexpired snapshot or identify the affected window using Pub/Sub publish time and retained messages." },
      { title: "Seek the subscription", detail: "Restore snapshot acknowledgement state or use a timestamp. Allow delivery to converge after the seek." },
      { title: "Reprocess and reconcile", detail: "Run corrected logic with idempotent writes, then verify the results against the source events." },
    ],
  },
  "pubsub-reliable-ingestion": {
    caption: "An order-event pipeline decouples publishing from processing and recovery",
    steps: [
      { title: "E-commerce application → Pub/Sub", detail: "Publish order events with stable event IDs and retain them for the required recovery window." },
      { title: "Subscription → Dataflow", detail: "Validate and enrich order events. Send invalid records to the pipeline's error output." },
      { title: "Dataflow → BigQuery", detail: "Write valid output using replay-safe keys and reconcile recovered records after a replay." },
    ],
  },
  "pubsub-q22-kafka": {
    caption: "Three partitions provide three active partition assignments in a conventional Kafka consumer group",
    steps: [
      { title: "Producer → Kafka topic", detail: "Records are appended to partitions 0, 1 and 2. Each partition has its own sequence of offsets." },
      { title: "Partitions 0, 1 and 2 → Consumers A, B and C", detail: "Each consumer owns one partition and tracks its offsets." },
      { title: "Consumer D waits", detail: "The fourth member has no partition to own while the other three assignments are active." },
    ],
  },
  "pubsub-q22-delivery": {
    caption: "Delivery paths for pull, StreamingPull, push and export",
    steps: [
      { title: "Unary Pull · Subscriber ↔ Pub/Sub", detail: "The subscriber requests a batch, processes it and sends acknowledgements." },
      { title: "StreamingPull · Subscriber ↔ Pub/Sub", detail: "The subscriber opens a persistent gRPC stream for continuous delivery and acknowledgement or lease requests." },
      { title: "Push · Pub/Sub → HTTPS endpoint", detail: "Pub/Sub posts the message. The endpoint acknowledges it with a supported successful response." },
      { title: "Export · Pub/Sub → Managed destination", detail: "Pub/Sub writes directly to a supported BigQuery table, Cloud Storage bucket or Bigtable table." },
    ],
  },
  "pubsub-q22-batching": {
    caption: "Publisher batching can reduce five publish requests to one",
    steps: [
      { title: "Without batching", detail: "M1, M2, M3, M4 and M5 each trigger a separate publish request." },
      { title: "With batching", detail: "M1 through M5 share one publish request when they are eligible for the same batch." },
    ],
  },
  "pubsub-q22-diagnostics": {
    caption: "Trace the processing path to find where throughput falls behind",
    steps: [
      { title: "Publisher → Subscription", detail: "Compare publish throughput, latency and errors with backlog, quota usage and oldest unacknowledged age." },
      { title: "Subscriber client → Application", detail: "Inspect StreamingPull streams, flow control and leases alongside CPU, memory, callback concurrency and processing latency." },
      { title: "Destination → Acknowledgement", detail: "Compare sink latency and throttling with successful acknowledgements, expired deadlines and redelivery." },
    ],
  },
  "pubsub-q22-internals": {
    caption: "Pub/Sub data plane · The control plane assigns serving resources",
    steps: [
      { title: "Publishing forwarders", detail: "Accept publish requests from producer clients." },
      { title: "Distributed storage", detail: "Persist messages in eligible regions and confirm publication." },
      { title: "Subscribing forwarders", detail: "Retrieve messages and serve outstanding deliveries to subscriber clients." },
    ],
  },
  "pubsub-q22-lease": {
    caption: "A pull subscriber manages outstanding work through acknowledgements and leases",
    steps: [
      { title: "Deliver within flow-control limits", detail: "The client reserves capacity for the message and starts processing." },
      { title: "Extend the lease during processing", detail: "The client can extend the acknowledgement deadline within its configured bounds." },
      { title: "Acknowledge or retry", detail: "Acknowledge durable success. A negative acknowledgement or expired lease makes the delivery eligible for retry." },
    ],
  },
  "pubsub-q22-backlog": {
    caption: "Subscription backlog grows when arrivals exceed successful processing",
    steps: [
      { title: "Incoming workload", detail: "100,000 messages/s arrive at one subscription." },
      { title: "Subscription backlog", detail: "Outstanding work grows by 40,000 messages/s. Monitor depth and oldest unacknowledged age." },
      { title: "Consumer pool and sink", detail: "Only 60,000 messages/s finish. Check subscriber capacity, retries, quotas and sink latency." },
    ],
  },
};

function PubSubDistribution({ fanOut }: { fanOut: boolean }) {
  const branches = fanOut ? [
    { title: "Analytics subscription", detail: "M1 → Dataflow → BigQuery" },
    { title: "Fraud subscription", detail: "M1 → Fraud detection → Alerts" },
    { title: "Archive subscription", detail: "M1 → Cloud Storage export → Raw archive" },
  ] : [
    { title: "Worker A", detail: "M1 · M4" },
    { title: "Worker B", detail: "M2 · M5" },
    { title: "Worker C", detail: "M3 · M6" },
  ];

  return (
    <ArchitectureFigure caption={fanOut ? "One published message reaches each matching subscription" : "Workers share the outstanding messages in one subscription"}>
      <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-center">
        <p className="text-sm font-bold text-white">{fanOut ? "Transaction events topic" : "Analytics subscription"}</p>
        <p className="text-xs leading-5">{fanOut ? "Publisher sends M1" : "Outstanding messages: M1 · M2 · M3 · M4 · M5 · M6"}</p>
      </div>
      <dl className="grid gap-2 sm:grid-cols-3">
        {branches.map(({ title, detail }) => (
          <div key={title} className="min-w-0">
            <div aria-hidden="true" className="py-1 text-center text-neutral-400">↓</div>
            <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
              <dt className="text-sm font-bold text-white">{title}</dt>
              <dd className="text-xs leading-5">{detail}</dd>
            </div>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">
        {fanOut ? "Each subscription tracks acknowledgements independently." : "Distribution is illustrative and can vary with worker capacity, ordering and redelivery."}
      </p>
    </ArchitectureFigure>
  );
}

const messagingComparisons = {
  "messaging-ordered-lanes": {
    caption: "Kafka orders records within a partition. Pub/Sub can order deliveries within a key.",
    lanes: [
      ["Kafka partitions", "Partition 0 · A1 → A2 → A3. Partition 1 · B1 → B2 → B3. Each partition defines its own log order."],
      ["Pub/Sub ordering keys", "Customer A · A1 → A2 → A3. Customer B · B1 → B2 → B3. Enable ordering and publish events for each key in the same region."],
    ],
  },
  "messaging-regional-recovery": {
    caption: "Global Pub/Sub access and Kafka regional clusters have different recovery boundaries",
    lanes: [
      ["Pub/Sub · Global topic → Regional storage", "Messages are stored across zones within their selected region. Plan for regional outages according to publishing and storage policy."],
      ["Managed Kafka · Regional cluster A → Regional cluster B", "Each cluster spans zones. Connect the two clusters through separately configured replication and recovery procedures."],
    ],
  },
  "messaging-sequence-guard": {
    caption: "A source sequence guard protects the destination from out-of-order CDC updates",
    lanes: [
      ["Apply in arrival order", "100 → 102 → 101. The stale event overwrites sequence 102 and leaves a balance of ₹2,000."],
      ["Apply only newer source versions", "100 → 102 → 101. Reject sequence 101 after applying 102. The balance stays ₹3,000."],
    ],
  },
};

const storageComparisons = {
  "gcp-storage-selection": {
    caption: "Choose a Google Cloud storage service by its dominant access pattern",
    groups: [
      ["Relational transactions", "Cloud SQL for conventional OLTP, AlloyDB for demanding PostgreSQL workloads, Spanner for distributed relational writes."],
      ["Operational NoSQL", "Bigtable for row-key access and range scans, Firestore for application documents and indexed queries."],
      ["In-memory and analytical access", "Memorystore for cached keys and temporary state, BigQuery for large scans and aggregations."],
      ["Object, file and block storage", "Cloud Storage for objects, Filestore for shared NFS, Hyperdisk or Persistent Disk for VM-attached volumes."],
    ],
  },
  "gcp-storage-access-tiers": {
    caption: "The same data can serve different access patterns in different stores",
    groups: [
      ["Hot cache", "Memorystore serves frequent key lookups with a bounded TTL."],
      ["Operational state", "Bigtable or a relational database serves recent or active business records."],
      ["Analytical data", "BigQuery supports historical scans, joins and reporting."],
      ["Raw and archived data", "Cloud Storage retains source events and files for replay or recovery."],
    ],
  },
};

export default function GcpArchitectureDiagram({ name }: { name: string }) {
  if (name === "q35-platform") {
    return (
      <ArchitectureFigure caption="The streaming backbone isolates fraud, analytics and archival consumers">
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
            <strong className="block text-sm text-white">Application publishers</strong>
            Stable event IDs and transactional outbox where needed
          </div>
          <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
            <strong className="block text-sm text-white">Database change capture</strong>
            Supported CDC connector or Datastream with an adapter where needed
          </div>
        </div>
        <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center text-xs leading-5">
          <strong className="block text-sm text-white">Pub/Sub or managed Kafka</strong>
          Independent consumer paths, retention and flow control
        </div>
        <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
        <ul className="grid gap-2 sm:grid-cols-3">
          <li className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
            <strong className="block text-sm text-white">Fraud → Bigtable and Spanner</strong>
            Dataflow evaluates decisions and updates operational state.
          </li>
          <li className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
            <strong className="block text-sm text-white">Analytics → BigQuery</strong>
            An independent Dataflow job publishes events or pre-aggregates.
          </li>
          <li className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
            <strong className="block text-sm text-white">Archive → Cloud Storage</strong>
            Preserve immutable events for replay and reconciliation.
          </li>
        </ul>
        <p className="text-center text-xs leading-5">Shared controls govern schemas, tenant permissions, monitoring and regional recovery.</p>
      </ArchitectureFigure>
    );
  }
  if (name === "q33-break-even") return <ServerlessBreakEvenEstimator />;
  if (name === "q32-estimator") return <RecoveryCapacityEstimator />;
  if (name === "q30-governance") {
    const stages = [
      ["Source systems", "Operational databases, applications and external feeds"],
      ["Ingestion and processing", "Datastream, Pub/Sub and Storage Transfer Service ingest data. Dataflow and Dataproc transform it. Cloud Composer orchestrates jobs."],
      ["Data products", "Bronze raw data → Silver validated data → Gold business datasets"],
      ["Consumption", "Looker and BI, APIs, and machine learning"],
    ];
    return (
      <ArchitectureFigure caption="Central governance applies across the distributed data lifecycle">
        <ol className="space-y-2">
          {stages.map(([title, detail], index) => (
            <li key={title}>
              {index > 0 && <p className="mb-2 text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>}
              <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
                <p className="text-sm font-bold text-white">{title}</p>
                <p className="text-xs leading-5">{detail}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="space-y-2 rounded-lg border border-amber-400/35 bg-amber-400/5 p-3">
          <p className="text-center text-sm font-bold text-white">Governance controls across all stages</p>
          <ul className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
            <li>Knowledge Catalog, ownership and data lineage</li>
            <li>Sensitive Data Protection and quality validation</li>
            <li>IAM, service perimeters, key management and organization policies</li>
            <li>Audit logs and compliance evidence</li>
          </ul>
        </div>
      </ArchitectureFigure>
    );
  }
  if (name === "q29-platform") {
    return (
      <ArchitectureFigure caption="Shared processing with tenant-specific identities and data boundaries">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">Customers A, B and C</p>
          <p className="text-xs leading-5">Tenant identities, federation, IAM and organization policies</p>
        </div>
        <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
        <div className="space-y-2 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">Service perimeter for supported services</p>
          <p className="rounded-md border border-neutral-700 bg-neutral-900 p-2 text-xs leading-5">Authenticated ingestion with Pub/Sub, Datastream or Cloud Storage</p>
          <p className="text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
          <p className="rounded-md border border-neutral-700 bg-neutral-900 p-2 text-xs leading-5">Dataflow and Dataproc run jobs with tenant-scoped identities. Cloud Composer coordinates approved jobs.</p>
          <p className="text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
          <ul className="grid gap-2 sm:grid-cols-3">
            {["Tenant A", "Tenant B", "Tenant C"].map((tenant) => (
              <li key={tenant} className="rounded-md border border-neutral-700 bg-neutral-900 p-2 text-xs leading-5">
                <strong className="block text-white">{tenant}</strong>
                BigQuery dataset and Cloud Storage bucket
              </li>
            ))}
          </ul>
        </div>
        <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">Authorized consumption</p>
          <p className="text-xs leading-5">Authorized views, row policies, column access controls and masking</p>
        </div>
        <p className="text-center text-xs leading-5">Cloud KMS, Sensitive Data Protection, Cloud Audit Logs and Security Command Center provide centralized security and governance.</p>
      </ArchitectureFigure>
    );
  }
  if (Object.hasOwn(storageComparisons, name)) {
    const { caption, groups } = storageComparisons[name as keyof typeof storageComparisons];
    return (
      <ArchitectureFigure caption={caption}>
        <dl className="grid gap-2 sm:grid-cols-2">
          {groups.map(([title, detail]) => (
            <div key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
              <dt className="text-sm font-bold text-white">{title}</dt>
              <dd className="text-xs leading-5">{detail}</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }
  if (name === "composer-sensor-waiting") {
    const modes = [
      ["Poke mode", "Worker checks → sleeps in the same slot → checks again. The worker slot stays occupied."],
      ["Reschedule mode", "Worker checks → releases the slot → scheduler queues the next check."],
      ["Deferrable mode", "Worker starts → triggerer waits asynchronously → worker resumes when the trigger fires."],
    ];
    return (
      <ArchitectureFigure caption="Sensor modes differ in which component holds the wait">
        <dl className="grid gap-2 sm:grid-cols-3">
          {modes.map(([title, detail]) => (
            <div key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
              <dt className="text-sm font-bold text-white">{title}</dt>
              <dd className="text-xs leading-5">{detail}</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }
  if (Object.hasOwn(messagingComparisons, name)) {
    const { caption, lanes } = messagingComparisons[name as keyof typeof messagingComparisons];
    return (
      <ArchitectureFigure caption={caption}>
        <dl className="grid gap-2 sm:grid-cols-2">
          {lanes.map(([title, detail]) => (
            <div key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
              <dt className="text-sm font-bold text-white">{title}</dt>
              <dd className="text-xs leading-5">{detail}</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }
  if (name === "messaging-kafka-pubsub-bridge" || name === "messaging-platform-decision") {
    const bridge = name === "messaging-kafka-pubsub-bridge";
    const branches = bridge ? [
      ["Existing Kafka consumers", "Spark, Flink or Kafka Streams read Kafka topics directly and retain their own offsets."],
      ["Kafka-to-Pub/Sub bridge", "Track bridge offsets and preserve event identity. Pub/Sub distributes events to Dataflow, Cloud Run or BigQuery."],
    ] : [
      ["Pub/Sub", "Choose it for managed GCP-native messaging and independent subscriptions when the workload can use Pub/Sub delivery and retention semantics."],
      ["Managed Kafka", "Choose it when Kafka APIs, connectors, compaction or transactions matter and Google-operated broker infrastructure fits the workload."],
      ["Self-managed Kafka", "Choose it when the workload also needs direct control over brokers, deployment or infrastructure configuration."],
    ];
    return (
      <ArchitectureFigure caption={bridge ? "A Kafka backbone can serve existing consumers and a Pub/Sub bridge independently" : "Choose a messaging platform by the semantics and infrastructure control the workload requires"}>
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-center">
          <p className="text-sm font-bold text-white">{bridge ? "Sources → Kafka Connect → Kafka event backbone" : "What does the application need from the messaging platform?"}</p>
        </div>
        <dl className={bridge ? "grid gap-2 sm:grid-cols-2" : "grid gap-2 sm:grid-cols-3"}>
          {branches.map(([title, detail]) => (
            <div key={title} className="min-w-0">
              <div aria-hidden="true" className="py-1 text-center text-neutral-400">↓</div>
              <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
                <dt className="text-sm font-bold text-white">{title}</dt>
                <dd className="text-xs leading-5">{detail}</dd>
              </div>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }
  if (name === "datastream-cdc-architecture" || name === "datastream-backfill-and-cdc") {
    const architecture = name === "datastream-cdc-architecture";
    const lanes = architecture ? [
      ["Direct BigQuery", "Merge keyed changes into current-state tables or keep an append-only change history."],
      ["Cloud Storage → Dataflow", "Land Avro or JSON events and apply custom transformations, deduplication and destination writes."],
    ] : [
      ["Historical backfill", "Read existing rows from selected tables. Track completion for each table."],
      ["Ongoing CDC", "Read committed inserts, updates and deletes while historical rows are still being copied."],
    ];
    return (
      <ArchitectureFigure caption={architecture ? "Datastream can replicate directly to BigQuery or land events for custom processing" : "Historical backfill and ongoing CDC can run concurrently"}>
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-center">
          <p className="text-sm font-bold text-white">{architecture ? "Source database → Datastream stream" : "Source database → Two concurrent read paths"}</p>
          <p className="text-xs leading-5">{architecture ? "Connection profiles, object selection, historical reads and native database logs" : "Historical table rows and committed transaction changes"}</p>
        </div>
        <dl className="grid gap-2 sm:grid-cols-2">
          {lanes.map(([title, detail]) => (
            <div key={title} className="min-w-0">
              <div aria-hidden="true" className="py-1 text-center text-neutral-400">↓</div>
              <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
                <dt className="text-sm font-bold text-white">{title}</dt>
                <dd className="text-xs leading-5">{detail}</dd>
              </div>
            </div>
          ))}
        </dl>
        {!architecture && <p className="text-xs leading-5">Resolve overlapping events using read method and source-specific ordering metadata so an older backfill row cannot replace a newer change.</p>}
      </ArchitectureFigure>
    );
  }
  if (name === "pubsub-ordering-keys") {
    return (
      <ArchitectureFigure caption="Events stay ordered within each key while different keys can progress in parallel">
        <dl className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <dt className="text-sm font-bold text-white">Customer C101</dt>
            <dd className="text-xs leading-5">Account created → Money deposited → Money withdrawn</dd>
          </div>
          <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <dt className="text-sm font-bold text-white">Customer C102</dt>
            <dd className="text-xs leading-5">Account created → Money deposited</dd>
          </div>
        </dl>
      </ArchitectureFigure>
    );
  }
  if (name === "pubsub-q22-fanout" || name === "pubsub-q22-workers") {
    return <PubSubDistribution fanOut={name === "pubsub-q22-fanout"} />;
  }
  if (name === "pubsub-q22-delivery" || name === "pubsub-q22-batching") {
    const { caption, steps } = pubSubFlows[name];
    return (
      <ArchitectureFigure caption={caption}>
        <dl className="grid gap-2 sm:grid-cols-2">
          {steps.map(({ title, detail }) => (
            <div key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
              <dt className="text-sm font-bold text-white">{title}</dt>
              <dd className="text-xs leading-5">{detail}</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }
  if (Object.hasOwn(pubSubFlows, name)) {
    return <ArchitectureFlow {...pubSubFlows[name]} />;
  }
  if (name === "dataflow-pane-accumulation" || name === "dataflow-late-reconciliation") {
    const panes = name === "dataflow-pane-accumulation";
    const branches = panes ? [
      ["Accumulating panes", "₹1,000 → ₹3,000 → ₹5,000 → ₹5,500. The latest pane contains the cumulative total."],
      ["Discarding panes", "₹1,000 → ₹2,000 → ₹2,000 → ₹500. Summing the four increments yields ₹5,500."],
    ] : [
      ["Streaming path", "Pub/Sub → Dataflow windowed aggregation → low-latency BigQuery results."],
      ["Reconciliation path", "Pub/Sub → raw event archive → recompute affected windows → publish versioned BigQuery corrections."],
    ];
    return (
      <ArchitectureFigure caption={panes ? "The same four firings emit different values by accumulation mode" : "Archive raw events before windowed processing can drop them"}>
        <dl className="grid gap-2 sm:grid-cols-2">
          {branches.map(([title, detail]) => (
            <div key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
              <dt className="text-sm font-bold text-white">{title}</dt>
              <dd className="text-xs leading-5">{detail}</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }
  if (name === "dataflow-spark-execution") {
    return (
      <ArchitectureFigure caption="Spark and Dataflow coordinate distributed work through different execution hierarchies">
        <dl className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <dt className="text-sm font-bold text-white">Spark</dt>
            <dd className="text-xs leading-5">The cluster manager allocates executors. The Spark driver plans stages and schedules partition tasks on those executors.</dd>
          </div>
          <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <dt className="text-sm font-bold text-white">Dataflow</dt>
            <dd className="text-xs leading-5">The managed backend plans stages and schedules bundles in SDK harnesses on worker VMs. Managed services handle shuffle or streaming state as configured.</dd>
          </div>
        </dl>
      </ArchitectureFigure>
    );
  }
  if (name === "dataproc-worker-estimator") return <DataprocWorkerEstimator />;
  if (name === "dataproc-storage-paths" || name === "dataproc-bigquery-migration") {
    const storage = name === "dataproc-storage-paths";
    const paths = storage ? [
      { title: "Cloud Storage", steps: ["Spark opens gs:// paths through Hadoop FileSystem", "The connector translates calls into Cloud Storage API requests", "Executors read remote object ranges"] },
      { title: "HDFS", steps: ["Spark opens hdfs:// paths through Hadoop FileSystem", "The HDFS client requests block locations from the NameNode", "Executors read blocks from DataNodes, locally when possible"] },
    ] : [
      { title: "External Spark ETL", steps: ["Read BigQuery source tables through a connector", "Execute transformations on Spark", "Write processed results back to BigQuery"] },
      { title: "BigQuery SQL ELT", steps: ["Read source tables within BigQuery", "Execute SQL transformations, optionally orchestrated by Dataform", "Publish BigQuery target tables"] },
    ];
    return (
      <ArchitectureFigure caption={storage ? "Spark uses the same filesystem interface with two different read paths" : "Move SQL-compatible transformations into the warehouse"}>
        <div className="grid gap-2 sm:grid-cols-2">
          {paths.map(({ title, steps }) => (
            <div key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs leading-5">
              <strong className="block text-sm text-white">{title}</strong>
              <ol className="mt-2 list-decimal space-y-1 pl-4">
                {steps.map((step) => <li key={step}>{step}</li>)}
              </ol>
            </div>
          ))}
        </div>
      </ArchitectureFigure>
    );
  }
  if (name === "dataproc-cluster") {
    return (
      <ArchitectureFigure caption="Standard YARN-based Dataproc cluster on Compute Engine">
        <p className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-sm font-bold text-white">
          Console, gcloud, API or Composer → Dataproc control plane
        </p>
        <ul className="grid gap-2 sm:grid-cols-3">
          {[
            ["Master VM", "Runs the YARN ResourceManager and HDFS NameNode. The Spark driver can run here in client mode."],
            ["Primary workers", "Run YARN NodeManagers and Spark executors. HDFS DataNodes store on-cluster blocks."],
            ["Secondary workers", "Run additional executor containers without providing HDFS storage."],
          ].map(([title, detail]) => (
            <li key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs leading-5">
              <strong className="block text-white">{title}</strong>
              {detail}
            </li>
          ))}
        </ul>
        <p className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-sm font-bold text-white">
          Spark connectors read and write Cloud Storage and BigQuery
        </p>
        <p className="text-xs leading-5">In YARN cluster mode, the Spark driver runs in the application master container.</p>
      </ArchitectureFigure>
    );
  }
  if (name === "dataproc-deployments" || name === "dataproc-service-selection") {
    const deployment = name === "dataproc-deployments";
    const options = deployment ? [
      ["Persistent cluster", "Provision → run recurring jobs → keep the cluster available."],
      ["Ephemeral cluster", "Provision for a workflow → execute jobs → delete the cluster."],
      ["Serverless Spark", "Submit a batch → Google provisions and scales the runtime → resources are released."],
    ] : [
      ["Dataproc", "Native Spark code, custom libraries or open lakehouse table processing."],
      ["Dataflow", "Managed Beam pipelines with event-time windows, state and triggers."],
      ["BigQuery", "Warehouse SQL transformations, aggregations and reporting."],
    ];
    return (
      <ArchitectureFigure caption={deployment ? "Compare Spark deployment lifecycles" : "Choose a service by the workload’s primary processing model"}>
        <ul className="grid gap-2 sm:grid-cols-3">
          {options.map(([title, detail]) => (
            <li key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs leading-5">
              <strong className="block text-white">{title}</strong>
              {detail}
            </li>
          ))}
        </ul>
      </ArchitectureFigure>
    );
  }
  if (name === "bq-pricing-estimator") return <BigQueryPricingEstimator />;
  if (name === "bq-acceleration-paths") {
    return (
      <ArchitectureFigure caption="Three ways BigQuery reduces dashboard query work">
        <ul className="grid gap-2 sm:grid-cols-3">
          {[
            ["Query-result caching", "Identical eligible query → cached result → return without normal execution."],
            ["Materialized views", "SQL → precomputed data plus any required base-table changes → reduced computation."],
            ["BI Engine", "Interactive SQL → eligible data in memory → vectorized execution, with fallback where required."],
          ].map(([title, detail]) => (
            <li key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs leading-5">
              <strong className="block text-white">{title}</strong>
              {detail}
            </li>
          ))}
        </ul>
      </ArchitectureFigure>
    );
  }
  if (name === "bq-reservation-routing") {
    return (
      <ArchitectureFigure caption="Separate execution projects use dedicated reservations to query shared datasets">
        <p className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-sm font-bold text-white">
          Administration project manages regional reservations and commitments
        </p>
        <p className="text-center text-xs text-neutral-400">Project assignments for QUERY jobs</p>
        <ul className="grid gap-2 sm:grid-cols-3">
          {[
            { project: "ETL", baseline: 500, maximum: 1500 },
            { project: "BI", baseline: 300, maximum: 1000 },
            { project: "Ad hoc analytics", baseline: 0, maximum: 500 },
          ].map(({ project, baseline, maximum }) => (
            <li key={project} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-center text-xs leading-5">
              <strong className="block text-sm text-white">{project} project</strong>
              <span aria-hidden="true">↓</span>
              <strong className="block text-white">{project} reservation</strong>
              <p>{baseline} baseline · {maximum.toLocaleString("en-US")} maximum slots</p>
            </li>
          ))}
        </ul>
        <p className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-sm font-bold text-white">
          Shared BigQuery datasets · Raw, curated and analytical data
        </p>
      </ArchitectureFigure>
    );
  }
  if (name === "bq-reservation-isolation") {
    return (
      <ArchitectureFigure caption="Illustrative allocation of 1,000 slots before and after workload isolation">
        <dl className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <dt className="text-sm font-bold text-white">Shared pool during a backfill</dt>
            <dd className="text-xs leading-5">Backfill 800 · ETL 150 · BI 50</dd>
          </div>
          <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <dt className="text-sm font-bold text-white">Dedicated baselines</dt>
            <dd className="text-xs leading-5">Backfill 200 · ETL 500 · BI 300</dd>
          </div>
        </dl>
      </ArchitectureFigure>
    );
  }
  if (name === "bq-star-schema") {
    return (
      <ArchitectureFigure caption="A transaction fact table references conformed dimensions">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">fact_transactions</p>
          <p className="text-xs leading-5">One row per modeled transaction event, with quantity, amount and dimension keys.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {[["dim_customer", "customer_key"], ["dim_product", "product_key"], ["dim_date", "transaction_date"]].map(([table, key]) => (
            <div key={table} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs leading-5">
              <p className="font-bold text-white">{table}</p>
              <p>Join on {key}</p>
            </div>
          ))}
        </div>
      </ArchitectureFigure>
    );
  }
  if (name === "bq-two-level-pruning") {
    const dates = ["2026-11-25", "2026-11-26", "2026-11-27"];
    const blocks = ["1–1,000", "1,001–2,000", "2,001–3,000", "3,001–4,000"];
    return (
      <ArchitectureFigure caption="Partition pruning followed by cluster block pruning">
        <p className="text-xs leading-5">The query filters transaction_date to November 27 and customer_id to 1500.</p>
        <ul className="space-y-2">
          {dates.map((date, dateIndex) => {
            const selected = dateIndex === 2;
            return (
              <li key={date} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
                <p className="mb-2 text-sm font-bold text-white">{date} · {selected ? "Selected partition" : "Pruned partition"}</p>
                <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {blocks.map((range, blockIndex) => {
                    const read = selected && blockIndex === 1;
                    return <li key={range} className={`rounded border p-1.5 text-center text-xs ${read ? "border-emerald-400/50 bg-emerald-400/15 text-white" : "border-neutral-700 bg-neutral-900"}`}>
                      <span className="block">{range}</span>
                      <span className="block font-bold">{read ? "Read" : "Skip"}</span>
                    </li>;
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
        <p className="text-xs leading-5">Customer ID ranges are illustrative. BigQuery manages actual storage block boundaries.</p>
      </ArchitectureFigure>
    );
  }
  if (name === "bq-capacity-calculator") return <BigQueryIngestionCapacityCalculator />;
  if (name === "lake-cost-calculator") return <GcpStorageCostCalculator />;
  if (name === "compute-selection") {
    const workloads = [
      ["Distributed Apache Spark workloads", "Dataproc or Serverless Spark"],
      ["Apache Beam or managed event-time streaming", "Dataflow"],
      ["Analytical SQL transformations", "BigQuery"],
      ["Lightweight APIs or finite container jobs", "Cloud Run"],
      ["Custom container orchestration", "GKE"],
      ["Full OS or VM configuration control", "Compute Engine"],
    ];
    return (
      <ArchitectureFigure caption="Choose compute by the workload's primary requirement">
        <dl className="grid gap-2 sm:grid-cols-2">
          {workloads.map(([workload, service]) => (
            <div key={workload} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
              <dt className="text-xs leading-5">{workload}</dt>
              <dd className="text-sm font-bold text-white"><span aria-hidden="true">→ </span>{service}</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }
  if (name === "global-vpc") {
    return (
      <ArchitectureFigure caption="One global VPC with three regional subnets">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">Production VPC · global</p>
          <p className="text-xs leading-5">Shared network configuration with routing and firewall controls.</p>
        </div>
        <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
        <dl className="grid gap-2 sm:grid-cols-3">
          {[["us-central1", "10.10.0.0/16"], ["europe-west1", "10.20.0.0/16"], ["asia-south1", "10.30.0.0/16"]].map(([region, cidr]) => (
            <div key={region} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
              <dt className="text-sm font-bold text-white">{region}</dt>
              <dd className="text-xs leading-5">{cidr} · shared by workloads across zones in this region</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }
  if (Object.hasOwn(gcpFlows, name)) return <ArchitectureFlow {...gcpFlows[name as keyof typeof gcpFlows]} />;
  if (name === "hierarchy" || name === "enterprise-hierarchy") return <GcpHierarchyDiagram enterprise={name === "enterprise-hierarchy"} />;
  if (name === "iam-binding") {
    return <ArchitectureFlow caption="An IAM binding connects a principal and role at a resource" steps={[
      { title: "Principal · Dataflow worker service account", detail: "Identify the workload that needs to read source objects." },
      { title: "Role · Storage Object Viewer", detail: "Grant the permissions needed to read and list objects." },
      { title: "Resource · source Cloud Storage bucket", detail: "Place the binding on the bucket so the grant is scoped to its objects." },
    ]} />;
  }
  if (name === "iam-evaluation") {
    return <ArchitectureFlow caption="From short-lived credentials to an access decision" steps={[
      { title: "The workload obtains credentials", detail: "A workload with an attached service account can obtain short-lived credentials through Application Default Credentials." },
      { title: "The API authenticates the caller", detail: "Google Cloud identifies the principal, target resource and permissions required by the operation." },
      { title: "Applicable policies determine access", detail: "Evaluate direct and inherited grants, conditions and applicable deny rules. Other controls, including organization policies and service perimeters, may restrict the operation." },
    ]} />;
  }
  if (name === "iam-pipeline") {
    return <ArchitectureFlow caption="Separate orchestration and runtime identities in a Dataflow pipeline" steps={[
      { title: "Cloud Composer orchestrates the job", detail: "Use a dedicated identity with scoped submission permissions and permission to attach the intended worker service account." },
      { title: "Dataflow consumes from Pub/Sub", detail: "Give the worker identity access to the subscription. The worker authenticates using short-lived credentials." },
      { title: "The worker writes raw and transformed data", detail: "Scope Cloud Storage permissions to the required bucket and BigQuery permissions to the target dataset. Audit access and apply service perimeters where appropriate." },
    ]} />;
  }
  if (name === "policy-inheritance") {
    return <ArchitectureFlow caption="How policies flow through the resource hierarchy" steps={[
      { title: "Organization", detail: "Set enterprise policy and applicable IAM bindings or deny rules." },
      { title: "Folder or subfolder", detail: "Group workloads and apply controls to descendant projects." },
      { title: "Project", detail: "Apply workload-level permissions and evaluate inherited policies." },
      { title: "Resource", detail: "Grant granular access where supported. Applicable IAM denies still take precedence." },
    ]} />;
  }
  if (name === "cross-project-access") {
    return (
      <ArchitectureFigure caption="A Dataflow worker reads and writes across projects">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">Project A · Dataflow</p>
          <p className="text-xs leading-5">Run the pipeline with a dedicated worker service account.</p>
        </div>
        <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <dt className="text-sm font-bold text-white">Project B · Cloud Storage</dt>
            <dd className="text-xs leading-5">Grant Storage Object Viewer on the source bucket so the worker can read input objects.</dd>
          </div>
          <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <dt className="text-sm font-bold text-white">Project C · BigQuery</dt>
            <dd className="text-xs leading-5">Grant BigQuery Data Editor on the target dataset. Add job permissions in the execution project if the write method requires them.</dd>
          </div>
        </dl>
      </ArchitectureFigure>
    );
  }
  if (name === "tenant-hierarchy") {
    return <ArchitectureFlow caption="Organize customer production projects by residency boundary" steps={[
      { title: "Organization", detail: "Separate Shared Services, Production and Non-Production into folders. Centralize CI/CD, governance and platform management where permitted." },
      { title: "Production · EU, US and India folders", detail: "Apply approved location policies and place regional networking and security projects within their respective boundaries." },
      { title: "Customer-specific folders and projects", detail: "For example, Customer 001 in the EU can have separate data and compute projects. Assign scoped identities, billing ownership and recovery settings per customer." },
    ]} />;
  }
  return null;
}
