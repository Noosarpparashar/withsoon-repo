"use client";

import { useId, useState } from "react";

export default function KafkaCommitFrequencyCalculator() {
  const id = useId();
  const [rate,setRate] = useState(10000);
  const [interval,setInterval] = useState(5);
  const format=(value:number)=>value.toLocaleString("en-US",{maximumFractionDigits:1});
  return <figure aria-label="Interactive commit frequency and replay calculator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="mb-2 text-sm font-semibold text-white">Commit load versus replay exposure</p><p className="mb-4 text-xs leading-5 text-neutral-400">One consumer · constant processing throughput · timely successful periodic commits</p>
    <div className="grid gap-3 sm:grid-cols-2">{[{key:"rate",label:"Processing throughput (records/second)",value:rate,min:0,max:1000000,set:setRate},{key:"interval",label:"Commit interval (seconds)",value:interval,min:1,max:60,set:setInterval}].map(field=><div key={field.key} className="min-w-0"><label htmlFor={`${id}-${field.key}`} className="mb-2 block text-xs leading-5 text-neutral-300">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={field.min} max={field.max} step="1" value={field.value} onChange={event=>field.set(Math.max(field.min,Math.min(field.max,Math.floor(Number(event.target.value)||0))))} className="w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-sm text-white focus-visible:outline-2 focus-visible:outline-sky-300"/></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[{label:"One interval's processed records",value:rate*interval},{label:"Scheduled commits per hour",value:3600/interval}].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 text-xl font-semibold text-emerald-200"><output aria-label={metric.label}>{format(metric.value)}</output></dd></div>)}</dl>
    <p className="mt-3 text-xs leading-5 text-amber-200">A crash near the next successful commit can replay approximately one interval's work in this model. Actual replay can exceed this estimate when commits fail or are delayed.</p>
    <button type="button" onClick={()=>{setRate(10000);setInterval(5);}} className="mt-3 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset commit frequency</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Replay estimate = rate × interval. Scheduled request rate = 3,600 ÷ interval, shown as an hourly average; one request may include multiple partitions. This does not predict actual coordinator I/O, automatic commit cadence, or processing capacity. Bounds are display limits. See <a href="https://kafka.apache.org/41/configuration/consumer-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">consumer commit configuration</a>.</figcaption>
  </figure>;
}
