"use client";

import {useId,useState} from "react";

export default function KafkaBrokerCoverageSimulator() {
  const id=useId();
  const [brokers,setBrokers]=useState(5);
  const [partitions,setPartitions]=useState(3);
  const [rf,setRf]=useState(1);
  const valid=rf<=brokers;
  const placements:{broker:number;partition:number;leader:boolean}[]=[];
  if(valid)for(let partition=0;partition<partitions;partition++)for(let copy=0;copy<rf;copy++)placements.push({broker:(partition+copy)%brokers,partition,leader:copy===0});
  const leaderHosts=new Set(placements.filter(copy=>copy.leader).map(copy=>copy.broker)).size;
  const replicaHosts=new Set(placements.map(copy=>copy.broker)).size;
  const controls=[{label:"Number of brokers",value:brokers,max:12,set:setBrokers},{label:"Number of partitions",value:partitions,max:24,set:setPartitions},{label:"Replication factor",value:rf,max:12,set:setRf}];
  return <figure aria-label="Topic leader and replica broker coverage simulator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">One topic: compare leader coverage with replica coverage</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-3">{controls.map((control,index)=><div key={control.label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/25 p-3"><label htmlFor={`${id}-${index}`} className="block text-sm font-semibold text-sky-200">{control.label}</label><input id={`${id}-${index}`} type="number" min={1} max={control.max} step={1} value={control.value} onChange={event=>{const next=event.target.valueAsNumber;if(Number.isFinite(next))control.set(Math.max(1,Math.min(control.max,Math.trunc(next))));}} className="mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"/></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[
      {label:"Brokers hosting leaders",value:valid ? `${leaderHosts}/${brokers}` : "—"},
      {label:"Leader coverage",value:valid ? `${(leaderHosts/brokers*100).toFixed(0)}%` : "—"},
      {label:"Brokers hosting any replica",value:valid ? `${replicaHosts}/${brokers}` : "—"},
      {label:"Total replicas",value:valid ? String(partitions*rf) : "—"},
      {label:"Brokers without this topic's replicas",value:valid ? String(brokers-replicaHosts) : "—"},
      {label:"Max. standard-group partition parallelism",value:String(partitions)},
    ].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 text-xl font-semibold text-emerald-200"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    {!valid ? <p role="alert" className="mt-4 rounded-xl border border-red-800 bg-red-950/25 p-3 text-sm leading-6 text-red-200">Replication factor {rf} exceeds {brokers} brokers. No valid placement is shown; each partition's copies need distinct eligible brokers.</p> : <div aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({length:brokers},(_,broker)=>{
      const copies=placements.filter(copy=>copy.broker===broker);
      return <div key={broker} data-coverage-broker={broker} className="min-w-0 rounded-xl border border-neutral-600 p-3"><p className="mb-3 text-sm font-semibold text-white">Broker {broker+1}</p><div className="space-y-2">{copies.length ? copies.map(copy=><div key={copy.partition} data-coverage-partition={copy.partition} data-coverage-role={copy.leader ? "leader" : "follower"} className={`rounded-lg border p-2 text-sm ${copy.leader ? "border-emerald-800 bg-emerald-950/25 text-emerald-200" : "border-sky-800 bg-sky-950/20 text-sky-200"}`}><p>Partition {copy.partition}</p><p className="mt-1 text-xs">{copy.leader ? "L · Leader" : "F · Follower"}</p></div>) : <p className="text-sm leading-6 text-neutral-400">No replica of this topic</p>}</div></div>;
    })}</div>}
    <button type="button" onClick={()=>{setBrokers(5);setPartitions(3);setRf(1);}} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset broker coverage example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Illustrative cyclic placement: partition P leads on broker P modulo broker count; followers use subsequent distinct brokers. Actual assignment and rack-aware placement can differ. All brokers can serve other topics and cluster roles regardless of this topic's coverage. Standard consumer groups share partitions; share groups and framework task splitting differ. This is not a live reassignment or CPU-utilization measurement. Display bounds are not Kafka limits. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className="text-sky-300 underline">partition distribution</a>.</figcaption>
  </figure>;
}
