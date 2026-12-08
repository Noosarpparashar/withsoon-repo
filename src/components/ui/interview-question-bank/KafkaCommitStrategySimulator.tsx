"use client";

import { useId, useState } from "react";

type Strategy = "before" | "batch" | "record";
const strategies: {value:Strategy;label:string}[] = [
  {value:"before",label:"Commit before processing the batch"},
  {value:"batch",label:"Commit after processing the entire batch"},
  {value:"record",label:"Commit after each successful record"},
];

export default function KafkaCommitStrategySimulator() {
  const id = useId();
  const [strategy, setStrategy] = useState<Strategy>("batch");
  const [processed, setProcessed] = useState(5);
  const committed = strategy === "before" || (strategy === "batch" && processed === 10) ? 110 : strategy === "record" ? 100 + processed : 100;
  const skipped = Math.max(0, committed - 100 - processed);
  const duplicates = Math.max(0, processed - (committed - 100));
  const states = [
    {label:"Processed and committed",color:"border-emerald-800 bg-emerald-950/25 text-emerald-200"},
    {label:"Processed, uncommitted",color:"border-amber-700 bg-amber-950/30 text-amber-200"},
    {label:"Skipped",color:"border-red-800 bg-red-950/30 text-red-200"},
    {label:"Pending",color:"border-sky-800 bg-sky-950/20 text-sky-200"},
  ];
  return <figure aria-label="Interactive offset commit strategy simulator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="mb-2 text-sm font-semibold text-white">Commit timing and a crash</p><p className="mb-4 text-xs leading-5 text-neutral-400">One partition · retained offsets 100–109 · previous commit 100</p>
    <fieldset className="space-y-2"><legend className="mb-2 text-xs font-semibold text-neutral-300">Offset commit strategy</legend>{strategies.map(option=><label key={option.value} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm leading-6 ${strategy === option.value ? "border-sky-700 bg-sky-950/25" : "border-neutral-700"}`}><input type="radio" name={`${id}-strategy`} value={option.value} checked={strategy === option.value} onChange={()=>setStrategy(option.value)} className="mt-1.5 accent-sky-400"/><span>{option.label}</span></label>)}</fieldset>
    <label htmlFor={`${id}-processed`} className="mb-2 mt-4 block text-xs text-neutral-300">Records processed before crash</label><input id={`${id}-processed`} type="number" min="0" max="10" step="1" value={processed} onChange={event=>setProcessed(Math.max(0,Math.min(10,Math.floor(Number(event.target.value)||0))))} className="w-full rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-sm text-white focus-visible:outline-2 focus-visible:outline-sky-300"/>
    <p className="mb-2 mt-4 text-xs text-neutral-400">Partition records · {processed}/10 processed</p><div className="grid grid-cols-5 gap-2 sm:grid-cols-10">{Array.from({length:10},(_,index)=>{const offset=100+index;const done=index<processed;const state=done ? offset<committed ? 0 : 1 : offset<committed ? 2 : 3;return <div key={offset} data-commit-record={offset} data-commit-record-state={states[state].label} aria-label={`Offset ${offset}: ${states[state].label}`} className={`rounded border py-3 text-center font-mono text-xs ${states[state].color}`}>{offset}</div>;})}</div>
    <div className="mt-3 flex flex-wrap gap-2">{states.map(state=><span key={state.label} className={`rounded border px-2 py-1 text-xs ${state.color}`}>{state.label}</span>)}</div>
    <dl aria-live="polite" className="mt-4 grid grid-cols-2 gap-3">{[{label:"Committed offset",value:committed},{label:"Restart offset",value:committed},{label:"Skipped records",value:skipped},{label:"Potential duplicates",value:duplicates}].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-neutral-700 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 text-xl font-semibold text-white"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    <p role="status" className={`mt-3 rounded-lg border p-3 text-sm leading-6 ${skipped ? "border-red-800 text-red-200" : duplicates ? "border-amber-800 text-amber-200" : "border-emerald-800 text-emerald-200"}`}>{skipped ? `${skipped} unfinished records would be skipped by this saved position.` : duplicates ? `${duplicates} previously processed records may be processed again after restart.` : "No skipped or repeated records at this particular modeled crash point."}</p>
    <button type="button" onClick={()=>{setStrategy("batch");setProcessed(5);}} className="mt-3 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset commit example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">A successful commit is assumed at each strategy's displayed boundary. With ten completed records, the batch commit has also succeeded. Per-record mode crashes after the latest record's commit; crashing between processing and that commit can still duplicate it. Automatic/manual API selection alone does not determine these outcomes. See <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">consumer progress and recovery</a>.</figcaption>
  </figure>;
}
