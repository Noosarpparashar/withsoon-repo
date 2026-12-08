"use client";

import { useId, useState } from "react";

const defaults = { incoming: 1000, days: 3, replication: 3, compression: 1, peak: 2, groups: 2, partition: 5 };
type Inputs = typeof defaults;
const fields: { key: Exclude<keyof Inputs, "incoming">; label: string; min: number; max: number; step: number; integer?: boolean }[] = [
  { key: "days", label: "Local retention (days)", min: 1, max: 30, step: 1, integer: true },
  { key: "replication", label: "Replication factor", min: 2, max: 4, step: 1, integer: true },
  { key: "compression", label: "Measured compression ratio (raw / stored)", min: 1, max: 8, step: 0.1 },
  { key: "peak", label: "Peak traffic multiplier", min: 1, max: 4, step: 0.1 },
  { key: "groups", label: "Full-stream consumer groups", min: 0, max: 8, step: 1, integer: true },
  { key: "partition", label: "Tested raw throughput per partition (MB/s)", min: 0.1, max: 100, step: 0.1 },
];
const ceil = (value: number) => Math.ceil(value - Number.EPSILON * Math.abs(value) * 2);
const roundThree = (value: number) => ceil(value / 3) * 3;
const format = (value: number, digits = 0) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export default function KafkaGigabyteCapacityCalculator() {
  const id = useId();
  const [inputs, setInputs] = useState<Inputs>(defaults);
  const encoded = inputs.incoming / inputs.compression;
  const peak = encoded * inputs.peak;
  const writes = peak * inputs.replication;
  const egress = peak * (inputs.replication - 1 + inputs.groups);
  const writeBound = ceil(writes / 280);
  const ingressBound = ceil(writes / 350);
  const egressBound = ceil(egress / 350);
  const throughputBound = Math.max(writeBound, ingressBound, egressBound);
  const zoneBound = roundThree(ceil(throughputBound / (2 / 3)));
  const replicated = encoded * 86400 * inputs.days * inputs.replication / 1000000;
  const provisioned = replicated / 0.7;
  const storageBound = ceil(provisioned / 32);
  const brokers = roundThree(Math.max(3, inputs.replication, zoneBound, storageBound));
  const survivorDisk = brokers * 2 / 3 * 32;
  const partitions = ceil(inputs.incoming * inputs.peak / (inputs.partition * 0.7));
  const metrics = [
    ["Minimum required partitions", format(partitions)],
    ["Optional next-100 partition candidate", format(ceil(partitions / 100) * 100)],
    ["Estimated data brokers", format(brokers)],
    ["Required local disk at 70%", `${format(provisioned, 1)} TB`],
    ["Replicated retained data", `${format(replicated, 1)} TB`],
    ["Allocated nominal local disk", `${format(brokers * 32, 1)} TB`],
    ["Peak replica log appends", `${format(writes / 1000, 2)} GB/s`],
    ["Daily raw input", `${format(inputs.incoming * 86400 / 1000000, 1)} TB`],
    ["Peak broker network egress", `${format(egress / 1000, 2)} GB/s`],
    ["Peak broker network ingress", `${format(writes / 1000, 2)} GB/s`],
    ["Nominal disk after one-zone loss", `${format(survivorDisk, 1)} TB`],
  ];
  return <figure aria-label="Kafka one gigabyte per second capacity planning calculator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Size throughput and retention separately</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">Three AZs · 32 TB/broker · 70% resource targets · hypothetical tested capacities</p>
    <div className="mt-4 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-incoming`} className="block text-sm font-semibold text-sky-200">Average incoming raw data (MB/s)</label><p className="mt-2 text-lg font-semibold text-white"><output aria-label="Incoming raw rate">{format(inputs.incoming)} MB/s</output></p><input id={`${id}-incoming`} type="range" min={100} max={5000} step={100} value={inputs.incoming} onChange={event => setInputs(current => ({ ...current, incoming: Number(event.target.value) }))} className="mt-2 w-full accent-sky-400" /><div className="flex justify-between text-xs text-neutral-400"><span>100 MB/s</span><span>5,000 MB/s</span></div></div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{fields.map(field => <div key={field.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-${field.key}`} className="block text-sm font-semibold leading-6 text-sky-200">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={field.min} max={field.max} step={field.step} value={inputs[field.key]} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setInputs(current => ({ ...current, [field.key]: Math.max(field.min, Math.min(field.max, field.integer ? Math.trunc(value) : value)) })); }} className="mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" /></div>)}</div>
    {inputs.replication === 2 && <p role="alert" className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-sm leading-6 text-amber-200">RF2 with minimum ISR 2 cannot keep writing after a replica's AZ is lost. More broker capacity does not fix this availability constraint.</p>}
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{metrics.map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><dt className="text-xs leading-5 text-neutral-300">{label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={label}>{value}</output></dd></div>)}</dl>
    <p data-gigabyte-write-bound={writeBound} data-gigabyte-ingress-bound={ingressBound} data-gigabyte-egress-bound={egressBound} data-gigabyte-zone-bound={zoneBound} data-gigabyte-storage-bound={storageBound} className="mt-4 text-xs leading-5 text-neutral-300">Broker bounds: writes {writeBound}, ingress {ingressBound}, egress {egressBound}; throughput with zone-loss allowance {zoneBound}; healthy storage {storageBound}. Final count rounds the largest constraint up to a three-AZ multiple.</p>
    <p role="status" data-gigabyte-rebuild-disk-fit={survivorDisk >= provisioned} className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{survivorDisk < replicated ? "Survivor disks cannot hold all configured replica copies of the retained data, even before overhead." : survivorDisk < provisioned ? "Survivor disks can hold the modeled configured replica copies only above the 70% storage target." : "Survivor disks fit the modeled configured replica copies at the 70% storage target."} This does not establish replica placement, recovery I/O capacity, or an independent replacement failure domain. Missing replicas may remain unavailable until recovery.</p>
    <button type="button" onClick={() => setInputs(defaults)} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset gigabyte assumptions</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Decimal units. Partition bounds use raw peak bytes and the tested raw per-partition rate ×0.7. Compression affects stored/wire payload here, not raw application processing. Broker budgets: log appends 400×0.7 MB/s; each network direction 500×0.7 MB/s. Preserve modeled full-RF traffic for the conservative zone-throughput check. Storage uses average traffic. CPU, cache misses, mixed physical reads/writes, indexes, other topics, reassignment, and catch-up are excluded. No performance test or Kafka configuration is run. See <a href="https://kafka.apache.org/44/operations/hardware-and-os/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka hardware considerations</a>.</figcaption>
  </figure>;
}
