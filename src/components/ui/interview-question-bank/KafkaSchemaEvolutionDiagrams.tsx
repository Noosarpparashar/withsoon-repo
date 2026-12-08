const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";
const registrySource = "https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html";
const serdeSource = "https://docs.confluent.io/platform/current/schema-registry/fundamentals/serdes-develop/index.html";
const avroSource = "https://avro.apache.org/docs/1.12.0/specification/#schema-resolution";

export const KAFKA_SCHEMA_EVOLUTION_DIAGRAM_NAMES = ["schema-registry-message-flow", "schema-reader-writer-directions", "schema-avro-default-resolution"];

export default function KafkaSchemaEvolutionDiagram({ name }: { name: string }) {
  if (name === "schema-registry-message-flow") return (
    <figure aria-label="Schema Registry is a schema control service, separate from the Kafka message path. Producers register or look up schemas; new versions are checked within the subject. Consumers retrieve writer schemas, usually using cached lookups. In the classic Confluent framing example, a producer sends schema ID plus Avro payload through Kafka to a consumer." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Schema governance and record transport are separate</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Classic Confluent framing example · customer-events</p>
      <div data-schema-flow-registry="control" className="rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-center"><p className="text-sm font-semibold text-amber-200">Schema Registry</p><p className="mt-2 text-xs leading-5 text-neutral-300">Subject versions · compatibility checks · schema identity</p><p className="mt-2 break-all font-mono text-xs leading-5 text-neutral-400">customer-events-value</p></div>
      <p className="py-3 text-center text-xs leading-5 text-neutral-400">Producer registration / lookup · Consumer writer-schema lookup · Clients cache schemas</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { stage: "producer", title: "Producer + serializer", detail: "Select a registered writer schema", value: "Schema ID + encoded payload" },
          { stage: "kafka", title: "Kafka topic", detail: "Retain serialized record bytes", value: "customer-events" },
          { stage: "consumer", title: "Consumer + reader", detail: "Decode with the writer schema; resolve to the intended reader", value: "Application data" },
        ].map((item, index) => <div key={item.stage} data-schema-flow-stage={item.stage} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-xs leading-5 text-neutral-400">Record path · {index + 1}</p><p className="mt-2 text-sm font-semibold text-sky-200">{item.title}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{item.detail}</p><p className="mt-3 rounded border border-neutral-600 p-2 text-xs leading-5 text-white">{item.value}</p></div>)}
      </div>
      <figcaption className={caption}>Subject naming assumes TopicNameStrategy. Schema IDs are not subject version numbers, and the framing is not universal to Kafka. See <a href={serdeSource} target="_blank" rel="noreferrer" className={linkClass}>Confluent serializers and subject strategies</a> and <a href="https://docs.confluent.io/platform/current/schema-registry/develop/api.html" target="_blank" rel="noreferrer" className={linkClass}>registry configuration APIs</a>.</figcaption>
    </figure>
  );

  if (name === "schema-reader-writer-directions") return (
    <figure aria-label="Backward compatibility means data written with V1 can be read by a V2 reader. Forward compatibility means data written with V2 can be read by a V1 reader. Full compatibility checks both directions. Non-transitive checks cover the prior version; transitive checks cover all prior registered versions in the subject." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Compatibility is about which reader can read which writer</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">V1 is old · V2 is new · readability, not a business-semantics guarantee</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { mode: "backward", title: "BACKWARD", writer: "V1 writer data", reader: "V2 reader", rollout: "Consumers first" },
          { mode: "forward", title: "FORWARD", writer: "V2 writer data", reader: "V1 reader", rollout: "Producers first; plan old-data reads" },
          { mode: "full", title: "FULL", writer: "V1 data → V2 reader", reader: "V2 data → V1 reader", rollout: "Both checked directions" },
        ].map(item => <div key={item.mode} data-schema-compatibility-direction={item.mode} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><p className="text-sm font-semibold text-emerald-200">{item.title}</p><p data-schema-direction-writer className="mt-3 rounded border border-neutral-600 p-2 text-xs leading-5 text-white">{item.writer}</p><p aria-hidden="true" className="py-2 text-center text-neutral-400">{item.mode === "full" ? "+" : "↓ Can be read by ↓"}</p><p data-schema-direction-reader className="rounded border border-neutral-600 p-2 text-xs leading-5 text-white">{item.reader}</p><p className="mt-3 text-xs leading-5 text-neutral-400">{item.rollout}</p></div>)}
      </div>
      <figcaption className={caption}>Transitive modes extend the checked history. Deployment safety also depends on retained data, active versions, state, and application contracts. See <a href={registrySource} target="_blank" rel="noreferrer" className={linkClass}>compatibility definitions and rollout guidance</a>.</figcaption>
    </figure>
  );

  if (name === "schema-avro-default-resolution") return (
    <figure aria-label="An Avro record written with Customer V1 has id 101 and name Rahul and no email field. When resolved with Customer V2 as the reader schema, V2's email default supplies null. The resulting logical record contains id 101, name Rahul, email null. Historical bytes are not rewritten." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">V1 writer + V2 reader → email defaults to null</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Avro reader resolution; historical messages stay unchanged</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div data-avro-resolution-stage="writer" className="rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">Writer schema V1</p><dl className="mt-3 space-y-2 text-xs leading-5"><div><dt className="text-neutral-400">id</dt><dd className="font-mono text-white">101</dd></div><div><dt className="text-neutral-400">name</dt><dd className="font-mono text-white">Rahul</dd></div></dl><p className="mt-3 text-xs leading-5 text-neutral-400">No email field in this writer schema</p></div>
        <div data-avro-resolution-stage="reader" className="rounded-xl border border-amber-800 bg-amber-950/20 p-3"><p className="text-sm font-semibold text-amber-200">Reader schema V2</p><p className="mt-3 text-xs leading-5 text-neutral-300">Same Customer record identity</p><p className="mt-3 break-words font-mono text-xs leading-5 text-white">email: [null, string]</p><p className="mt-2 font-mono text-xs leading-5 text-white">default: null</p></div>
      </div>
      <p aria-hidden="true" className="py-3 text-center text-neutral-400">↓ Resolve old writer data into the chosen new reader ↓</p>
      <div data-avro-resolution-stage="result" className="rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><p className="text-sm font-semibold text-emerald-200">Logical V2 result</p><dl className="mt-3 grid grid-cols-3 gap-2">{[{field:"id",value:"101"},{field:"name",value:"Rahul"},{field:"email",value:"null"}].map(item => <div key={item.field} className="min-w-0 rounded border border-emerald-800 p-2 text-center"><dt className="text-xs leading-5 text-neutral-400">{item.field}</dt><dd data-avro-resolved-field={item.field} className="mt-1 font-mono text-xs leading-5 text-white">{item.value}</dd></div>)}</dl></div>
      <figcaption className={caption}>Requires V2 reader resolution; writer-schema-only decoding need not add email. A reader default does not make a field optional to encode. See <a href={avroSource} target="_blank" rel="noreferrer" className={linkClass}>Avro schema resolution</a>.</figcaption>
    </figure>
  );

  return null;
}
