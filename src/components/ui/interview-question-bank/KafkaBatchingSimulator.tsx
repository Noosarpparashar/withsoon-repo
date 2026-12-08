"use client";

import { useId, useState } from "react";

export default function KafkaBatchingSimulator() {
  const id = useId();
  const [rate, setRate] = useState(100000);
  const [recordBytes, setRecordBytes] = useState(1024);
  const [batchBytes, setBatchBytes] = useState(65536);
  const capacity = Math.max(1, Math.floor(batchBytes / recordBytes));
  const batches = Math.ceil(rate / capacity);
  const reduction = (1 - batches / rate) * 100;
  const controls = [
    {label:"Messages per second", value:rate, max:10000000, set:setRate, detail:"One-second record population"},
    {label:"Average payload size (bytes)", value:recordBytes, max:10485760, set:setRecordBytes, detail:`${(recordBytes/1024).toFixed(2)} KiB per payload`},
    {label:"Batch target (bytes)", value:batchBytes, max:16777216, set:setBatchBytes, detail:`${(batchBytes/1024).toFixed(2)} KiB payload budget`},
  ];

  return <figure aria-label="Kafka batching arithmetic simulator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Explore payload grouping, not network-request counts</p>
    <div className="mt-4 grid gap-3 xl:grid-cols-3">{controls.map((control,index) => <div key={control.label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/25 p-3"><label htmlFor={`${id}-${index}`} className="block text-sm font-semibold text-sky-200">{control.label}</label><input id={`${id}-${index}`} type="number" min={1} max={control.max} step={1} value={control.value} onChange={event => {const next=event.target.valueAsNumber; if(Number.isFinite(next)) control.set(Math.max(1,Math.min(control.max,Math.trunc(next))));}} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" /><p className="mt-2 text-xs leading-5 text-neutral-400">{control.detail}</p></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{[
      {label:"Unbatched units/sec", value:rate.toLocaleString("en-US")},
      {label:"Modeled batches/sec", value:batches.toLocaleString("en-US")},
      {label:"Payload capacity/batch", value:capacity.toLocaleString("en-US")},
      {label:"Unit reduction", value:`${reduction.toFixed(2)}%`},
    ].map(metric => <div key={metric.label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    {recordBytes > batchBytes && <p className="mt-3 rounded-lg border border-amber-800 bg-amber-950/25 p-3 text-sm leading-6 text-amber-200">Payload exceeds the target: this model uses one record per unit. It does not split a record or bypass real producer/broker record-size limits.</p>}
    <button type="button" onClick={()=>{setRate(100000);setRecordBytes(1024);setBatchBytes(65536);}} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm text-neutral-200 hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset batching example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Payload-only one-second packing model: floor(target ÷ payload), then ceil(records ÷ capacity), including a final partial unit. Ignores headers, compression, partition-specific buffers, and linger/timing. Actual requests can combine batches, and producer API calls still occur per record. This does not configure or benchmark Kafka. See <a href="https://kafka.apache.org/41/configuration/producer-configs/#batch-size" target="_blank" rel="noreferrer" className="text-sky-300 underline">producer batch sizing</a>.</figcaption>
  </figure>;
}
