"use client";

import { useId, useState } from "react";

const events = [{ id: "E1", at: 100 }, { id: "E2", at: 300 }, { id: "E3", at: 900 }, { id: "E4", at: 1100 }, { id: "E5", at: 1400 }, { id: "E6", at: 1900 }];

export default function StreamEngineExecutionTimeline() {
  const id = useId();
  const [interval, setInterval] = useState(1000);
  const batches = [...new Set(events.map(event => Math.ceil(event.at / interval) * interval))].map(boundary => ({ boundary, events: events.filter(event => Math.ceil(event.at / interval) * interval === boundary) }));
  const maximumWait = Math.max(...events.map(event => Math.ceil(event.at / interval) * interval - event.at));
  return <figure aria-label="Interactive arrival-time illustration comparing record-oriented processing with a scheduled Spark micro-batch boundary" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Six arrivals, different admission schedules</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">Synthetic arrival times from a common start · not event-time windows or benchmark results</p>
    <label htmlFor={id} className="mt-4 block text-xs font-semibold text-sky-200">Illustrative micro-batch interval</label>
    <select id={id} value={interval} onChange={event => { const next = Number(event.target.value); if ([500, 1000, 2000].includes(next)) setInterval(next); }} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"><option value={500}>500 milliseconds</option><option value={1000}>1 second</option><option value={2000}>2 seconds</option></select>
    <div className="mt-4 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">Record-oriented model: no required micro-batch boundary</p><ol className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">{events.map(event => <li key={event.id} data-engine-arrival={event.id} data-engine-arrival-ms={event.at} className="min-w-0 rounded-lg border border-neutral-600 p-2 text-center"><p className="text-xs font-semibold text-white">{event.id}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{event.at} ms</p></li>)}</ol><p className="mt-3 text-xs leading-5 text-neutral-300">Kafka Streams and Flink do not wait for the illustrated Spark trigger. Their own buffering and processing costs still apply.</p></div>
    <div aria-live="polite" className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><p className="text-sm font-semibold text-emerald-200">Micro-batch boundary model</p><ol className="mt-3 space-y-2">{batches.map(batch => <li key={batch.boundary} data-engine-batch-boundary={batch.boundary} className="min-w-0 rounded-lg border border-neutral-600 p-3"><p className="text-xs font-semibold text-white">Boundary {batch.boundary} ms</p><div className="mt-2 flex flex-wrap gap-2">{batch.events.map(event => <span key={event.id} data-engine-batch-event={event.id} className="rounded border border-emerald-800 px-2 py-1 text-xs text-emerald-200">{event.id}</span>)}</div></li>)}</ol><p className="mt-3 text-xs leading-5 text-neutral-300">Largest modeled wait until a boundary: <output aria-label="Modeled maximum boundary wait" className="font-semibold text-white">{maximumWait} ms</output></p></div>
    <button type="button" onClick={() => setInterval(1000)} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset execution timeline</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Assumes ideal boundaries from time zero and no scheduling/processing delay. Boundary wait is not output latency, commit time, or p99. Real batches can overrun their trigger. Spark also has other modes. See <a href="https://spark.apache.org/docs/4.3.0/streaming/apis-on-dataframes-and-datasets.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">Spark triggers</a> and <a href="https://spark.apache.org/docs/4.3.0/streaming/real-time-mode.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">Real-time Mode and its limits</a>.</figcaption>
  </figure>;
}
