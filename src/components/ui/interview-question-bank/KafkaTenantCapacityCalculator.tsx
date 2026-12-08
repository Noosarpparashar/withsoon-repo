"use client";

import { useId, useState } from "react";

const defaults = { tenants: 100, rate: 2, days: 7, replicas: 3, peak: 3, utilization: 70 };
const controls = [
  { key: "tenants", label: "Number of tenants", min: 0, max: 100000, step: 1, integer: true },
  { key: "rate", label: "Average ingestion per tenant (MB/s)", min: 0, max: 100000, step: 0.1, integer: false },
  { key: "days", label: "Retention (days)", min: 0, max: 3650, step: 0.1, integer: false },
  { key: "replicas", label: "Replication factor", min: 1, max: 10, step: 1, integer: true },
  { key: "peak", label: "Peak traffic multiplier", min: 1, max: 100, step: 0.1, integer: false },
  { key: "utilization", label: "Target disk utilization (%)", min: 1, max: 100, step: 1, integer: false },
] as const;
const format = (value: number, fixed = false) => value.toLocaleString("en-US", { minimumFractionDigits: fixed ? 2 : 0, maximumFractionDigits: 2 });

export default function KafkaTenantCapacityCalculator() {
  const id = useId();
  const [values, setValues] = useState(defaults);
  const average = values.tenants * values.rate;
  const retainedTB = average * 86400 * values.days * values.replicas / 1000000;
  const metrics = [
    { label: "Average ingestion", value: `${format(average)} MB/s` },
    { label: "Average aggregate replica writes", value: `${format(average * values.replicas)} MB/s` },
    { label: "Peak ingestion", value: `${format(average * values.peak)} MB/s` },
    { label: "Peak aggregate replica writes", value: `${format(average * values.peak * values.replicas)} MB/s` },
    { label: "Estimated retained replicated data", value: `${format(retainedTB, true)} TB` },
    { label: "Estimated provisioned disk", value: `${format(retainedTB / (values.utilization / 100), true)} TB` },
  ];
  return <figure aria-label="Interactive multi-tenant Kafka capacity arithmetic calculator using decimal MB and TB" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Estimate throughput and retained data separately</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">Decimal units: 1 MB = 1,000,000 bytes · 1 TB = 1,000,000 MB</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{controls.map(control => <div key={control.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3">
      <label htmlFor={`${id}-${control.key}`} className="block text-xs font-semibold leading-5 text-sky-200">{control.label}</label>
      <input id={`${id}-${control.key}`} type="number" min={control.min} max={control.max} step={control.step} value={values[control.key]} onChange={event => {
        const next = event.target.valueAsNumber;
        if (Number.isFinite(next)) setValues(previous => ({ ...previous, [control.key]: Math.max(control.min, Math.min(control.max, control.integer ? Math.trunc(next) : next)) }));
      }} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" />
    </div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{metrics.map(metric => <div key={metric.label} className="min-w-0 rounded-xl border border-neutral-700 p-3"><dt className="text-xs leading-5 text-neutral-400">{metric.label}</dt><dd className="mt-2 break-words text-lg font-semibold leading-7 text-white"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    <p className="mt-3 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Retention uses average traffic. The peak multiplier changes throughput estimates, not storage here. Replica writes are not total network traffic or a guaranteed broker capacity.</p>
    <button type="button" onClick={() => setValues(defaults)} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset tenant capacity example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Arithmetic illustration, not live sizing or a capacity reservation. Data = average MB/s × 86,400 × days × replicas / 1,000,000 TB. Disk = data / utilization fraction. Overhead, compression changes, fan-out, skew, and recovery need separate models and load tests. Control ranges are display limits, not Kafka limits. See <a href="https://kafka.apache.org/44/operations/multi-tenancy/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka multi-tenancy planning</a>.</figcaption>
  </figure>;
}
