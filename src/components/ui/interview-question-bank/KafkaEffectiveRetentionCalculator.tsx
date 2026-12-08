"use client";

import { useId, useState } from "react";

export default function KafkaEffectiveRetentionCalculator() {
  const id = useId();
  const [rate, setRate] = useState(20);
  const [days, setDays] = useState(7);
  const [limit, setLimit] = useState(100);
  const [partitions, setPartitions] = useState(10);
  const [rf, setRf] = useState(3);
  const sizeDays = limit / rate;
  const effective = Math.min(days, sizeDays);
  const retained = rate * effective;
  const policy = days === sizeDays ? "Both limits coincide" : days < sizeDays ? "Time-based retention" : "Size-based retention";
  const format = (value: number) => value.toLocaleString("en-US", {minimumFractionDigits:2,maximumFractionDigits:2});
  const controls = [
    {key:"rate",label:"Daily ingestion per partition (GB/day)",value:rate,min:1,max:100,set:setRate},
    {key:"days",label:"Time limit (days)",value:days,min:1,max:3650,set:setDays},
    {key:"limit",label:"Size limit per partition (GB)",value:limit,min:1,max:1000000,set:setLimit},
    {key:"partitions",label:"Topic partition count",value:partitions,min:1,max:1000000,set:setPartitions},
    {key:"rf",label:"Replication factor",value:rf,min:1,max:12,set:setRf},
  ];
  return <figure aria-label="Interactive time-based and size-based retention calculator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="mb-2 text-sm font-semibold text-white">Which limit shortens the available history?</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Delete policy · uniform constant stored ingestion · decimal GB and TB</p>
    <div className="grid gap-3 sm:grid-cols-2">{controls.map(field=><div key={field.key} className="min-w-0"><label htmlFor={`${id}-${field.key}`} className="mb-2 block text-xs leading-5 text-neutral-300">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={field.min} max={field.max} step="1" value={field.value} onChange={event=>{const next=event.target.valueAsNumber;if(Number.isFinite(next))field.set(Math.max(field.min,Math.min(field.max,Math.trunc(next))));}} className="w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"/></div>)}</div>
    <label htmlFor={`${id}-rate-slider`} className="mt-4 block text-xs leading-5 text-neutral-300">Adjust daily ingestion per partition</label>
    <input id={`${id}-rate-slider`} type="range" min="1" max="100" step="1" value={rate} onChange={event=>setRate(Number(event.target.value))} className="mt-2 w-full accent-sky-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"/>
    <div className="mt-2 flex flex-wrap gap-2">{[5,20,50,100].map(preset=><button key={preset} type="button" aria-pressed={rate===preset} onClick={()=>setRate(preset)} className={`rounded-lg border px-3 py-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 ${rate===preset ? "border-sky-600 bg-sky-950/40 text-sky-200" : "border-neutral-600 hover:bg-neutral-800"}`}>{preset} GB/day</button>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[
      {label:"Estimated effective history",value:`${format(effective)} days`},
      {label:"Estimated replicated data",value:`${format(retained*partitions*rf/1000)} TB`},
      {label:"Size-only history estimate",value:`${format(sizeDays)} days`},
      {label:"Retained data per partition",value:`${format(retained)} GB`},
    ].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    <p className="mt-3 text-sm leading-6 text-sky-200">Limiting policy: <output aria-label="Limiting retention policy" aria-live="polite" className="font-semibold">{policy}</output></p>
    <div className="mt-4 space-y-3">{[{key:"configured",label:"Configured time limit",value:days},{key:"effective",label:"Estimated effective history",value:effective}].map(bar=><div key={bar.key}><p className="mb-1 flex flex-wrap justify-between gap-2 text-xs leading-5"><span>{bar.label}</span><span>{format(bar.value)} days</span></p><div className="h-3 overflow-hidden rounded-full bg-neutral-800"><div data-retention-history-bar={bar.key} data-retention-history-days={bar.value} style={{width:`${100*bar.value/days}%`}} className={`h-full rounded-full ${bar.key==="configured" ? "bg-sky-600" : "bg-emerald-500"}`}/></div></div>)}</div>
    <button type="button" onClick={()=>{setRate(20);setDays(7);setLimit(100);setPartitions(10);setRf(3);}} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset effective retention example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Effective days ≈ min(time limit, size limit ÷ daily ingestion). Replica TB ≈ rate × effective days × partitions × RF ÷ 1,000. Assumes full steady-state history, positive stored rates, two finite limits, and no compaction. Excludes segment granularity, indexes, headroom, skew, cleanup delays, and tiered-storage placement. Display bounds are not Kafka limits. See <a href="https://kafka.apache.org/41/configuration/topic-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka retention settings</a>.</figcaption>
  </figure>;
}
