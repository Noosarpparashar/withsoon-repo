const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";

export const KAFKA_SCHEMA_REMOVAL_DIAGRAM_NAMES = ["schema-removal-reader-results", "schema-removal-history-check"];

export default function KafkaSchemaRemovalDiagram({ name }: { name: string }) {
  if (name === "schema-removal-reader-results") return (
    <figure aria-label="A Customer V2 writer sends id 101 and name Rahul without email. The old V1 reader has an email default and resolves the result as id 101, name Rahul, email null. The V2 reader returns id and name and does not request email. These are logical reader results, not rewritten stored messages." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">One reduced writer schema, two reader results</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Avro example · customer-events · remaining fields unchanged</p>
      <div data-removal-writer="new" className="rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-center"><p className="text-sm font-semibold text-sky-200">Producer V2 · no email field</p><p className="mt-3 font-mono text-xs leading-5 text-white">id: 101 · name: Rahul</p></div>
      <p aria-hidden="true" className="py-3 text-center text-neutral-400">↓ Resolve the same writer data with each reader ↓</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { version: "old", title: "V1 reader", note: "Has email default: null", fields: [{name:"id",value:"101"},{name:"name",value:"Rahul"},{name:"email",value:"null"}] },
          { version: "new", title: "V2 reader", note: "Does not request email", fields: [{name:"id",value:"101"},{name:"name",value:"Rahul"}] },
        ].map(reader => <div key={reader.version} data-removal-reader={reader.version} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><p className="text-sm font-semibold text-emerald-200">{reader.title}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{reader.note}</p><dl className="mt-3 space-y-2">{reader.fields.map(field => <div key={field.name} className="rounded border border-emerald-800 p-2"><dt className="text-xs leading-5 text-neutral-400">{field.name}</dt><dd data-removal-result-field={field.name} className="font-mono text-xs leading-5 text-white">{field.value}</dd></div>)}</dl></div>)}
      </div>
      <figcaption className={caption}>V1 needs its default to read V2; V2 needs no email default because it omits the field. Application logic must also accept the resulting shape and values. See <a href="https://avro.apache.org/docs/1.12.0/specification/#schema-resolution" target="_blank" rel="noreferrer" className={linkClass}>Avro reader/writer resolution</a>.</figcaption>
    </figure>
  );

  if (name === "schema-removal-history-check") return (
    <figure aria-label="Separate Avro history example. V1 email is a string without a default. V2 keeps email as string and adds default unknown. Proposed V3 removes email. V2 can read V3 with its default, but V1 cannot; full transitive compatibility rejects V3 against the registered history." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">A new default does not retrofit older readers</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Separate history example · same string field until proposed removal</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { version: 1, title: "V1 registered", type: "email: string", detail: "No default" },
          { version: 2, title: "V2 registered", type: "email: string", detail: "default: unknown" },
          { version: 3, title: "V3 proposed", type: "email removed", detail: "id and name remain" },
        ].map(schema => <div key={schema.version} data-removal-history-version={schema.version} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{schema.title}</p><p className="mt-3 font-mono text-xs leading-5 text-white">{schema.type}</p><p className="mt-2 text-xs leading-5 text-neutral-400">{schema.detail}</p></div>)}
      </div>
      <div className="mt-4 space-y-3">
        <div data-removal-history-reader="2" className="rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-xs leading-5 text-emerald-200">V2 reader + V3 writer: email resolves to unknown.</div>
        <div data-removal-history-reader="1" className="rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">V1 reader + V3 writer: missing email has no default. Resolution fails.</div>
        <div data-removal-history-verdict="reject" className="rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-sm font-semibold leading-6 text-amber-200">FULL_TRANSITIVE rejects the proposed V3 removal.</div>
      </div>
      <figcaption className={caption}>Compatibility depends on the reader versions being protected. See <a href="https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html" target="_blank" rel="noreferrer" className={linkClass}>subject history and compatibility modes</a>. Other formats differ; <a href="https://protobuf.dev/programming-guides/proto3/#deleting-fields" target="_blank" rel="noreferrer" className={linkClass}>Protobuf field deletion</a> requires reserving removed numbers and names.</figcaption>
    </figure>
  );

  return null;
}
