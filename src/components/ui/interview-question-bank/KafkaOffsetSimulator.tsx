"use client";

import { useId, useState } from "react";

const initial = { end: 10000, position: 8500, committed: 7500 };
const number = (value: string) => Math.max(0, Math.min(1000000, Math.floor(Number(value) || 0)));
const format = (value: number) => value.toLocaleString("en-US");

export default function KafkaOffsetSimulator() {
  const id = useId();
  const [offsets, setOffsets] = useState(initial);
  const [notice, setNotice] = useState("Change the positions, then compare committing with restarting.");
  const update = (key: keyof typeof initial, raw: string) => {
    const value = number(raw);
    setOffsets(previous => {
      if (key === "end") {
        const position = Math.min(previous.position, value);
        return { end: value, position, committed: Math.min(previous.committed, position) };
      }
      if (key === "position") {
        const position = Math.min(value, previous.end);
        return { ...previous, position, committed: Math.min(previous.committed, position) };
      }
      return { ...previous, committed: Math.min(value, previous.position) };
    });
    setNotice("Positions updated. Returned records are not necessarily successfully processed.");
  };
  const segments = [
    { label: "Before commit", value: offsets.committed, color: "bg-emerald-500" },
    { label: "Returned, uncommitted", value: offsets.position - offsets.committed, color: "bg-amber-400" },
    { label: "Remaining", value: offsets.end - offsets.position, color: "bg-sky-500" },
  ];

  return <figure aria-label="Interactive offset and lag simulator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="mb-2 text-sm font-semibold text-white">Offset positions, lag, and restart</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">One forward-consuming partition: 0 ≤ committed ≤ position ≤ end. All data is retained, contiguous, and fully replicated; no transactional visibility restrictions.</p>
    <div className="grid gap-3 sm:grid-cols-3">{[{key:"end",label:"Log end offset"},{key:"position",label:"Consumer position"},{key:"committed",label:"Committed offset"}].map(field => <div key={field.key} className="min-w-0"><label htmlFor={`${id}-${field.key}`} className="mb-2 block text-xs text-neutral-300">{field.label}</label><input id={`${id}-${field.key}`} type="number" min="0" max={field.key === "end" ? 1000000 : field.key === "position" ? offsets.end : offsets.position} step="1" value={offsets[field.key as keyof typeof initial]} onChange={event=>update(field.key as keyof typeof initial,event.target.value)} className="w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-sm text-white focus-visible:outline-2 focus-visible:outline-sky-300"/></div>)}</div>
    <div aria-hidden="true" className="mt-5 flex h-8 overflow-hidden rounded-lg bg-neutral-800">{segments.map(segment=><div key={segment.label} className={segment.color} style={{width:`${offsets.end ? segment.value / offsets.end * 100 : 0}%`}}/>)}</div>
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs">{segments.map(segment=><span key={segment.label} className="flex items-center gap-2"><span aria-hidden="true" className={`h-2 w-2 rounded-full ${segment.color}`}/>{segment.label}: {format(segment.value)}</span>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[{label:"Committed offset lag",value:offsets.end-offsets.committed},{label:"Consumer position lag",value:offsets.end-offsets.position},{label:"Uncommitted offset distance",value:offsets.position-offsets.committed},{label:"Resume offset after failure",value:offsets.committed}].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 text-xl font-semibold text-emerald-200"><output aria-label={metric.label}>{format(metric.value)}</output></dd></div>)}</dl>
    <p className="mt-4 text-xs leading-5 text-amber-200">Commit only after processing is complete. The simulated commit below assumes all records returned before the current position have finished successfully.</p>
    <div className="mt-3 flex flex-wrap gap-3">{[{label:"Commit current position",action:()=>{setOffsets(previous=>({...previous,committed:previous.position}));setNotice("Simulated commit saved the current position. This assumes business processing completed first.");}},{label:"Simulate restart",action:()=>{setOffsets(previous=>({...previous,position:previous.committed}));setNotice("Restart restored the committed position. Previously returned, uncommitted records can be returned again.");}},{label:"Reset offset example",action:()=>{setOffsets(initial);setNotice("Reset to end 10,000, position 8,500, committed 7,500.");}}].map(button=><button key={button.label} type="button" onClick={button.action} className="rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">{button.label}</button>)}</div>
    <p role="status" className="mt-3 text-xs leading-5 text-neutral-300">{notice}</p>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Arithmetic model, not a live consumer or processing-completion tracker. Controls clamp to valid positions within this simplified forward flow; real consumers can seek backward independently of commits. Offset distance need not equal message count outside these assumptions. The 1,000,000 limit is for this display. See <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka consumer positions and commits</a>.</figcaption>
  </figure>;
}
