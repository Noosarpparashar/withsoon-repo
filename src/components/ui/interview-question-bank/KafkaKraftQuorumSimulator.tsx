"use client";

import {useId,useState} from "react";

type Model={size:number;failed:number[];leader:number|null};
const initial:Model={size:3,failed:[],leader:1};
function settle(size:number,failed:number[],previous:number|null):Model {
  const unavailable=failed.filter(id=>id<=size);
  const available=Array.from({length:size},(_,i)=>i+1).filter(id=>!unavailable.includes(id));
  const quorum=Math.floor(size/2)+1;
  const leader=available.length<quorum ? null : previous && available.includes(previous) ? previous : available[0];
  return {size,failed:unavailable,leader};
}

export default function KafkaKraftQuorumSimulator() {
  const id=useId();
  const [model,setModel]=useState<Model>(initial);
  const quorum=Math.floor(model.size/2)+1;
  const available=model.size-model.failed.length;
  const canCommit=available>=quorum;
  return <figure aria-label="Interactive KRaft controller quorum and failure model" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="mb-2 text-sm font-semibold text-white">Controller failures and metadata-commit availability</p><p className="mb-4 text-xs leading-5 text-neutral-400">Available voters are assumed connected, caught up, and eligible; any required election is assumed to complete.</p>
    <label htmlFor={id} className="mb-2 block text-xs text-neutral-300">Voting controller count</label><select id={id} value={model.size} onChange={event=>setModel(previous=>settle(Number(event.target.value),previous.failed,previous.leader))} className="w-full rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-sm text-white focus-visible:outline-2 focus-visible:outline-sky-300">{[1,3,5,7].map(size=><option key={size} value={size}>{size} voting controller{size===1 ? "" : "s"}</option>)}</select>
    <div className="mt-4 grid gap-3 sm:grid-cols-3">{Array.from({length:model.size},(_,i)=>i+1).map(controller=>{const failed=model.failed.includes(controller);const active=model.leader===controller;return <button key={controller} type="button" aria-label={`${failed ? "Recover" : "Fail"} Controller ${controller}`} aria-pressed={failed} data-kraft-model-controller={controller} data-kraft-model-state={failed ? "unavailable" : active ? "possible-active" : "available"} onClick={()=>setModel(previous=>settle(previous.size,previous.failed.includes(controller) ? previous.failed.filter(item=>item!==controller) : [...previous.failed,controller],previous.leader))} className={`min-w-0 rounded-xl border p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 ${failed ? "border-red-900 bg-red-950/20" : active ? "border-emerald-800 bg-emerald-950/20" : "border-sky-800 bg-sky-950/20"}`}><p className="text-sm font-semibold text-white">Controller {controller}</p><p className="mt-2 text-xs leading-5">{failed ? "Unavailable · select to recover" : active ? "Possible active controller · select to fail" : "Available voter · select to fail"}</p></button>;})}</div>
    <dl aria-live="polite" className="mt-4 grid grid-cols-2 gap-3">{[{label:"Required majority",value:String(quorum)},{label:"Available controllers",value:String(available)},{label:"Metadata commits",value:canCommit ? "Available" : "Blocked (no majority)"},{label:"Possible committing controller",value:model.leader ? `C${model.leader}` : "None without quorum"}].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-neutral-700 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 text-lg font-semibold text-white"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    <p role="status" className={`mt-3 rounded-lg border p-3 text-sm leading-6 ${canCommit ? "border-emerald-800 text-emerald-200" : "border-amber-800 text-amber-200"}`}>{canCommit ? "A majority is available under this model's assumptions; a possible active controller can commit metadata." : "Without a voting majority, normal new metadata commits cannot proceed. This does not imply every existing broker read/write stops instantly."}</p>
    <button type="button" onClick={()=>setModel(initial)} className="mt-3 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset KRaft quorum example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Settled availability model, not a Raft election implementation. It retains a displayed healthy leader and otherwise picks the first available ID as one illustrative outcome; real voting, log eligibility, and election timing do not follow this ID rule. No majority means no displayed committing leader, even if a real node still believes it leads. Recovery does not force failback to C1. The single-voter option is non-redundant; observers and quorum reconfiguration are excluded. See <a href="https://kafka.apache.org/41/operations/kraft/" target="_blank" rel="noreferrer" className="text-sky-300 underline">KRaft quorum requirements</a>.</figcaption>
  </figure>;
}
