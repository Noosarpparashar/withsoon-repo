"use client";

import { useId, useState } from "react";

export default function KafkaRetentionStorageCalculator() {
  const id = useId();
  const [rate, setRate] = useState(100);
  const [days, setDays] = useState(7);
  const [rf, setRf] = useState(3);
  const logical = rate * days * 86400 / 1000000;
  const format = (value: number) => `${value.toLocaleString("en-US", {minimumFractionDigits:2,maximumFractionDigits:2})} TB`;
  return <figure aria-label="Interactive Kafka retention storage calculator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="mb-2 text-sm font-semibold text-white">Estimate retained history and replica storage</p><p className="mb-4 text-xs leading-5 text-neutral-400">Constant stored ingestion · full history retained · decimal MB and TB</p>
    <div className="grid gap-3 sm:grid-cols-3">{[{key:"rate",label:"Stored ingestion rate (MB/s)",value:rate,min:0,max:1000000,set:setRate},{key:"days",label:"Retention period (days)",value:days,min:1,max:3650,set:setDays},{key:"rf",label:"Replication factor",value:rf,min:1,max:12,set:setRf}].map(field=><div key={field.key} className="min-w-0"><label htmlFor={`${id}-${field.key}`} className="mb-2 block text-xs leading-5 text-neutral-300">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={field.min} max={field.max} step="1" value={field.value} onChange={event=>{const next=event.target.valueAsNumber;if(Number.isFinite(next))field.set(Math.max(field.min,Math.min(field.max,Math.trunc(next))));}} className="w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"/></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[{label:"Logical retained data",value:logical},{label:"Storage across replicas",value:logical*rf}].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={metric.label}>{format(metric.value)}</output></dd></div>)}</dl>
    <button type="button" onClick={()=>{setRate(100);setDays(7);setRf(3);}} className="mt-3 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset retention storage example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Logical TB = MB/s × days × 86,400 ÷ 1,000,000; replica storage multiplies that by RF. Rate means stored bytes before replication, with compression already reflected. No compaction or earlier size-based expiry is modeled. Excludes indexes, overhead, headroom, skew, recovery work, and tiered-storage placement. Bounds are display limits, not Kafka limits. See <a href="https://kafka.apache.org/41/configuration/topic-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka retention settings</a>.</figcaption>
  </figure>;
}
