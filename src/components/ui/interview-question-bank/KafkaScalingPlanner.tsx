"use client";

import { useId, useState } from "react";

export default function KafkaScalingPlanner() {
  const id=useId();
  const [brokers,setBrokers]=useState(8);
  const [partitions,setPartitions]=useState(40);
  const [rf,setRf]=useState(3);
  const [disk,setDisk]=useState(8);
  const [writes,setWrites]=useState(150);
  const [perPartition,setPerPartition]=useState(10);
  const [days,setDays]=useState(7);
  const [utilization,setUtilization]=useState(70);
  const valid=rf<=brokers;
  const loads=Array.from({length:brokers},()=>0);
  if(valid) for(let partition=0;partition<partitions;partition++) for(let copy=0;copy<rf;copy++) loads[(partition+copy)%brokers]++;
  const busiest=Math.max(...loads);
  const fraction=utilization/100;
  const logicalTB=valid ? disk*fraction*partitions/busiest : 0;
  const constraints=[
    {label:"Broker write capacity",value:valid ? writes*fraction*partitions/busiest : 0},
    {label:"Partition capacity",value:partitions*perPartition},
    {label:"Storage and retention",value:logicalTB*1000000/(86400*days)},
  ];
  const ceiling=valid ? Math.min(...constraints.map(c=>c.value)) : 0;
  const bottlenecks=constraints.filter(c=>Math.abs(c.value-ceiling)<=Math.max(1,ceiling)*1e-9).map(c=>c.label);
  const chartMax=Math.max(...constraints.map(c=>c.value));
  const controls=[
    {label:"Number of brokers",value:brokers,min:1,max:64,set:setBrokers},
    {label:"Logical partitions",value:partitions,min:1,max:192,set:setPartitions},
    {label:"Replication factor",value:rf,min:1,max:8,set:setRf},
    {label:"Disk per broker (TB)",value:disk,min:1,max:1000,set:setDisk},
    {label:"Disk write capacity per broker (MB/s)",value:writes,min:1,max:100000,set:setWrites},
    {label:"Benchmarked throughput per partition (MB/s)",value:perPartition,min:1,max:100000,set:setPerPartition},
    {label:"Retention period (days)",value:days,min:1,max:3650,set:setDays},
    {label:"Target resource utilization (%)",value:utilization,min:1,max:95,set:setUtilization},
  ];
  return <figure aria-label="Kafka joint throughput and storage capacity planner" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Explore which modeled constraint limits ingestion</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{controls.map((control,index)=><div key={control.label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/25 p-3"><label htmlFor={`${id}-${index}`} className="block text-sm font-semibold text-sky-200">{control.label}</label><input id={`${id}-${index}`} type="number" min={control.min} max={control.max} step={1} value={control.value} onChange={event=>{const next=event.target.valueAsNumber;if(Number.isFinite(next))control.set(Math.max(control.min,Math.min(control.max,Math.trunc(next))));}} className="mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"/></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[
      {label:"Raw disk capacity",value:`${(brokers*disk).toLocaleString("en-US")} TB`},
      {label:"Usable logical storage",value:valid ? `${logicalTB.toFixed(2)} TB` : "—"},
      {label:"Total partition replicas",value:valid ? String(partitions*rf) : "—"},
      {label:"Average replicas per broker",value:valid ? (partitions*rf/brokers).toFixed(1) : "—"},
    ].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-neutral-700 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 text-xl font-semibold text-white"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    {!valid ? <p role="alert" className="mt-4 rounded-xl border border-red-800 bg-red-950/25 p-3 text-sm leading-6 text-red-200">Replication factor {rf} exceeds {brokers} brokers. No feasible capacity estimate is shown: each partition needs distinct brokers for its copies.</p> : <div aria-live="polite" className="mt-4 space-y-4"><p className="text-sm font-semibold text-white">Throughput constraints</p>{constraints.map(constraint=><div key={constraint.label}><div className="mb-2 flex flex-wrap justify-between gap-2 text-sm"><span>{constraint.label}</span><output aria-label={constraint.label} className="font-mono text-sky-200">{constraint.value.toFixed(1)} MB/s</output></div><div aria-hidden="true" className="h-5 rounded bg-neutral-800"><div className="h-full rounded bg-sky-400/70" style={{width:`${constraint.value/chartMax*100}%`}}/></div></div>)}<div className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><p className="text-xs text-neutral-300">Modeled ingestion ceiling</p><p className="mt-2 text-2xl font-semibold text-emerald-200"><output aria-label="Modeled ingestion ceiling">{ceiling.toFixed(2)} MB/s</output></p><p className="mt-2 text-sm"><output aria-label="Daily logical ingestion">{(ceiling*86400/1000000).toFixed(2)} TB/day</output></p><p className="mt-3 text-sm text-amber-200">Primary bottleneck: <output aria-label="Primary bottleneck">{bottlenecks.join(" + ")}</output></p></div><p className="text-xs leading-5 text-neutral-400">Modeled placement uses {loads.filter(load=>load>0).length} of {brokers} brokers; busiest broker holds {busiest} replicas. Equal logical partitions are assumed.</p></div>}
    <button type="button" onClick={()=>{setBrokers(8);setPartitions(40);setRf(3);setDisk(8);setWrites(150);setPerPartition(10);setDays(7);setUtilization(70);}} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset joint capacity example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Arithmetic ceiling, not measured sustainable throughput. Decimal MB/TB, constant equal traffic, identical brokers, no extra compression or tiered storage. Cyclic leader/follower placement determines the busiest replica count M. Logical storage = disk × utilization × partitions/M; write limit = write budget × utilization × partitions/M; retention limit = logical TB × 1,000,000/(86,400 × days). Partition limit uses the supplied benchmark at its intended operating point. Minimum of the three limits excludes CPU, network, consumers, protocol/index overhead, skew, and failure/recovery loads. Display bounds are not Kafka limits. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className="text-sky-300 underline">placement and expansion</a> and <a href="https://kafka.apache.org/41/configuration/topic-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">retention policy</a>.</figcaption>
  </figure>;
}
