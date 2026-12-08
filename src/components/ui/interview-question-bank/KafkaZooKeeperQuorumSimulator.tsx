"use client";

import {useId,useState} from "react";

export default function KafkaZooKeeperQuorumSimulator() {
  const id=useId();
  const [voters,setVoters]=useState(3);
  const [failed,setFailed]=useState(0);
  const quorum=Math.floor(voters/2)+1;
  const available=voters-failed;
  const healthy=available>=quorum;
  return <figure aria-label="Interactive ZooKeeper voting quorum calculator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="mb-2 text-sm font-semibold text-white">Voting majority and failure tolerance</p><p className="mb-4 text-xs leading-5 text-neutral-400">Standard equally weighted majority · observers excluded · available voters assumed mutually connected and healthy</p>
    <div className="grid gap-3 sm:grid-cols-2">{[{key:"voters",label:"Voting servers",value:voters,min:1,max:9,set:(next:number)=>{setVoters(next);setFailed(previous=>Math.min(previous,next));}},{key:"failed",label:"Unavailable voting servers",value:failed,min:0,max:voters,set:setFailed}].map(field=><div key={field.key} className="min-w-0"><label htmlFor={`${id}-${field.key}`} className="mb-2 block text-xs leading-5 text-neutral-300">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={field.min} max={field.max} step="1" value={field.value} onChange={event=>field.set(Math.max(field.min,Math.min(field.max,Math.floor(Number(event.target.value)||0))))} className="w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-sm text-white focus-visible:outline-2 focus-visible:outline-sky-300"/></div>)}</div>
    <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">{Array.from({length:voters},(_,index)=><div key={index} data-zk-voter={index+1} data-zk-voter-available={index<available} className={`min-w-0 rounded-xl border p-3 ${index<available ? "border-emerald-800 bg-emerald-950/20" : "border-red-900 bg-red-950/20"}`}><p className="text-sm font-semibold text-white">Voter {index+1}</p><p className="mt-2 text-xs text-neutral-300">{index<available ? "Available" : "Unavailable"}</p></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid grid-cols-2 gap-3">{[{label:"Required quorum",value:String(quorum)},{label:"Available voters",value:String(available)},{label:"Failures tolerated",value:String(voters-quorum)},{label:"Quorum status",value:healthy ? "Available" : "Lost"}].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-neutral-700 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 text-xl font-semibold text-white"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    <p role="status" className={`mt-3 rounded-lg border p-3 text-sm leading-6 ${healthy ? "border-emerald-800 text-emerald-200" : "border-amber-800 text-amber-200"}`}>{healthy ? `${available} available voters meet the required majority of ${quorum}.` : `${available} available voters cannot meet quorum ${quorum}; normal coordination updates cannot proceed.`}</p>
    <button type="button" onClick={()=>{setVoters(3);setFailed(0);}} className="mt-3 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset ZooKeeper quorum example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Arithmetic model, not a ZooKeeper deployment or leader-election simulation. Quorum = floor(voters / 2) + 1; tolerated failures = voters − quorum. It excludes observers, specialized quorum schemes, election delays, session expiry, and disk/network failures beyond the selected count. The nine-voter bound is a display limit, not a ZooKeeper limit. See the <a href="https://zookeeper.apache.org/doc/r3.9.4/zookeeperAdmin.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">ZooKeeper administration guide</a>.</figcaption>
  </figure>;
}
