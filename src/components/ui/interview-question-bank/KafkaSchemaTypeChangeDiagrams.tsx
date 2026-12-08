const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";

export const KAFKA_SCHEMA_TYPE_CHANGE_DIAGRAM_NAMES = ["schema-type-promotion-directions", "schema-parallel-field-migration"];

export default function KafkaSchemaTypeChangeDiagram({ name }: { name: string }) {
  if (name === "schema-type-promotion-directions") return (
    <figure aria-label="Avro int-to-long change is directional. An old V1 int writer can be read by a new V2 long reader. A new V2 long writer cannot be resolved by an old V1 int reader, even when the sample value 12345 fits in an int. The change is backward, not forward or fully compatible." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">int → long is readable in one direction</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Same field and matching record identity; only the primitive type changes</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { direction: "backward", writer: "V1 writer: int", reader: "V2 reader: long", result: "Readable by promotion", accepted: true },
          { direction: "forward", writer: "V2 writer: long", reader: "V1 reader: int", result: "Not readable by narrowing", accepted: false },
        ].map(item => <div key={item.direction} data-type-promotion-direction={item.direction} data-type-promotion-readable={item.accepted} className={`min-w-0 rounded-xl border p-3 ${item.accepted ? "border-emerald-800 bg-emerald-950/20" : "border-amber-800 bg-amber-950/20"}`}><p className="text-sm font-semibold text-white">{item.writer}</p><p className="mt-2 font-mono text-xs leading-5 text-neutral-300">customer_id: 12345</p><p aria-hidden="true" className="py-3 text-center text-neutral-400">↓ Reader resolution ↓</p><p className="text-sm font-semibold text-white">{item.reader}</p><p className={`mt-3 rounded border p-2 text-xs leading-5 ${item.accepted ? "border-emerald-800 text-emerald-200" : "border-amber-800 text-amber-200"}`}>{item.result}</p></div>)}
      </div>
      <figcaption className={caption}>The writer type matters even when a particular long value fits in int. Allowed floating-point promotions can also lose precision. See <a href="https://avro.apache.org/docs/1.12.0/specification/#schema-resolution" target="_blank" rel="noreferrer" className={linkClass}>Avro type promotion and resolution</a>.</figcaption>
    </figure>
  );

  if (name === "schema-parallel-field-migration") return (
    <figure aria-label="Parallel-field migration from integer to string customer identifiers. Add nullable customer_id_v2 with a null reader default while keeping the old integer. During coexistence write customer_id 12345 and customer_id_v2 string 12345. Migrate readers with fallback, then retire the old contract only when policy and dependencies permit. Alphanumeric identifiers must wait until the integer contract no longer requires them." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Keep both representations during a controlled migration</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Add → Migrate → Retire only when the contract permits</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { phase: "add", title: "1. Add a parallel field", detail: "Keep customer_id as int. Add customer_id_v2 as nullable string with default null." },
          { phase: "migrate", title: "2. Migrate readers", detail: "Prefer the new string. Fall back to the historical numeric field when the new value is absent or null." },
          { phase: "retire", title: "3. Retire the old contract", detail: "Check active dependencies and registered history before removing the old required field." },
        ].map(item => <div key={item.phase} data-type-migration-phase={item.phase} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{item.title}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}
      </div>
      <div className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><p className="mb-3 text-sm font-semibold text-emerald-200">Coexistence record · same logical identifier</p><dl className="grid gap-3 sm:grid-cols-2">{[{field:"customer_id",type:"int",value:"12345"},{field:"customer_id_v2",type:"string",value:'"12345"'}].map(item => <div key={item.field} className="min-w-0 rounded border border-emerald-800 p-2"><dt className="break-all font-mono text-xs leading-5 text-neutral-400">{item.field} · {item.type}</dt><dd data-type-dual-field={item.field} className="mt-1 font-mono text-sm text-white">{item.value}</dd></div>)}</dl></div>
      <div className="mt-3 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">An alphanumeric ID cannot be faithfully represented by the old int field. Complete the relevant cutover before emitting it; do not invent a numeric placeholder.</div>
      <figcaption className={caption}>This is an application migration protocol, not an automatic Kafka conversion. See <a href="https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html" target="_blank" rel="noreferrer" className={linkClass}>subject compatibility and deployment direction</a> and <a href="https://avro.apache.org/docs/1.12.0/specification/#schema-resolution" target="_blank" rel="noreferrer" className={linkClass}>Avro missing-field defaults</a>.</figcaption>
    </figure>
  );

  return null;
}
