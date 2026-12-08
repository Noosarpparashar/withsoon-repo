"use client";

import { useId, useState } from "react";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const control = "mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const button = "rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const caption = "mt-3 text-xs leading-5 text-neutral-400";

export function KafkaDuplicateRebalanceExplorer() {
  const id = useId();
  const [next, setNext] = useState(105);
  return <figure aria-label="Kafka rebalance replay next-offset explorer" className={frame}>
    <p className="text-sm font-semibold text-white">A processed 100–110; B resumes at the saved next offset</p><p className="mt-2 text-xs leading-5 text-neutral-400">Dense retained range · one standard-group partition · completed work is not necessarily saved</p><label htmlFor={id} className="mt-4 block text-sm font-semibold text-sky-200">Saved next offset before reassignment</label><input id={id} type="number" min={100} max={111} step={1} value={next} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setNext(Math.max(100, Math.min(111, Math.trunc(value)))); }} className={control} />
    <ol aria-live="polite" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">{Array.from({ length: 11 }, (_, index) => 100 + index).map(offset => <li key={offset} data-duplicate-rebalance-offset={offset} data-duplicate-replayed={offset >= next} className={`min-w-0 rounded-lg border p-2 text-center ${offset >= next ? "border-amber-800 bg-amber-950/20" : "border-emerald-800 bg-emerald-950/20"}`}><p className="font-mono text-sm font-semibold text-white">{offset}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{offset >= next ? "B replays" : "Covered by saved progress"}</p></li>)}</ol>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[["B's resume offset", next], ["Previously processed records replayed", 111 - next]].map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><dt className="text-xs leading-5 text-neutral-300">{label}</dt><dd className="mt-2 text-xl font-semibold text-white"><output aria-label={String(label)}>{value}</output></dd></div>)}</dl>
    <p className="mt-4 text-xs leading-5 text-amber-200">Replayed processing need not repeat the business effect when the destination safely recognizes the event. A rebalance does not itself append duplicate input records.</p><button type="button" className={`mt-4 ${button}`} onClick={() => setNext(105)}>Reset rebalance example</button><figcaption className={caption}>Model only: input offsets 100–110 were completed, and saved progress is a next offset. No ownership or offset is changed in Kafka. Commit only safe contiguous work while ownership permits. See <a href="https://kafka.apache.org/44/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">consumer positions and commits</a>.</figcaption>
  </figure>;
}

const strategies = [
  { key: "append", label: "Append and mutate on every attempt" },
  { key: "unique", label: "Unique event row, separate unconditional mutation" },
  { key: "atomic", label: "Atomic marker plus conditional business mutation" },
];
export function KafkaDuplicateDestinationExplorer() {
  const id = useId();
  const [strategy, setStrategy] = useState("append");
  const [copies, setCopies] = useState(1);
  const [deliveries, setDeliveries] = useState(2);
  const attempts = copies * deliveries;
  const rows = strategy === "append" ? attempts : 1;
  const effects = strategy === "atomic" ? 1 : attempts;
  return <figure aria-label="Kafka destination replay and conditional deduplication explorer" className={frame}>
    <p className="text-sm font-semibold text-white">One logical event ID can produce several attempts</p><p className="mt-2 text-xs leading-5 text-neutral-400">Fixed event EVT-1001 · one business scope · identical valid payload · each unguarded attempt also changes a business counter</p><label htmlFor={`${id}-strategy`} className="mt-4 block text-sm font-semibold text-sky-200">Destination strategy</label><select id={`${id}-strategy`} value={strategy} onChange={event => setStrategy(event.target.value)} className={control}>{strategies.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{[{ key: "copies", label: "Kafka records with this event ID", value: copies, update: setCopies }, { key: "deliveries", label: "Processing attempts per Kafka record", value: deliveries, update: setDeliveries }].map(field => <div key={field.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-${field.key}`} className="block text-sm font-semibold leading-6 text-sky-200">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={1} max={5} step={1} value={field.value} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) field.update(Math.max(1, Math.min(5, Math.trunc(value)))); }} className={control} /></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[["Logical events", 1], ["Processing attempts", attempts], ["Stored event or marker rows", rows], ["Business counter changes", effects]].map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><dt className="text-xs leading-5 text-neutral-300">{label}</dt><dd className="mt-2 text-xl font-semibold text-emerald-200"><output aria-label={String(label)}>{value}</output></dd></div>)}</dl>
    <p role="status" data-duplicate-destination-strategy={strategy} className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{strategy === "append" ? "Each attempt appends a row and executes the counter change." : strategy === "unique" ? "The unique event row is protected; the separate unconditional counter change executes on every attempt." : "Only the transaction that newly inserts the unique marker changes the counter; later attempts do not."}</p>
    {strategy === "atomic" && <ol className="mt-4 space-y-2">{["Begin one database transaction", "Try to insert the unique (business_scope, event_id) marker", "Only if newly inserted: perform and validate the business mutation", "Commit marker and mutation together; roll back both on failure", "Then save safe Kafka progress; replay finds the marker"].map((step,index) => <li key={step} className="rounded-lg border border-sky-800 bg-sky-950/20 p-3 text-xs leading-5 text-neutral-200">{index + 1}. {step}</li>)}</ol>}
    <button type="button" className={`mt-4 ${button}`} onClick={() => { setStrategy("append"); setCopies(1); setDeliveries(2); }}>Reset destination example</button><figcaption className={caption}>Arithmetic illustration, not a database execution. Assumes one valid stable event identity, an initially empty destination, an atomic unique constraint, a retained marker, and one successful guarded mutation. Kafka progress is outside the SQL transaction in this example. External side effects need their own protocol. See <a href="https://www.postgresql.org/docs/current/sql-insert.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">PostgreSQL unique-conflict handling</a>.</figcaption>
  </figure>;
}
