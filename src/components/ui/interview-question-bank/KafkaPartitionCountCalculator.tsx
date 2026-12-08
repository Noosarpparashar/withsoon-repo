"use client";

import { useId, useState } from "react";

const defaults = { events: 1000000, size: 1, producer: 20, consumer: 10, brokers: 12, replication: 3, parallelism: 50, headroom: 30 };
type Inputs = typeof defaults;
const fields: { key: Exclude<keyof Inputs, "headroom">; label: string; min: number; max: number; step: number; integer?: boolean }[] = [
  { key: "events", label: "Peak events per second", min: 1, max: 10000000, step: 1, integer: true },
  { key: "size", label: "Average event size (decimal kB)", min: 0.001, max: 1024, step: 0.001 },
  { key: "producer", label: "Producer MB/s per partition", min: 0.001, max: 100000, step: 0.001 },
  { key: "consumer", label: "Consumer MB/s per partition", min: 0.001, max: 100000, step: 0.001 },
  { key: "brokers", label: "Number of brokers", min: 1, max: 128, step: 1, integer: true },
  { key: "replication", label: "Replication factor", min: 1, max: 8, step: 1, integer: true },
  { key: "parallelism", label: "Desired assigned consumers per group", min: 1, max: 2048, step: 1, integer: true },
];
const ceil = (value: number) => Math.ceil(value - Number.EPSILON * Math.abs(value) * 2);
const format = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 6 });
const button = "rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";

export default function KafkaPartitionCountCalculator() {
  const id = useId();
  const [inputs, setInputs] = useState<Inputs>(defaults);
  const [extra, setExtra] = useState(false);
  const throughput = inputs.events * inputs.size / 1000;
  const producer = throughput / inputs.producer;
  const consumer = throughput / inputs.consumer;
  const withMargin = ceil(Math.max(producer, consumer) * (1 + inputs.headroom / 100));
  const required = Math.max(withMargin, inputs.parallelism);
  const selected = ceil(required / inputs.brokers) * inputs.brokers + (extra ? inputs.brokers : 0);
  const feasible = inputs.replication <= inputs.brokers;
  const placement = (value: number) => feasible ? format(value) : "—";
  const metrics = [
    ["Incoming throughput", `${format(throughput)} MB/s`],
    ["Producer-side partition bound", format(ceil(producer))],
    ["Consumer-side partition bound", format(ceil(consumer))],
    ["Throughput partitions with headroom", format(withMargin)],
    ["Consumer parallelism floor", format(inputs.parallelism)],
    ["Estimated partition count", placement(selected)],
    ["Total partition replicas", placement(selected * inputs.replication)],
    ["Average leaders per broker", placement(selected / inputs.brokers)],
    ["Average replicas per broker", placement(selected * inputs.replication / inputs.brokers)],
    ["Standard-group assignment upper bound", placement(selected)],
  ];
  return <figure aria-label="Kafka partition count planning calculator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Compare throughput, consumer parallelism, and placement</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">Hypothetical capacities · one full-stream consumer group · decimal kB/MB</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{fields.map(field => <div key={field.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3">
      <label htmlFor={`${id}-${field.key}`} className="block text-sm font-semibold leading-6 text-sky-200">{field.label}</label>
      <input id={`${id}-${field.key}`} type="number" min={field.min} max={field.max} step={field.step} value={inputs[field.key]} onChange={event => {
        const value = event.target.valueAsNumber;
        if (Number.isFinite(value)) setInputs(current => ({ ...current, [field.key]: Math.max(field.min, Math.min(field.max, field.integer ? Math.trunc(value) : value)) }));
      }} className="mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" />
    </div>)}</div>
    <div className="mt-4 rounded-xl border border-sky-800 bg-sky-950/20 p-3">
      <label htmlFor={`${id}-headroom`} className="block text-sm font-semibold text-sky-200">Additional throughput capacity (%)</label>
      <div className="mt-2 text-lg font-semibold text-white"><output aria-label="Additional capacity percentage">{inputs.headroom}%</output></div>
      <input id={`${id}-headroom`} type="range" min={0} max={100} step={5} value={inputs.headroom} onChange={event => setInputs(current => ({ ...current, headroom: Number(event.target.value) }))} className="mt-2 w-full accent-sky-400" />
      <div className="flex justify-between text-xs text-neutral-400"><span>0%</span><span>50%</span><span>100%</span></div>
      <p className="mt-2 text-xs leading-5 text-neutral-300">Applied to throughput before the consumer floor. A 30% addition is ×1.3; it is not a 70% utilization target.</p>
    </div>
    <div className="mt-4 flex flex-wrap gap-3">
      <button type="button" aria-pressed={extra} onClick={() => setExtra(value => !value)} className={button}>Extra broker-sized margin: {extra ? "on" : "off"}</button>
      <button type="button" onClick={() => { setInputs(defaults); setExtra(false); }} className={button}>Reset partition assumptions</button>
    </div>
    {!feasible && <p role="alert" className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-sm leading-6 text-amber-200">Replication factor cannot exceed the number of brokers. Placement results are unavailable; add brokers or lower the replication factor.</p>}
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{metrics.map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><dt className="text-xs leading-5 text-neutral-300">{label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={label}>{value}</output></dd></div>)}</dl>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">A partition assignment limit is not worker throughput. Benchmark each worker's full assignment, hot keys, broker resources, failure recovery, and the sink. Broker-multiple rounding is optional and does not ensure balanced traffic.</p>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Estimate = round up max(ceil(max(T/Cp, T/Cc) × capacity factor), consumer floor) to a broker multiple; optional extra margin adds one more broker multiple. All inputs are planning assumptions. No Kafka cluster is configured or tested. See <a href="https://docs.confluent.io/kafka/operations-tools/partition-determination.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">measured partition capacity</a> and <a href="https://kafka.apache.org/44/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka partition operations</a>.</figcaption>
  </figure>;
}
