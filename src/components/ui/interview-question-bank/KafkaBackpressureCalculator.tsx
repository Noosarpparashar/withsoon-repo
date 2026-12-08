"use client";

import { useId, useState } from "react";

const number = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

export default function KafkaBackpressureCalculator() {
  const id = useId();
  const [production, setProduction] = useState(100000);
  const [processing, setProcessing] = useState(60000);
  const [backlog, setBacklog] = useState(10000000);
  const difference = production - processing;
  const growth = Math.max(0, difference);
  const recovery = backlog === 0 ? "0 seconds" : difference < 0 ? `${number(backlog / -difference)} seconds` : "Cannot catch up";
  const controls = [
    { label: "Production rate (records/second)", value: production, set: setProduction, max: 10000000 },
    { label: "Durable processing rate (records/second)", value: processing, set: setProcessing, max: 10000000 },
    { label: "Existing backlog (records)", value: backlog, set: setBacklog, max: 1000000000000 },
  ];
  return <figure aria-label="Interactive constant-rate Kafka backlog recovery calculator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Can processing clear the backlog?</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">Logical records · constant rates · durable processing, not just polling</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-3">{controls.map((control, index) => <div key={control.label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3">
      <label htmlFor={`${id}-${index}`} className="block text-xs font-semibold leading-5 text-sky-200">{control.label}</label>
      <input id={`${id}-${index}`} type="number" min={0} max={control.max} step={1} value={control.value} onChange={event => {
        const next = event.target.valueAsNumber;
        if (Number.isFinite(next)) control.set(Math.max(0, Math.min(control.max, Math.trunc(next))));
      }} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" />
    </div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[
      { label: "Backlog growth per second", value: `${number(growth)} records` },
      { label: "Backlog growth per hour", value: `${number(growth * 3600)} records` },
      { label: "Spare processing capacity", value: `${number(Math.max(0, -difference))} records/second` },
      { label: "Estimated recovery time", value: recovery },
    ].map(metric => <div key={metric.label} className="min-w-0 rounded-xl border border-neutral-700 p-3"><dt className="text-xs leading-5 text-neutral-400">{metric.label}</dt><dd className="mt-2 break-words text-lg font-semibold leading-7 text-white"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    <p role="status" className="mt-3 rounded-lg border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{difference > 0 ? "Backlog grows while production exceeds durable processing. A zero starting backlog will not stay empty." : difference === 0 ? backlog > 0 ? "Equal rates leave the existing backlog unchanged." : "No backlog in this steady-state model." : backlog > 0 ? "Spare processing capacity drains retained backlog; the estimate assumes these rates persist." : "No current backlog. Spare capacity can absorb additional work."}</p>
    <button type="button" onClick={() => { setProduction(100000); setProcessing(60000); setBacklog(10000000); }} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset backlog example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Arithmetic illustration, not live telemetry or a retention guarantee. Recovery = backlog / (processing − production) when the denominator is positive. Inputs are non-negative integers with display limits; Kafka offset gaps and changing rates need separate treatment. See <a href="https://kafka.apache.org/41/operations/monitoring/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka lag metrics and their scope</a>.</figcaption>
  </figure>;
}
