"use client";

import { useId, useState } from "react";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const resetStyle = "mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";

function NumberControl({ label, value, max, min = 1, onChange }: { label: string; value: number; max: number; min?: number; onChange: (value: number) => void }) {
  const id = useId();
  return <div className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/25 p-3">
    <label htmlFor={id} className="block text-sm font-semibold text-sky-200">{label}</label>
    <input id={id} type="number" min={min} max={max} step={1} value={value} onChange={event => {
      const next = event.target.valueAsNumber;
      if (Number.isFinite(next)) onChange(Math.max(min, Math.min(max, Math.trunc(next))));
    }} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" />
  </div>;
}

function Metrics({ items }: { items: { label: string; value: number | string }[] }) {
  return <dl aria-live="polite" className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">{items.map(item => <div key={item.label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{item.label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={item.label}>{typeof item.value === "number" ? item.value.toLocaleString("en-US") : item.value}</output></dd></div>)}</dl>;
}

export function KafkaConsumerAssignmentSimulator({ initialPartitions = 6, initialConsumers = 3, showAssignmentShare = false, referenceLinks = [] }: { initialPartitions?: number; initialConsumers?: number; showAssignmentShare?: boolean; referenceLinks?: { href: string; label: string }[] } = {}) {
  const [partitions, setPartitions] = useState(initialPartitions);
  const [consumers, setConsumers] = useState(initialConsumers);
  const active = Math.min(partitions, consumers);
  return <figure aria-label="Kafka standard consumer-group partition assignment simulator" className={frame}>
    <p className="text-sm font-semibold text-white">One topic, one standard consumer group</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2"><NumberControl label="Number of partitions" value={partitions} max={24} onChange={setPartitions} /><NumberControl label="Number of consumers" value={consumers} max={24} onChange={setConsumers} /></div>
    <div aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: consumers }, (_, consumer) => {
      const assigned = Array.from({ length: partitions }, (_, partition) => partition).filter(partition => partition % consumers === consumer);
      return <div key={consumer} data-assignment-consumer={consumer} className={`min-w-0 rounded-xl border p-3 ${assigned.length ? "border-sky-800 bg-sky-950/20" : "border-amber-800 bg-amber-950/20"}`}><p className="text-sm font-semibold text-white">Consumer {consumer + 1}</p><div className="mt-3 flex flex-wrap gap-2">{assigned.length ? assigned.map(partition => <span key={partition} data-assigned-partition={partition} className="rounded border border-sky-800 px-2 py-1 text-xs text-sky-200">Partition {partition}</span>) : <span className="text-sm text-amber-200">Idle: no assigned partition</span>}</div></div>;
    })}</div>
    <Metrics items={[{ label: "Active consumers", value: active }, { label: "Idle consumers", value: consumers - active }, showAssignmentShare ? { label: "Consumers with an assignment", value: `${Math.round(active / consumers * 100)}%` } : { label: "Max. group partition parallelism", value: partitions }]} />
    {showAssignmentShare && <p className="mt-3 text-sm leading-6 text-neutral-300">{consumers > partitions ? `${consumers - active} consumers have no assignment for this topic.` : consumers < partitions ? "All consumers have assignments. Some own multiple partitions." : "Every consumer has one partition in this example."} The percentage measures assignment coverage, not CPU utilization.</p>}
    <button type="button" className={resetStyle} onClick={() => { setPartitions(initialPartitions); setConsumers(initialConsumers); }}>Reset assignment example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Illustrative round-robin allocation, not a prediction of the configured assignor. Assumes all members subscribe to this one topic; each partition appears once. Separate groups can read the same partitions independently. Share groups and manually assigned consumers have different rules. This model does not configure Kafka. See <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">standard consumer-group assignment</a>{referenceLinks.map(link=><span key={link.href}> · <a href={link.href} target="_blank" rel="noreferrer" className="text-sky-300 underline">{link.label}</a></span>)}.</figcaption>
  </figure>;
}

export function KafkaPartitionSizingCalculator() {
  const [target, setTarget] = useState(500000);
  const [writeCapacity, setWriteCapacity] = useState(20000);
  const [readCapacity, setReadCapacity] = useState(10000);
  const [headroom, setHeadroom] = useState(30);
  const writes = Math.ceil(target / writeCapacity);
  const reads = Math.ceil(target / readCapacity);
  const estimate = Math.ceil(Math.max(writes, reads) * (100 + headroom) / 100);
  return <figure aria-label="Kafka partition sizing arithmetic calculator" className={frame}>
    <p className="text-sm font-semibold text-white">Estimate a starting partition count from measured capacity</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2"><NumberControl label="Target events/sec" value={target} max={1000000000} onChange={setTarget} /><NumberControl label="Write capacity/partition/sec" value={writeCapacity} max={1000000000} onChange={setWriteCapacity} /><NumberControl label="Read capacity/partition/sec" value={readCapacity} max={1000000000} onChange={setReadCapacity} /><NumberControl label="Additional capacity headroom (%)" value={headroom} min={0} max={200} onChange={setHeadroom} /></div>
    <Metrics items={[{ label: "Write requirement (partitions)", value: writes }, { label: "Read requirement (partitions)", value: reads }, { label: "Estimated partitions with headroom", value: estimate }]} />
    <p className="mt-3 rounded-lg border border-amber-800 bg-amber-950/25 p-3 text-sm leading-6 text-amber-200">A planning estimate, not a throughput guarantee. Adding partitions cannot fix a shared broker, network, sink, or hot-key bottleneck.</p>
    <button type="button" className={resetStyle} onClick={() => { setTarget(500000); setWriteCapacity(20000); setReadCapacity(10000); setHeadroom(30); }}>Reset sizing example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Same event-rate target for writes and one consumer group. Base = max(ceil(target/write capacity), ceil(target/read capacity)); estimate = ceil(base × (1 + headroom/100)). Assumes balanced keys and independently sustainable per-partition capacities. Defaults are hypothetical; measure with representative payloads, replication, acknowledgements, and resources. This does not configure or benchmark Kafka. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className="text-sky-300 underline">partitioning and cluster capacity</a>.</figcaption>
  </figure>;
}
