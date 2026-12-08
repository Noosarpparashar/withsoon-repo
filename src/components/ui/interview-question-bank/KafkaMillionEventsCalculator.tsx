"use client";

import { useId, useState } from "react";

const defaults = { events: 1000000, bytes: 1000, replicas: 3, compression: 3, days: 7, groups: 3 };
const controls = [
  { key: "events", label: "Incoming events per second", min: 1, max: 10000000, step: 1000, integer: true },
  { key: "bytes", label: "Average raw event size (bytes)", min: 1, max: 1000000, step: 1, integer: true },
  { key: "replicas", label: "Replication factor", min: 1, max: 3, step: 1, integer: true },
  { key: "compression", label: "Effective compression ratio (raw / stored)", min: 1, max: 20, step: 0.1, integer: false },
  { key: "days", label: "Local retention (days)", min: 0.1, max: 3650, step: 0.1, integer: false },
  { key: "groups", label: "Full-stream consumer groups", min: 0, max: 64, step: 1, integer: true },
] as const;
const format = (value: number, fixed = false) => value.toLocaleString("en-US", { minimumFractionDigits: fixed ? 2 : 0, maximumFractionDigits: 2 });
// Avoid adding a broker solely because binary floating-point arithmetic nudges an integer boundary.
const ceil = (value: number) => Math.ceil(value - Number.EPSILON * Math.abs(value) * 2);

export default function KafkaMillionEventsCalculator() {
  const id = useId();
  const [values, setValues] = useState(defaults);
  const rawMB = values.events * values.bytes / 1000000;
  const rawWrites = rawMB * values.replicas;
  const storedWrites = rawWrites / values.compression;
  const diskTB = storedWrites * 86400 * values.days / 1000000 / 0.7;
  const activeWriteBrokers = ceil(rawWrites / 105);
  const zoneWriteBrokers = ceil(ceil(activeWriteBrokers / (2 / 3)) / 3) * 3;
  const storageBrokers = ceil(diskTB / 24);
  const brokers = ceil(Math.max(3, zoneWriteBrokers, storageBrokers) / 3) * 3;
  const partitions = ceil(Math.max(ceil(rawMB / 10), ceil(values.events / 2500)) * 1.5);
  const metrics = [
    { label: "Raw ingestion", value: `${format(rawMB)} MB/s` },
    { label: "Modeled compressed replica appends", value: `${format(storedWrites)} MB/s` },
    { label: "Conservative raw replica-write budget", value: `${format(rawWrites)} MB/s` },
    { label: "Estimated logical partitions", value: format(partitions) },
    { label: "Estimated data brokers", value: format(brokers) },
    { label: "Required provisioned local disk", value: `${format(diskTB, true)} TB` },
    { label: "Nominal disk on selected brokers", value: `${format(brokers * 24, true)} TB` },
    { label: "Full-stream consumer transfer", value: `${format(rawMB * values.groups / values.compression)} MB/s` },
    { label: "Cluster broker ingress", value: `${format(storedWrites)} MB/s` },
    { label: "Cluster broker egress", value: `${format(rawMB * (values.replicas - 1 + values.groups) / values.compression)} MB/s` },
  ];
  return <figure aria-label="Interactive illustrative Kafka million-event capacity model with separate raw write and compressed storage estimates" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Estimate several constraints, then take the binding broker count</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">Decimal MB/TB · no live benchmark · model limits are not Kafka limits</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{controls.map(control => <div key={control.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-${control.key}`} className="block text-xs font-semibold leading-5 text-sky-200">{control.label}</label><input id={`${id}-${control.key}`} type="number" min={control.min} max={control.max} step={control.step} value={values[control.key]} onChange={event => {
      const next = event.target.valueAsNumber;
      if (Number.isFinite(next)) setValues(previous => ({ ...previous, [control.key]: Math.max(control.min, Math.min(control.max, control.integer ? Math.trunc(next) : next)) }));
    }} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" /></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{metrics.map(metric => <div key={metric.label} className="min-w-0 rounded-xl border border-neutral-700 p-3"><dt className="text-xs leading-5 text-neutral-400">{metric.label}</dt><dd className="mt-2 break-words text-lg font-semibold leading-7 text-white"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    <p data-million-write-brokers={zoneWriteBrokers} data-million-storage-brokers={storageBrokers} data-million-selected-brokers={brokers} aria-live="polite" className="mt-3 rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-xs leading-5 text-sky-200">Write/zone model: {format(zoneWriteBrokers)} brokers. Storage model: {format(storageBrokers)}. Select the larger with at least three data brokers, rounded to a multiple of three.</p>
    <p role="status" className="mt-3 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{values.replicas === 1 ? "RF1 cannot meet the example's fixed minimum ISR of 2, even before a failure. The reduced resource estimate is not an available acks=all design." : values.replicas === 2 ? "RF2 with minimum ISR 2 loses write availability when a required copy is unavailable. It does not inherit the proposed RF3 zone-survival behavior." : "RF3 and minimum ISR 2 still require valid placement, healthy ISR, controller quorum, and surviving capacity. This arithmetic does not prove an availability SLA."}</p>
    <button type="button" onClick={() => setValues(defaults)} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset million-event assumptions</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Fixed hypothetical inputs: 150 MB/s write rate/broker × 70% = 105 MB/s; 24 TB/broker; 70% disk utilization; equal three-zone layout with one-zone write-budget margin; 10 raw-equivalent MB/s/partition; 2,500 events/s/task; 50% partition margin. Compression is applied to storage and transfer, not the conservative raw-write sizing bound. Full-stream groups share the same assumed compression. CPU, skew, TLS, overhead, peak admission, rebuilds, and remote storage need separate tests. See <a href="https://kafka.apache.org/44/operations/hardware-and-os/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka hardware planning</a>.</figcaption>
  </figure>;
}
