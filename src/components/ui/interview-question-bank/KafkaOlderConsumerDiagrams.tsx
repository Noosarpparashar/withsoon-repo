const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";

export const KAFKA_OLDER_CONSUMER_DIAGRAM_NAMES = ["older-consumer-added-field", "older-consumer-expand-contract"];

export default function KafkaOlderConsumerDiagram({ name }: { name: string }) {
  if (name === "older-consumer-added-field") return (
    <figure aria-label="A V2 Customer writer supplies id 101, name Rahul, and email rahul at example dot com. A V1 Avro reader requests only id and name and ignores email. A V2 reader requests all three fields and reads them. This is explicit reader resolution, not a guarantee about arbitrary object mappers." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">A new writer can serve old and new Avro readers</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Matching Customer identity and unchanged existing field types</p>
      <div data-older-consumer-writer="2" className="rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">Producer V2 · id, name, email</p><p className="mt-3 break-all font-mono text-xs leading-5 text-white">101 · Rahul · rahul@example.com</p></div>
      <p aria-hidden="true" className="py-3 text-center text-neutral-400">↓ Each reader resolves the same writer data ↓</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { version: 1, title: "V1 reader", note: "Ignores the added email field", fields: [{name:"id",value:"101"},{name:"name",value:"Rahul"}] },
          { version: 2, title: "V2 reader", note: "Reads all three fields", fields: [{name:"id",value:"101"},{name:"name",value:"Rahul"},{name:"email",value:"rahul@example.com"}] },
        ].map(reader => <div key={reader.version} data-older-consumer-reader={reader.version} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><p className="text-sm font-semibold text-emerald-200">{reader.title}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{reader.note}</p><dl className="mt-3 space-y-2">{reader.fields.map(field => <div key={field.name} className="rounded border border-emerald-800 p-2"><dt className="text-xs leading-5 text-neutral-400">{field.name}</dt><dd data-older-reader-field={field.name} className="break-all font-mono text-xs leading-5 text-white">{field.value}</dd></div>)}</dl></div>)}
      </div>
      <figcaption className={caption}>The V2 email default helps new readers read V1 data; ignoring an extra writer field is the old-reader direction shown here. See <a href="https://avro.apache.org/docs/1.12.0/specification/#schema-resolution" target="_blank" rel="noreferrer" className={linkClass}>Avro reader/writer resolution</a>.</figcaption>
    </figure>
  );

  if (name === "older-consumer-expand-contract") return (
    <figure aria-label="Expand and contract example for salary integer to string. Start with salary 50000, add salary_v2 string 50000 while preserving salary, migrate consumers and historical fallback, then propose removing salary only after dependencies and compatibility policy permit. Contracting may require a new versioned contract." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Give older consumers a supported migration window</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Illustrative logical records; the final contraction is conditional</p>
      <ol className="grid gap-3 sm:grid-cols-2">
        {[
          { phase: "existing", title: "1. Existing contract", lines: ["salary: 50000"], note: "Numeric consumers depend on the old field." },
          { phase: "expand", title: "2. Expand", lines: ["salary: 50000", 'salary_v2: "50000"'], note: "Keep both representations consistent." },
          { phase: "migrate", title: "3. Migrate", lines: ["Readers adopt salary_v2", "Historical fallback remains"], note: "Test deployed consumers and downstream contracts." },
          { phase: "contract", title: "4. Propose contraction", lines: ['salary_v2: "50000"'], note: "Remove salary only if the protected history and dependencies permit it." },
        ].map(item => <li key={item.phase} data-older-contract-phase={item.phase} className={`min-w-0 rounded-xl border p-3 ${item.phase === "contract" ? "border-amber-800 bg-amber-950/20" : "border-sky-800 bg-sky-950/20"}`}><p className="text-sm font-semibold text-white">{item.title}</p><div className="mt-3 space-y-2">{item.lines.map(line => <p key={line} className="break-words rounded border border-neutral-600 p-2 font-mono text-xs leading-5 text-neutral-200">{line}</p>)}</div><p className="mt-3 text-xs leading-5 text-neutral-400">{item.note}</p></li>)}
      </ol>
      <figcaption className={caption}>Updating active readers does not rewrite old registered schemas. FULL_TRANSITIVE can still block removal of an old field without a reader default. See <a href="https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html" target="_blank" rel="noreferrer" className={linkClass}>compatibility scope and deployment order</a> and <a href="https://docs.confluent.io/platform/current/schema-registry/develop/api.html" target="_blank" rel="noreferrer" className={linkClass}>subject policy configuration</a>.</figcaption>
    </figure>
  );

  return null;
}
