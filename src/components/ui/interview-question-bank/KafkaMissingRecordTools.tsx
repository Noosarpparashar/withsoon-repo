"use client";

import { useId, useState } from "react";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const control = "mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const button = "rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const caption = "mt-3 text-xs leading-5 text-neutral-400";

export function KafkaMissingRecordOffsetExplorer() {
  const id = useId();
  const [target, setTarget] = useState(5);
  const [saved, setSaved] = useState(8);
  const [hasSaved, setHasSaved] = useState(true);
  const [policy, setPolicy] = useState("latest");
  const start = hasSaved ? saved : policy === "earliest" ? 0 : 10;
  const eligible = target >= start;
  return <figure aria-label="Kafka saved offset and reset policy explorer" className={frame}>
    <p className="text-sm font-semibold text-white">A reset policy does not replace valid saved progress</p><p className="mt-2 text-xs leading-5 text-neutral-400">One partition · retained visible offsets 0–9 · next end position 10</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{[{ key: "target", label: "Target record offset", value: target, max: 9, update: setTarget }, { key: "saved", label: "Saved next offset", value: saved, max: 10, update: setSaved }].map(field => <div key={field.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-${field.key}`} className="block text-sm font-semibold text-sky-200">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={0} max={field.max} step={1} disabled={field.key === "saved" && !hasSaved} value={field.value} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) field.update(Math.max(0, Math.min(field.max, Math.trunc(value)))); }} className={`${control} disabled:opacity-50`} /></div>)}</div>
    <div className="mt-4 flex flex-wrap gap-3"><button type="button" aria-pressed={hasSaved} onClick={() => setHasSaved(value => !value)} className={button}>Valid saved offset: {hasSaved ? "yes" : "no"}</button></div>
    <label htmlFor={`${id}-policy`} className="mt-4 block text-sm font-semibold text-sky-200">Reset policy when saved progress is unavailable</label><select id={`${id}-policy`} value={policy} onChange={event => setPolicy(event.target.value)} className={control}><option value="latest">latest</option><option value="earliest">earliest</option></select>
    <ol aria-live="polite" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">{Array.from({ length: 10 }, (_, offset) => <li key={offset} data-missing-offset={offset} data-missing-target={offset === target} data-missing-forward={offset >= start} className={`min-w-0 rounded-lg border p-2 text-center ${offset === target ? "border-amber-700 bg-amber-950/25" : offset >= start ? "border-sky-800 bg-sky-950/20" : "border-neutral-700"}`}><p className="font-mono text-sm font-semibold text-white">{offset}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{offset === target ? "Target record" : offset >= start ? "Forward range" : "Before resume"}</p></li>)}</ol>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[["Resume offset", String(start)], ["Target in forward range", eligible ? "Yes" : "No"]].map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><dt className="text-xs leading-5 text-neutral-300">{label}</dt><dd className="mt-2 text-xl font-semibold text-emerald-200"><output aria-label={label}>{value}</output></dd></div>)}</dl>
    <p role="status" className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{hasSaved ? `The ${policy} policy is ignored because a valid saved offset exists. ` : `No saved position: ${policy} selects ${start}. `}{eligible ? "The target is in the modeled forward range, not necessarily already fetched or processed." : "The target is behind this resume point and is skipped by ordinary forward consumption."}</p>
    <button type="button" onClick={() => { setTarget(5); setSaved(8); setHasSaved(true); setPolicy("latest"); }} className={`mt-4 ${button}`}>Reset offset example</button>
    <figcaption className={caption}>Snapshot arithmetic assumes dense retained offsets, no transaction boundary, and readable records. It does not seek, reset, or commit offsets. Real offsets may have gaps; in-memory position and successful business processing are separate. See <a href="https://kafka.apache.org/44/configuration/consumer-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">auto.offset.reset</a>.</figcaption>
  </figure>;
}

const observations = [
  { key: "submitted", label: "Only send() returned or a success log appeared", title: "Establish actual producer completion", checks: ["Inspect asynchronous completion and synchronous exceptions.", "Confirm acknowledgement mode; acks=0 returns offset -1 without broker acknowledgement.", "Capture cluster, topic, partition, offset, event ID, and any error."], limit: "Local submission alone does not establish Kafka delivery." },
  { key: "acknowledged", label: "Broker acknowledgement exists, but visibility is unknown", title: "Verify identity and readable boundaries", checks: ["Compare the actual cluster and topic lifecycle on both sides.", "Inspect replication progress and transaction outcome.", "Use an independent, non-committing reader with the application's isolation."], limit: "Broker acknowledgement does not establish transaction commit or consumer receipt." },
  { key: "exact", label: "An independent reader returned the exact target offset", title: "Trace the intended consumer and application", checks: ["Find the member owning the target partition and its current position.", "Compare saved next offsets with live progress and processing acknowledgements.", "Inspect deserialization, filters, validation, DLQ routing, and sink commits."], limit: "This proves readability for the diagnostic reader at that time, not successful business processing." },
  { key: "gap", label: "The reader returned a later offset or timed out", title: "Do not infer that the target was returned", checks: ["Compare the printed partition and offset with the requested location.", "Inspect retention, compaction, transaction isolation, log bounds, access, and connectivity.", "A timeout is inconclusive; a later record can follow a missing or invisible target."], limit: "A read starting at offset 15025 can return a later readable record. No production reset is implied." },
  { key: "transaction", label: "read_uncommitted sees it; read_committed does not", title: "Investigate transaction state and the stable boundary", checks: ["Check whether the relevant transaction is open or aborted.", "An earlier open transaction can withhold subsequent records in the partition.", "Trace the responsible producer's transaction outcome and errors."], limit: "This observation suggests a visibility boundary, not permission to change production isolation or blindly commit a transaction." },
  { key: "fetched", label: "The application fetched it, but the sink has no effect", title: "Trace business processing after poll", checks: ["Correlate the event ID through validation, filters, handlers, and quarantine.", "Check sink writes, transaction rollback, retries, and idempotency outcomes.", "Check whether offsets were committed before successful processing."], limit: "Fetching a record and committing an offset are not proof that the business effect succeeded." },
];

export function KafkaMissingRecordDiagnosticExplorer() {
  const id = useId();
  const [selected, setSelected] = useState("acknowledged");
  const observation = observations.find(item => item.key === selected) ?? observations[1];
  return <figure aria-label="Kafka missing record troubleshooting evidence explorer" className={frame}>
    <p className="text-sm font-semibold text-white">Select the strongest evidence you have</p><label htmlFor={id} className="mt-4 block text-sm font-semibold text-sky-200">Observed evidence</label><select id={id} value={selected} onChange={event => setSelected(event.target.value)} className={control}>{observations.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
    <div aria-live="polite" data-missing-evidence={observation.key} className="mt-4 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{observation.title}</p><ol className="mt-3 list-decimal space-y-3 pl-5 text-sm leading-6 text-neutral-200">{observation.checks.map(check => <li key={check}>{check}</li>)}</ol><p className="mt-4 rounded-lg border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{observation.limit}</p></div>
    <button type="button" className={`mt-4 ${button}`} onClick={() => setSelected("acknowledged")}>Reset diagnostic example</button>
    <figcaption className={caption}>A guided checklist, not a live Kafka probe or automatic root-cause diagnosis. It performs no reads, offset mutations, or transaction actions against Kafka. See <a href="https://kafka.apache.org/44/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">consumer positions and processing</a> and <a href="https://kafka.apache.org/44/configuration/producer-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">producer acknowledgement modes</a>.</figcaption>
  </figure>;
}
