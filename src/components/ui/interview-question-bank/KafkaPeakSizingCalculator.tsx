"use client";

import { useId, useState } from "react";

const defaults = { average: 1000000, bytes: 1000, peak: 2, replicas: 3, days: 7, compression: 2, groups: 3, disk: 40, partitions: 600 };
const controls = [
  { key: "average", label: "Average events per second", min: 1, max: 10000000, step: 1000, integer: true },
  { key: "bytes", label: "Average raw event size (bytes)", min: 1, max: 1000000, step: 1, integer: true },
  { key: "peak", label: "Peak traffic multiplier", min: 1, max: 20, step: 0.1, integer: false },
  { key: "replicas", label: "Replication factor", min: 1, max: 3, step: 1, integer: true },
  { key: "days", label: "Local retention (days)", min: 0.1, max: 3650, step: 0.1, integer: false },
  { key: "compression", label: "Effective compression ratio (raw / stored)", min: 1, max: 20, step: 0.1, integer: false },
  { key: "groups", label: "Full-stream consumer groups", min: 1, max: 32, step: 1, integer: true },
  { key: "disk", label: "Nominal storage per broker (TB)", min: 1, max: 1000, step: 1, integer: false },
  { key: "partitions", label: "Planned logical partitions", min: 1, max: 100000, step: 1, integer: true },
] as const;
const ceil = (value: number) => Math.ceil(value - Number.EPSILON * Math.abs(value) * 2);
const round = (value: number, multiple: number) => ceil(value / multiple) * multiple;
const format = (value: number, fixed = false) => value.toLocaleString("en-US", { minimumFractionDigits: fixed ? 2 : 0, maximumFractionDigits: 2 });

export default function KafkaPeakSizingCalculator() {
  const id = useId();
  const [values, setValues] = useState(defaults);
  const peakEvents = values.average * values.peak;
  const encodedPeakMB = peakEvents * values.bytes / 1000000 / values.compression;
  const ingress = encodedPeakMB * values.replicas;
  const egress = encodedPeakMB * (values.replicas - 1 + values.groups);
  const activeBrokerBound = Math.max(ceil(ingress / 175), ceil(ingress / 210), ceil(egress / 280));
  const zoneBrokerBound = round(ceil(activeBrokerBound / (2 / 3)), 3);
  const requiredDiskTB = values.average * values.bytes / 1000000 / values.compression * 86400 * values.days * values.replicas / 1000000 / 0.7;
  const storageBound = ceil(requiredDiskTB / values.disk);
  const minimumBrokers = round(Math.max(3, zoneBrokerBound, storageBound), 3);
  const selectedBrokers = minimumBrokers + 3;
  const minimumConsumers = ceil(peakEvents / 7000);
  const survivingConsumers = round(minimumConsumers, 100);
  const consumerWorkers = survivingConsumers * 1.5;
  const minimumProducers = ceil(peakEvents / 35000);
  const producerWorkers = round(minimumProducers, 10) * 1.5;
  const minimumPartitions = Math.max(ceil(encodedPeakMB / 3.5), minimumConsumers);
  const mostPartitions = ceil(values.partitions / survivingConsumers);
  const busyWorkerRate = mostPartitions * peakEvents / values.partitions;
  const fits = values.partitions >= minimumPartitions && busyWorkerRate <= 7000 + 1e-8;
  const metrics = [
    { label: "Candidate data brokers", value: format(selectedBrokers) },
    { label: "Modeled minimum data brokers", value: format(minimumBrokers) },
    { label: "Minimum logical partitions", value: format(minimumPartitions) },
    { label: "Required provisioned local disk", value: `${format(requiredDiskTB, true)} TB` },
    { label: "Nominal allocated broker disk", value: `${format(selectedBrokers * values.disk, true)} TB` },
    { label: "Peak compressed producer input", value: `${format(encodedPeakMB)} MB/s` },
    { label: "Peak broker egress", value: `${format(egress * 8 / 1000, true)} Gbps` },
    { label: "Minimum producer workers at peak", value: format(minimumProducers) },
    { label: "Candidate producer workers", value: format(producerWorkers) },
    { label: "Minimum consumers per group at peak", value: format(minimumConsumers) },
    { label: "Candidate consumers per group", value: format(consumerWorkers) },
    { label: "Consumers per group after one-zone loss", value: format(survivingConsumers) },
    { label: "Total candidate consumer workers", value: format(consumerWorkers * values.groups) },
    { label: "Busiest surviving worker in uniform model", value: `${format(busyWorkerRate)} events/s` },
  ];
  return <figure aria-label="Interactive peak-based Kafka component sizing model with independent broker bounds and an integer partition assignment check" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Peak throughput, average retention, and per-worker assignment</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">Hypothetical benchmark inputs · decimal units · candidate sizing, not deployment approval</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{controls.map(control => <div key={control.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-${control.key}`} className="block text-xs font-semibold leading-5 text-sky-200">{control.label}</label><input id={`${id}-${control.key}`} type="number" min={control.min} max={control.max} step={control.step} value={values[control.key]} onChange={event => {
      const next = event.target.valueAsNumber;
      if (Number.isFinite(next)) setValues(previous => ({ ...previous, [control.key]: Math.max(control.min, Math.min(control.max, control.integer ? Math.trunc(next) : next)) }));
    }} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" /></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{metrics.map(metric => <div key={metric.label} className="min-w-0 rounded-xl border border-neutral-700 p-3"><dt className="text-xs leading-5 text-neutral-400">{metric.label}</dt><dd className="mt-2 break-words text-lg font-semibold leading-7 text-white"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    <p data-peak-zone-bound={zoneBrokerBound} data-peak-storage-bound={storageBound} className="mt-3 rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-xs leading-5 text-sky-200">Throughput/zone bound: {format(zoneBrokerBound)} brokers. Storage bound: {format(storageBound)}. Balance the larger bound across zones, then add one example operating-margin broker per zone.</p>
    <p aria-live="polite" data-peak-assignment-fit={fits} data-peak-most-partitions={mostPartitions} className={`mt-3 rounded-xl border p-3 text-xs leading-5 ${fits ? "border-emerald-800 bg-emerald-950/20 text-emerald-200" : "border-amber-800 bg-amber-950/20 text-amber-200"}`}>{fits ? "The simplified uniform assignment fits the 7,000 events/s worker budget. Actual keys, topic subscriptions, and assignments still require testing." : "The planned partition/worker combination does not fit this simplified target. Review the minimum partition bound and busiest-worker assignment; aggregate capacity alone is insufficient."} After one-zone loss: up to {format(mostPartitions)} partitions on a worker, about {format(busyWorkerRate)} events/s under uniform input.</p>
    {values.replicas < 3 && <p role="alert" className="mt-3 rounded-xl border border-red-800 bg-red-950/20 p-3 text-xs leading-5 text-red-200">{values.replicas === 1 ? "RF1 cannot meet the fixed minimum ISR of 2." : "RF2/minimum ISR 2 cannot keep writing after losing a required copy."} Reduced resource estimates do not inherit the RF3 availability objective.</p>}
    <button type="button" onClick={() => setValues(defaults)} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset component sizing assumptions</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Fixed inputs: 70% utilization; broker write/ingress/egress capacities 250/300/400 MB/s; partition writes 5 compressed MB/s; consumer 10,000 events/s; producer 50,000 events/s. Round desired surviving consumers to hundreds and producers to tens, then add the one-zone worker margin. These are explicit example policies, not Kafka defaults. Mixed disk reads, CPU, skew, overhead, rebuilds, and actual availability are not solved here. Display ranges are not Kafka limits. See <a href="https://kafka.apache.org/44/operations/hardware-and-os/" target="_blank" rel="noreferrer" className="text-sky-300 underline">hardware planning</a> and <a href="https://kafka.apache.org/44/javadoc/org/apache/kafka/clients/consumer/RangeAssignor.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">integer assignment behavior</a>.</figcaption>
  </figure>;
}
