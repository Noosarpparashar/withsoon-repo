import KafkaTenantCapacityCalculator from "./KafkaTenantCapacityCalculator";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";
const tenancy = "https://kafka.apache.org/44/operations/multi-tenancy/";

export const KAFKA_TENANCY_DIAGRAM_NAMES = ["tenancy-shared-cluster", "tenancy-noisy-neighbor", "tenancy-onboarding-control-plane", "tenancy-capacity-calculator", "tenancy-cost-allocation", "tenancy-scale-tiers"];

export default function KafkaTenancyDiagram({ name }: { name: string }) {
  if (name === "tenancy-capacity-calculator") return <KafkaTenantCapacityCalculator />;

  if (name === "tenancy-shared-cluster") return <figure aria-label="Tenants A, B, and C have separate service identities and topic ownership on one shared Kafka cluster. Topic prefixes, ACLs, and quotas provide logical controls. Brokers one, two, and three are shared physical capacity. A platform control plane manages policies and provisioning; individual tenants do not receive unrestricted cluster administration." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Logical tenant boundaries on shared infrastructure</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-3">{[
      { tenant: "A", identity: "tenantA-producer", topic: "prod.tenantA.payments.transactions.v1" },
      { tenant: "B", identity: "tenantB-producer", topic: "prod.tenantB.analytics.clickstream.v1" },
      { tenant: "C", identity: "tenantC-producer", topic: "prod.tenantC.orders.created.v1" },
    ].map(item => <div key={item.tenant} data-tenancy-owner={item.tenant} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">Tenant {item.tenant}</p><p className="mt-3 break-all font-mono text-xs leading-5 text-white">{item.identity}</p><p className="mt-3 break-all font-mono text-xs leading-5 text-neutral-300">{item.topic}</p><p className="mt-3 text-xs leading-5">Owned resources · scoped permissions</p></div>)}</div>
    <div className="mt-4 rounded-xl border border-neutral-600 p-3"><p className="mb-3 text-xs font-semibold leading-5 text-white">Shared Kafka cluster · replicas and placement omitted</p><div className="grid grid-cols-3 gap-2">{[1, 2, 3].map(broker => <div key={broker} data-tenancy-shared-broker={broker} className="min-w-0 rounded-lg border border-neutral-700 p-2 text-center text-xs leading-5">Broker {broker}</div>)}</div></div>
    <div className="mt-3 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-xs leading-5 text-emerald-200">Platform control plane: policy, capacity, provisioning, governance, and audit</div>
    <figcaption className={caption}>Prefixes do not reserve brokers, memory, disks, or failure domains. See <a href={tenancy} target="_blank" rel="noreferrer" className={linkClass}>Kafka multi-tenancy guidance</a> and <a href="https://kafka.apache.org/44/security/authorization-and-acls/" target="_blank" rel="noreferrer" className={linkClass}>resource-pattern ACLs</a>.</figcaption>
  </figure>;

  if (name === "tenancy-noisy-neighbor") return <figure aria-label="Independent one-broker decimal MB-per-second quota illustration with enough underlying capacity: Tenant A demands 20 and is capped at 20; Tenant B demands 100 and is capped at 30, leaving 70 of delayed demand; Tenant C demands 15 and is capped at 15. Quotas do not reserve throughput or guarantee isolation of all resources." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Illustrative demand versus per-broker admission</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Common scale: 0–100 decimal MB/s · assumes available broker capacity</p>
    <div className="space-y-4">{[{ tenant: "A", demand: 20, cap: 20 }, { tenant: "B", demand: 100, cap: 30 }, { tenant: "C", demand: 15, cap: 15 }].map(item => <div key={item.tenant} data-tenancy-quota-owner={item.tenant} data-tenancy-demand={item.demand} data-tenancy-cap={item.cap} className="rounded-xl border border-neutral-700 p-3"><p className="text-sm font-semibold text-white">Tenant {item.tenant}: {Math.min(item.demand, item.cap)} admitted / {item.demand} demanded MB/s</p><div aria-hidden="true" className="mt-3 flex h-4 overflow-hidden rounded-full bg-neutral-800"><div className="h-full bg-sky-400" style={{ width: `${Math.min(item.demand, item.cap)}%` }} /><div className="h-full bg-amber-400" style={{ width: `${Math.max(0, item.demand - item.cap)}%` }} /></div><p className="mt-2 text-xs leading-5 text-neutral-300">Configured cap: {item.cap} MB/s · delayed demand: {Math.max(0, item.demand - item.cap)} MB/s</p></div>)}</div>
    <p className="mt-3 text-xs leading-5 text-neutral-300"><span className="text-sky-300">Blue: admitted in this model.</span> <span className="text-amber-300">Amber: delayed demand.</span></p>
    <figcaption className={caption}>These illustrative caps differ from the 10/20 MiB/s principal example. No messages are deliberately discarded by this diagram. Client timeouts and administrative quota errors need separate handling. See <a href="https://kafka.apache.org/44/design/design/#quotas" target="_blank" rel="noreferrer" className={linkClass}>quota scope and throttling</a>.</figcaption>
  </figure>;

  if (name === "tenancy-onboarding-control-plane") return <figure aria-label="Tenant onboarding is a governed workflow: authenticate request, validate and reserve budgets, provision owned topics, configure identities permissions and quotas, configure schema policy and observability, then verify isolation before reporting readiness. Steps must be recoverable and reconciled; readiness is not declared after only topic creation." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Self-service access through a governed workflow</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Tenant ID · SLA · traffic · retention · trust requirements</p>
    <ol className="grid gap-3 sm:grid-cols-2">{[
      { title: "Authenticate the request", detail: "Verify caller identity and authority over the tenant." },
      { title: "Validate and reserve budgets", detail: "Check naming, policy, SLA, and available capacity." },
      { title: "Provision owned topics", detail: "Apply reviewed partition, replication, and retention policy." },
      { title: "Apply identity and resource controls", detail: "Provision scoped credentials, ACLs, and quotas." },
      { title: "Configure the ecosystem", detail: "Set schema policy, metering, dashboards, and alerts." },
      { title: "Verify before ready", detail: "Test expected access and denials; return approved endpoints and secret references." },
    ].map((item, index) => <li key={item.title} data-tenancy-onboarding-stage={index + 1} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{index + 1}. {item.title}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{item.detail}</p></li>)}</ol>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Keep a recoverable operation record. Reconcile partial failures and concurrent reservations; a created topic alone does not mean the tenant is ready.</p>
    <figcaption className={caption}>Platform workflow illustration, not a running provisioning service. See <a href={tenancy} target="_blank" rel="noreferrer" className={linkClass}>multi-tenant operational controls</a> and <a href="https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html" target="_blank" rel="noreferrer" className={linkClass}>separate schema compatibility policy</a>.</figcaption>
  </figure>;

  if (name === "tenancy-cost-allocation") return <figure aria-label="Illustrative cost shares: Tenant A 20 percent, Tenant B 50 percent, and Tenant C 30 percent, totaling 100. These are example policy shares, not calculated cloud bills. Real costs need defined storage, compute, network, and overhead allocation." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Example allocation policy, not an actual bill</p>
    <div className="space-y-3">{[{ tenant: "A", share: 20 }, { tenant: "B", share: 50 }, { tenant: "C", share: 30 }].map(item => <div key={item.tenant} data-tenancy-cost-owner={item.tenant} data-tenancy-cost-share={item.share} className="rounded-xl border border-neutral-700 p-3"><p className="text-sm font-semibold text-white">Tenant {item.tenant}: {item.share}%</p><div aria-hidden="true" className="mt-3 h-3 overflow-hidden rounded-full bg-neutral-800"><div className="h-full bg-sky-400" style={{ width: `${item.share}%` }} /></div></div>)}</div>
    <p className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-xs leading-5 text-emerald-200">Attribute storage, compute, network, and platform overhead using a documented policy.</p>
    <figcaption className={caption}>The shares align with both usage columns in this small example. Different rates, replication, fan-out, and reserved capacity change the model. See <a href={tenancy} target="_blank" rel="noreferrer" className={linkClass}>Kafka monitoring and metering</a>.</figcaption>
  </figure>;

  if (name === "tenancy-scale-tiers") return <figure aria-label="Three tenancy options as customer counts grow: small customers behind a trusted application may share topics without direct untrusted broker access; medium tenants may own topics in shared clusters; workloads requiring stronger isolation may use dedicated clusters with deliberate infrastructure boundaries. Size alone does not determine the required trust model." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Choose isolation from trust and workload requirements</p>
    <div className="grid gap-3 sm:grid-cols-3">{[
      { tier: "small", title: "Trusted application gateway", boundary: "Shared topics", detail: "Application enforces tenant access on every path. No direct untrusted shared-topic broker reads." },
      { tier: "medium", title: "Owned tenant resources", boundary: "Dedicated topics, shared brokers", detail: "Tenant identities, scoped ACLs, quotas, and aggregate platform budgets." },
      { tier: "dedicated", title: "Stronger isolation", boundary: "Dedicated clusters", detail: "Plan separate resource, identity, infrastructure, and recovery boundaries as required." },
    ].map(item => <div key={item.tier} data-tenancy-scale-tier={item.tier} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold leading-6 text-sky-200">{item.title}</p><p className="mt-3 rounded-lg border border-neutral-600 p-2 text-xs font-semibold leading-5 text-white">{item.boundary}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}</div>
    <figcaption className={caption}>Kafka ACLs do not filter individual tenant_id records. Dedicated clusters still need actual infrastructure and operational isolation where required. See <a href={tenancy} target="_blank" rel="noreferrer" className={linkClass}>tenancy trade-offs</a> and <a href="https://kafka.apache.org/44/security/authorization-and-acls/" target="_blank" rel="noreferrer" className={linkClass}>ACL resource boundaries</a>.</figcaption>
  </figure>;

  return null;
}
