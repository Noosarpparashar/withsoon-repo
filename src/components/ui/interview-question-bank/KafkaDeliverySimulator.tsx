"use client";

import { useId, useState } from "react";

type Mode = "at-most" | "at-least" | "exactly";
const modes: {value:Mode;label:string;steps:string[]}[] = [
  {value:"at-most",label:"At-most-once",steps:["Read input offset 100","Commit restart position 101","Perform the output effect"]},
  {value:"at-least",label:"At-least-once",steps:["Read input offset 100","Perform a non-idempotent output append","Commit restart position 101"]},
  {value:"exactly",label:"Kafka-to-Kafka exactly-once",steps:["Read input offset 100","Stage output and next offset 101 in a transaction","Commit the Kafka transaction"]},
];

export default function KafkaDeliverySimulator() {
  const id=useId();
  const [mode,setMode]=useState<Mode>("at-least");
  const [step,setStep]=useState(2);
  const selected=modes.find(item=>item.value===mode)!;
  const committed=mode==="at-most" ? step>=2 : step>=3;
  const visibleBefore=mode==="at-least" ? Number(step>=2) : Number(step>=3);
  const replay=Number(!committed);
  const visibleAfter=visibleBefore+replay;
  const attemptedBefore=Number(step>=(mode==="at-most" ? 3 : 2));
  const attempts=attemptedBefore+replay;

  return <figure aria-label="Interactive delivery semantics failure simulator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="mb-2 text-sm font-semibold text-white">One input, a crash, then successful recovery</p><p className="mb-4 text-xs leading-5 text-neutral-400">Retained input offset 100 · previous commit 100 · next position 101</p>
    <fieldset className="space-y-2"><legend className="mb-2 text-xs font-semibold text-neutral-300">Delivery strategy</legend>{modes.map(item=><label key={item.value} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm leading-6 ${mode===item.value ? "border-sky-700 bg-sky-950/25" : "border-neutral-700"}`}><input type="radio" name={`${id}-mode`} checked={mode===item.value} onChange={()=>setMode(item.value)} className="mt-1.5 accent-sky-400"/><span>{item.label}</span></label>)}</fieldset>
    <label htmlFor={`${id}-step`} className="mb-2 mt-4 block text-xs font-semibold text-neutral-300">Crash after completed step</label><select id={`${id}-step`} value={step} onChange={event=>setStep(Number(event.target.value))} className="w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-sm text-white focus-visible:outline-2 focus-visible:outline-sky-300">{[1,2,3].map(value=><option key={value} value={value}>Step {value}</option>)}</select>
    <ol className="mt-4 space-y-2">{selected.steps.map((text,index)=><li key={text} data-delivery-step={index+1} data-step-completed={index<step} className={`rounded-lg border p-3 text-sm leading-6 ${index<step ? "border-sky-800 bg-sky-950/20 text-sky-200" : "border-neutral-700 text-neutral-400"}`}><span className="font-semibold">{index+1}. </span>{text}{index+1===step && <span className="mt-1 block text-xs text-amber-200">Crash here</span>}</li>)}</ol>
    <dl aria-live="polite" className="mt-4 grid grid-cols-2 gap-3">{[{label:"Saved restart offset",value:committed ? 101 : 100},{label:"Visible effects before crash",value:visibleBefore},{label:"Processing attempts after recovery",value:attempts},{label:"Visible effects after recovery",value:visibleAfter}].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-neutral-700 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 text-xl font-semibold text-white"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    <p role="status" className={`mt-3 rounded-lg border p-3 text-sm leading-6 ${visibleAfter===0 ? "border-red-800 text-red-200" : visibleAfter>1 ? "border-amber-800 text-amber-200" : "border-emerald-800 text-emerald-200"}`}>{visibleAfter===0 ? "Input 100 is skipped: the saved position is 101, but no output effect happened." : visibleAfter>1 ? "Input 100 replays and the non-idempotent append repeats: two visible effects." : mode==="exactly" && step===2 ? "The uncommitted transaction is aborted during recovery. Input 100 replays; one output effect is committed." : "After the modeled successful recovery, one output effect is visible."}</p>
    <button type="button" onClick={()=>{setMode("at-least");setStep(2);}} className="mt-3 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset delivery example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Logical model, not a running Kafka client. Each displayed step fully succeeds before the crash; recovery uses the saved position and succeeds under the same strategy. Transactional effects are observed by read_committed consumers. Exactly-once may run processing twice while committing one covered output effect. Ambiguous outcomes, upstream duplicate events, external side effects, and infrastructure loss are outside this model. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka delivery guarantees</a>.</figcaption>
  </figure>;
}
