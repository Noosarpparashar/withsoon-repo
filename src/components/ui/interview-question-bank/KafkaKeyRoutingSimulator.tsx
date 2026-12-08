"use client";

import { useId, useState } from "react";

export default function KafkaKeyRoutingSimulator({
  entityLabel = "India",
  initialPartitions = 4,
}: {
  entityLabel?: string;
  initialPartitions?: number;
} = {}) {
  const id = useId();
  const [partitions, setPartitions] = useState(initialPartitions);
  const [hash, setHash] = useState(17);
  const destination = hash % partitions;
  const controls = [
    { label: "Number of partitions", value: partitions, min: 1, max: 32, set: setPartitions },
    { label: "Illustrative non-negative key hash", value: hash, min: 0, max: 2147483647, set: setHash },
  ];
  return <figure aria-label={`${entityLabel} key modulo partition assignment simulator`} className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Explore how partition count changes the remainder</p>
    <p className="mt-2 text-sm leading-6 text-neutral-300">The label {entityLabel} uses a hypothetical hash of 17. This tool does not compute its Murmur2 hash.</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{controls.map((control, index) => <div key={control.label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/25 p-3"><label htmlFor={`${id}-${index}`} className="block text-sm font-semibold text-sky-200">{control.label}</label><input id={`${id}-${index}`} type="number" min={control.min} max={control.max} step={1} value={control.value} onChange={event => {
      const next = event.target.valueAsNumber;
      if (Number.isFinite(next)) control.set(Math.max(control.min, Math.min(control.max, Math.trunc(next))));
    }} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" /></div>)}</div>
    <div aria-live="polite" className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><p className="font-mono text-lg text-emerald-200"><output aria-label="Modulo calculation">{hash} % {partitions} = {destination}</output></p><p className="mt-2 text-sm"><output aria-label="Destination partition">Partition {destination}</output></p></div>
    <div aria-live="polite" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">{Array.from({ length: partitions }, (_, partition) => <div key={partition} data-modulo-partition={partition} data-modulo-selected={partition === destination} className={`min-w-0 rounded-lg border p-3 text-center ${partition === destination ? "border-emerald-600 bg-emerald-950/30" : "border-neutral-700"}`}><p className="text-sm font-semibold text-white">P{partition}</p><p className={`mt-2 text-sm ${partition === destination ? "text-emerald-200" : "text-neutral-500"}`}>{partition === destination ? entityLabel : "—"}</p></div>)}</div>
    <button type="button" onClick={() => { setPartitions(initialPartitions); setHash(17); }} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset key routing example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Arithmetic model only: destination = supplied non-negative hash % partition count. The input range of 1–32 partitions is a display limit, not a Kafka limit. Changing the count does not move existing records; it may route future records differently. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className="text-sky-300 underline">partition expansion behavior</a>.</figcaption>
  </figure>;
}
