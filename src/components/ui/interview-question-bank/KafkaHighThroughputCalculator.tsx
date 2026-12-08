"use client";

import {useId,useState} from "react";

export default function KafkaHighThroughputCalculator() {
  const id=useId();
  const [rate,setRate]=useState(1000);
  const [brokers,setBrokers]=useState(5);
  const [rf,setRf]=useState(3);
  const [groups,setGroups]=useState(1);
  const [days,setDays]=useState(7);
  const valid=rf<=brokers;
  const writes=rate*rf;
  const ingress=writes/brokers;
  const egress=rate*(rf-1+groups)/brokers;
  const storage=rate*86400*days*rf/1000000;
  const controls=[{label:"Producer throughput (MB/s)",value:rate,min:0,max:1000000,set:setRate},{label:"Number of brokers",value:brokers,min:1,max:128,set:setBrokers},{label:"Replication factor",value:rf,min:1,max:8,set:setRf},{label:"Full-stream consumer groups",value:groups,min:0,max:64,set:setGroups},{label:"Retention period (days)",value:days,min:1,max:3650,set:setDays}];
  const number=(value:number,decimals:number)=>value.toLocaleString("en-US",{minimumFractionDigits:decimals,maximumFractionDigits:decimals});
  return <figure aria-label="High throughput Kafka broker load calculator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Estimate replica writes, directional network load, and retention</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{controls.map((control,index)=><div key={control.label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/25 p-3"><label htmlFor={`${id}-${index}`} className="block text-sm font-semibold text-sky-200">{control.label}</label><input id={`${id}-${index}`} type="number" min={control.min} max={control.max} step={1} value={control.value} onChange={event=>{const next=event.target.valueAsNumber;if(Number.isFinite(next))control.set(Math.max(control.min,Math.min(control.max,Math.trunc(next))));}} className="mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"/></div>)}</div>
    {!valid && <p role="alert" className="mt-4 rounded-xl border border-red-800 bg-red-950/25 p-3 text-sm leading-6 text-red-200">Replication factor {rf} exceeds {brokers} brokers. No feasible placement estimate is shown; each partition's copies require distinct eligible brokers.</p>}
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[
      {label:"Broker log writes",value:`${number(writes/brokers,0)} MB/s`},
      {label:"Cluster log writes",value:`${number(writes,0)} MB/s`},
      {label:"Broker network ingress",value:`${number(ingress*8/1000,2)} Gbps`},
      {label:"Broker network egress",value:`${number(egress*8/1000,2)} Gbps`},
      {label:"Total replicated storage",value:`${number(storage,1)} TB`},
      {label:"Replica storage per broker",value:`${number(storage/brokers,1)} TB`},
    ].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={metric.label}>{valid ? metric.value : "—"}</output></dd></div>)}</dl>
    <button type="button" onClick={()=>{setRate(1000);setBrokers(5);setRf(3);setGroups(1);setDays(7);}} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset high throughput example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Ideal per-broker averages, not peak broker load or a capacity guarantee. Assumes enough evenly busy partitions, balanced replicas/readers, sustained encoded record-byte throughput with no further compression change, and full-stream readers. Log writes = T × RF; ingress = T × RF/B; egress = T × (RF − 1 + groups)/B; storage = T × 86,400 × days × RF. Decimal MB/TB; Gbps = MB/s × 8/1,000. Excludes protocol, metadata, indexes, transactions, retries, recovery, headroom, and tiered-storage effects. No inference of physical disk-read throughput is made. Display bounds are not Kafka limits. See <a href="https://kafka.apache.org/41/operations/monitoring/" target="_blank" rel="noreferrer" className="text-sky-300 underline">client and replication traffic metrics</a>.</figcaption>
  </figure>;
}
