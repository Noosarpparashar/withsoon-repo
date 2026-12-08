import KafkaSecurityChecklist from "./KafkaSecurityChecklist";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";
const securityModel = "https://kafka.apache.org/44/security/security-model/";
const authorization = "https://kafka.apache.org/41/security/authorization-and-acls/";

export const KAFKA_SECURITY_DIAGRAM_NAMES = ["security-layered-architecture", "security-identity-versus-permission", "security-tls-boundaries", "security-msk-policy-routing", "security-review-checklist"];

export default function KafkaSecurityDiagram({ name }: { name: string }) {
  if (name === "security-review-checklist") return <KafkaSecurityChecklist />;

  if (name === "security-layered-architecture") return <figure aria-label="Kafka defense in depth: a restricted network contains TLS-protected endpoints, verified service identities, resource authorization, and brokers and controllers. Stored replicas, metadata, and backups need separate encryption. Security monitoring and audit evidence cover the layers. These are independent controls, not a complete deployment configuration." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Independent controls protect different boundaries</p>
    <div className="mt-4 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="mb-3 text-xs font-semibold leading-5 text-sky-200">Restricted networks and listeners</p><ol className="grid gap-2 sm:grid-cols-2">{[
      { role: "transport", title: "TLS connections", detail: "Protect traffic and verify server endpoints." },
      { role: "identity", title: "Client and internal identities", detail: "Authenticate the intended applications and cluster roles." },
      { role: "authorization", title: "Resource permissions", detail: "Authorize specific operations on specific resources." },
      { role: "cluster", title: "Brokers and controllers", detail: "Protect data and control paths separately." },
    ].map(item => <li key={item.role} data-security-layer={item.role} className="min-w-0 rounded-lg border border-neutral-600 p-3"><p className="text-sm font-semibold text-white">{item.title}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{item.detail}</p></li>)}</ol></div>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">{[
      { role: "storage", title: "Separate storage protection", detail: "Encrypt stored replicas, metadata, backups, and remote data." },
      { role: "audit", title: "Monitoring and audit evidence", detail: "Collect, protect, retain, and test the required evidence." },
    ].map(item => <div key={item.role} data-security-layer={item.role} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><p className="text-sm font-semibold text-emerald-200">{item.title}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}</div>
    <figcaption className={caption}>Architecture illustration, not proof of enabled controls. See the <a href={securityModel} target="_blank" rel="noreferrer" className={linkClass}>Kafka security model</a> and <a href="https://kafka.apache.org/41/security/authentication-using-sasl/" target="_blank" rel="noreferrer" className={linkClass}>SASL configuration</a>.</figcaption>
  </figure>;

  if (name === "security-identity-versus-permission") return <figure aria-label="Authentication and authorization are separate. Unverified identity fails authentication. Authenticated order-service requesting Write on payments-topic has no grant in this example and is denied. The same identity requesting Write on orders-topic has an applicable grant and is allowed. Assume no overriding grants or superuser privileges." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">A valid identity still needs the right permission</p>
    <div className="grid gap-3 sm:grid-cols-3">{[
      { role: "unverified", title: "Identity not verified", identity: "No accepted client identity", request: "Client authentication", outcome: "Authentication fails" },
      { role: "denied", title: "Identity verified", identity: "User:order-service", request: "Write → payments-topic", outcome: "Denied: no applicable grant" },
      { role: "allowed", title: "Identity verified", identity: "User:order-service", request: "Write → orders-topic", outcome: "Allowed by scoped grant" },
    ].map(item => <div key={item.role} data-security-access-outcome={item.role} className={`min-w-0 rounded-xl border p-3 ${item.role === "allowed" ? "border-emerald-800 bg-emerald-950/20" : "border-amber-800 bg-amber-950/20"}`}><p className="text-sm font-semibold text-white">{item.title}</p><p className="mt-3 break-all font-mono text-xs leading-5 text-neutral-300">{item.identity}</p><p className="mt-3 text-xs leading-5">{item.request}</p><p className="mt-3 rounded-lg border border-neutral-600 p-2 text-xs font-semibold leading-5">{item.outcome}</p></div>)}</div>
    <figcaption className={caption}>Conceptual default-deny example, not a live authorization test. Principal mapping and matching ACLs determine actual access. See <a href={authorization} target="_blank" rel="noreferrer" className={linkClass}>Kafka authorization</a> and <a href="https://spark.apache.org/docs/3.5.7/structured-streaming-kafka-integration.html" target="_blank" rel="noreferrer" className={linkClass}>Spark group identity options</a>.</figcaption>
  </figure>;

  if (name === "security-tls-boundaries") return <figure aria-label="Without transport encryption, a network observer with traffic access may read record content. TLS protects content on a correctly verified connection but endpoints still handle readable data. Cover five paths: producer to broker, broker to consumer, inter-broker, broker to controller, and controller quorum. Stored data and payload-level access need separate controls." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">TLS protects the connection, not every data copy</p>
    <div className="grid gap-3 sm:grid-cols-2">{[
      { mode: "plaintext", title: "Unencrypted connection", detail: "Traffic access can expose record contents." },
      { mode: "tls", title: "Verified TLS connection", detail: "Protect traffic in transit; endpoints can still read it." },
    ].map(item => <div key={item.mode} data-security-transport={item.mode} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{item.title}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}</div>
    <ul className="mt-4 grid gap-2 sm:grid-cols-2">{["Producer ↔ broker", "Broker ↔ consumer", "Broker ↔ broker", "Broker ↔ controller", "Controller ↔ controller"].map(path => <li key={path} data-security-tls-path={path} className="min-w-0 rounded-lg border border-neutral-700 p-3 text-xs leading-5 text-white">{path}</li>)}</ul>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Require the intended client authentication as well as TLS. Encrypt storage separately; use payload encryption when the threat model requires it.</p>
    <figcaption className={caption}>Each listener and role needs its own matching configuration. See <a href="https://kafka.apache.org/41/security/encryption-and-authentication-using-ssl/" target="_blank" rel="noreferrer" className={linkClass}>TLS and client authentication</a> and <a href="https://kafka.apache.org/41/security/listener-configuration/" target="_blank" rel="noreferrer" className={linkClass}>listener roles</a>.</figcaption>
  </figure>;

  if (name === "security-msk-policy-routing") return <figure aria-label="MSK policy choice follows authenticated identity. IAM-authenticated clients use IAM policies for authorization; Kafka ACLs do not authorize IAM identities. Applicable SCRAM and mTLS identities use Kafka ACLs. Both paths need supported endpoints, client integration, TLS, network restrictions, and storage controls." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">MSK: match the policy to the identity path</p>
    <div className="grid gap-3 sm:grid-cols-2">{[
      { mode: "iam", title: "IAM-authenticated identity", policy: "IAM policies", detail: "Kafka ACLs do not govern this identity's permissions." },
      { mode: "kafka-acl", title: "Applicable SCRAM / mTLS identity", policy: "Kafka ACLs", detail: "Map the authenticated principal and grant scoped resource access." },
    ].map(item => <div key={item.mode} data-security-msk-policy={item.mode} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold leading-6 text-sky-200">{item.title}</p><p className="mt-3 rounded-lg border border-neutral-600 p-2 text-sm font-semibold text-white">{item.policy}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}</div>
    <p className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-xs leading-5 text-emerald-200">Both paths still require the supported endpoint/client setup, TLS, network restrictions, and storage protection.</p>
    <figcaption className={caption}>Deployment options depend on the MSK offering. See <a href="https://docs.aws.amazon.com/msk/latest/developerguide/iam-access-control.html" target="_blank" rel="noreferrer" className={linkClass}>MSK IAM authorization</a>, <a href="https://docs.aws.amazon.com/msk/latest/developerguide/msk-encryption.html" target="_blank" rel="noreferrer" className={linkClass}>MSK encryption</a>, and <a href="https://docs.aws.amazon.com/msk/latest/developerguide/logging-API-using-cloudtrail.html" target="_blank" rel="noreferrer" className={linkClass}>documented CloudTrail coverage</a>.</figcaption>
  </figure>;

  return null;
}
