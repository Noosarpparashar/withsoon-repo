const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";

export const KAFKA_COMPATIBILITY_MODE_DIAGRAM_NAMES = ["schema-transitive-history-scope", "schema-incompatible-registration-path"];

export default function KafkaCompatibilityModeDiagram({ name }: { name: string }) {
  if (name === "schema-transitive-history-scope") return (
    <figure aria-label="A V6 candidate is checked against an existing V1 to V5 subject history. In BACKWARD mode, the V6 reader is checked only against the V5 writer schema. In BACKWARD_TRANSITIVE, the V6 reader is checked against V1, V2, V3, V4, and V5 writer schemas. Other versions still exist when they are not selected by the non-transitive check." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Same candidate V6, different checked history</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Backward direction: candidate reader must read the selected writer schemas</p>
      <div className="space-y-4">
        {[
          { mode: "BACKWARD", detail: "V6 reader checked against V5 writer", versions: [5] },
          { mode: "BACKWARD_TRANSITIVE", detail: "V6 reader checked against every prior writer shown", versions: [1, 2, 3, 4, 5] },
        ].map(item => <div key={item.mode} data-schema-history-mode={item.mode} className="rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="break-all font-mono text-sm font-semibold text-sky-200">{item.mode}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{item.detail}</p><div className="mt-3 grid grid-cols-5 gap-1.5">{[1, 2, 3, 4, 5].map(version => <div key={version} data-schema-history-version={version} data-schema-history-checked={item.versions.includes(version)} className={`min-w-0 rounded border p-2 text-center ${item.versions.includes(version) ? "border-emerald-700 bg-emerald-950/25 text-emerald-200" : "border-neutral-700 text-neutral-500"}`}><p className="font-mono text-xs font-semibold">V{version}</p><p className="mt-1 text-[10px] leading-4">{item.versions.includes(version) ? "Check" : "Stored"}</p></div>)}</div></div>)}
      </div>
      <figcaption className={caption}>One continuous subject history is assumed, without extra grouping filters. Passing the latest version alone does not prove historical compatibility. See <a href="https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html" target="_blank" rel="noreferrer" className={linkClass}>transitive compatibility</a> and <a href="https://docs.confluent.io/platform/current/schema-registry/develop/api.html" target="_blank" rel="noreferrer" className={linkClass}>version-specific versus policy-scoped API tests</a>.</figcaption>
    </figure>
  );

  if (name === "schema-incompatible-registration-path") return (
    <figure aria-label="Governed auto-registration path: a candidate changes customer_id from int to string under BACKWARD. Avro cannot resolve the previous int writer into the proposed string reader. Registry registration is rejected and the dependent serializer fails; that record is not published through this path. Raw Kafka producers can bypass the registry unless the serialization path is separately governed." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Reject an incompatible registration before this send</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Example assumes an auto-registering serializer using the governed subject</p>
      <ol className="grid gap-3 sm:grid-cols-3">
        {[
          { stage: "candidate", title: "1. Candidate schema", detail: "customer_id changes from int to string", outcome: "New reader cannot resolve the old writer" },
          { stage: "registry", title: "2. Registry check", detail: "BACKWARD compatibility rejects the candidate", outcome: "Registration does not succeed" },
          { stage: "serializer", title: "3. Serialization fails", detail: "The send depends on registering that candidate", outcome: "No record published through this path" },
        ].map(item => <li key={item.stage} data-schema-rejection-stage={item.stage} className="min-w-0 rounded-xl border border-amber-800 bg-amber-950/20 p-3"><p className="text-sm font-semibold text-amber-200">{item.title}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p><p className="mt-3 rounded border border-amber-800 p-2 text-xs leading-5 text-white">{item.outcome}</p></li>)}
      </ol>
      <p className="mt-3 text-xs leading-5 text-neutral-400">This is not a Kafka-wide byte-validation barrier. Producers that bypass Schema Registry require separate governance.</p>
      <figcaption className={caption}>The incompatible type example follows <a href="https://avro.apache.org/docs/1.12.0/specification/#schema-resolution" target="_blank" rel="noreferrer" className={linkClass}>Avro resolution rules</a>. See also <a href="https://docs.confluent.io/platform/current/schema-registry/fundamentals/serdes-develop/index.html" target="_blank" rel="noreferrer" className={linkClass}>serializer registration behavior</a>.</figcaption>
    </figure>
  );

  return null;
}
