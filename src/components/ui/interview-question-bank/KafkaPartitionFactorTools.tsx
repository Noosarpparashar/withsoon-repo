"use client";

import { useId, useState } from "react";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const button = "rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const numberClass = "mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const format = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 3 });
const ceil = (value: number) => Math.ceil(value - Number.EPSILON * Math.abs(value) * 2);
function Metrics({ items }: { items: [string, string][] }) {
  return <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{items.map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><dt className="text-xs leading-5 text-neutral-300">{label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={label}>{value}</output></dd></div>)}</dl>;
}

const defaults = { peak: 1000000, producer: 20000, consumer: 10000, members: 100, growth: 50, headroom: 30 };
type Inputs = typeof defaults;
const fields: { key: "peak" | "producer" | "consumer" | "members"; label: string; max: number }[] = [
  { key: "peak", label: "Current peak events per second", max: 100000000 },
  { key: "producer", label: "Producer events/s per partition", max: 100000000 },
  { key: "consumer", label: "Consumer events/s per partition", max: 100000000 },
  { key: "members", label: "Required assigned consumers", max: 10000 },
];
export function KafkaPartitionGrowthCalculator() {
  const id = useId();
  const [inputs, setInputs] = useState<Inputs>(defaults);
  const projected = inputs.peak * (1 + inputs.growth / 100);
  const planning = projected * (1 + inputs.headroom / 100);
  const producer = ceil(planning / inputs.producer);
  const consumer = ceil(planning / inputs.consumer);
  const minimum = Math.max(producer, consumer, inputs.members);
  return <figure aria-label="Kafka partition sizing growth and capacity calculator" className={frame}>
    <p className="text-sm font-semibold text-white">Forecast first, then add capacity reserve</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">One topic · one full-stream standard consumer group · hypothetical capacities</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{fields.map(field => <div key={field.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-${field.key}`} className="block text-sm font-semibold leading-6 text-sky-200">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={1} max={field.max} step={1} value={inputs[field.key]} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setInputs(current => ({ ...current, [field.key]: Math.max(1, Math.min(field.max, Math.trunc(value))) })); }} className={numberClass} /></div>)}</div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{([{ key: "growth", label: "Expected growth (%)", max: 200, step: 10 }, { key: "headroom", label: "Additional capacity (%)", max: 100, step: 5 }] as const).map(field => <div key={field.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-${field.key}`} className="block text-sm font-semibold text-sky-200">{field.label}</label><p className="mt-2 text-lg font-semibold text-white"><output aria-label={`${field.key} percentage`}>{inputs[field.key]}%</output></p><input id={`${id}-${field.key}`} type="range" min={0} max={field.max} step={field.step} value={inputs[field.key]} onChange={event => setInputs(current => ({ ...current, [field.key]: Number(event.target.value) }))} className="mt-2 w-full accent-sky-400" /><div className="flex justify-between text-xs text-neutral-400"><span>0%</span><span>{field.max}%</span></div></div>)}</div>
    <Metrics items={[
      ["Projected peak event rate", `${format(projected)} events/s`],
      ["Capacity planning event rate", `${format(planning)} events/s`],
      ["Producer partition requirement", format(producer)],
      ["Consumer partition requirement", format(consumer)],
      ["Parallelism requirement", format(inputs.members)],
      ["Minimum required partitions", format(minimum)],
    ]} />
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">This is a lower bound under uniform, sustainable per-partition capacities. Assigned consumer count is not measured worker throughput. Check combined assignments, hot keys, brokers, ordering, sinks, and failure recovery.</p>
    <button type="button" onClick={() => setInputs(defaults)} className={`mt-4 ${button}`}>Reset growth assumptions</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Projected peak = current peak × (1 + growth/100). Planning rate = projected peak × (1 + additional capacity/100). Take max(ceil(planning/producer capacity), ceil(planning/consumer capacity), assigned-consumer floor). No broker-multiple rounding is applied here. This does not benchmark or configure Kafka. See <a href="https://docs.confluent.io/kafka/operations-tools/partition-determination.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">partition capacity planning</a>.</figcaption>
  </figure>;
}

export function KafkaPartitionSkewExplorer() {
  const id = useId();
  const [skewed, setSkewed] = useState(true);
  const [capacity, setCapacity] = useState(25000);
  const rates = skewed ? [70000, 10000, 10000, 5000, 5000] : [20000, 20000, 20000, 20000, 20000];
  const backlog = rates.reduce((sum, rate) => sum + Math.max(0, rate - capacity), 0);
  return <figure aria-label="Kafka uniform and skewed partition load explorer" className={frame}>
    <p className="text-sm font-semibold text-white">Unused capacity elsewhere cannot process an overloaded partition</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">Fixed total input: 100,000 events/s across five partitions</p>
    <div className="mt-4 flex flex-wrap gap-3">{[{ label: "Uniform keys", skew: false }, { label: "Skewed keys", skew: true }].map(item => <button key={item.label} type="button" aria-pressed={skewed === item.skew} onClick={() => setSkewed(item.skew)} className={button}>{item.label}</button>)}</div>
    <div className="mt-4 min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-capacity`} className="block text-sm font-semibold text-sky-200">Processing capacity per partition (events/s)</label><input id={`${id}-capacity`} type="number" min={1} max={100000} step={1} value={capacity} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setCapacity(Math.max(1, Math.min(100000, Math.trunc(value)))); }} className={numberClass} /></div>
    <ol aria-live="polite" className="mt-4 space-y-3">{rates.map((rate, partition) => <li key={partition} data-skew-partition={partition} data-skew-overloaded={rate > capacity} className={`min-w-0 rounded-xl border p-3 ${rate > capacity ? "border-amber-800 bg-amber-950/20" : "border-sky-800 bg-sky-950/20"}`}><div className="flex flex-wrap justify-between gap-2 text-xs leading-5"><span className="font-semibold text-white">P{partition}: {format(rate)} events/s</span><span className={rate > capacity ? "text-amber-200" : "text-sky-200"}>{rate > capacity ? `Backlog +${format(rate - capacity)}/s` : "Within modeled capacity"}</span></div><div className="relative mt-2 h-4 rounded bg-neutral-800" aria-hidden="true"><div className={`h-full rounded ${rate > capacity ? "bg-amber-400" : "bg-sky-400"}`} style={{ width: `${rate / 1000}%` }} /><div className="absolute inset-y-0 w-0.5 bg-white" style={{ left: `${Math.min(99.5, capacity / 1000)}%` }} /></div></li>)}</ol>
    <p className="mt-3 text-xs leading-5 text-neutral-400">Common bar scale: 0–100,000 events/s. White marker: per-partition capacity.</p>
    <Metrics items={[
      ["Nominal total processing capacity", `${format(capacity * 5)} events/s`],
      ["Busiest partition input", `${format(Math.max(...rates))} events/s`],
      ["Busiest partition / average", `${format(Math.max(...rates) / 20000)}×`],
      ["Lag growth from overloaded partitions", `${format(backlog)} events/s`],
    ]} />
    <p role="status" className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{backlog > 0 ? "Backlog grows in overloaded partitions despite any spare capacity elsewhere." : "All partitions fit this simplified processing budget."} If one indivisible key causes the overload, adding partitions alone cannot split that key while preserving its native partition ordering.</p>
    <button type="button" className={`mt-4 ${button}`} onClick={() => { setSkewed(true); setCapacity(25000); }}>Reset skew example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Illustrative fixed-rate arithmetic, not a benchmark or live lag monitor. The scenario switch compares two distributions; it does not show an automatic rebalancing fix. Salting or changing the business key can alter ordering. See <a href="https://kafka.apache.org/44/configuration/producer-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">key-based producer routing</a>.</figcaption>
  </figure>;
}
