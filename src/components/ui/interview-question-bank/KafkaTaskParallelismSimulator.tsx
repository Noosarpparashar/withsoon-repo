"use client";

import { useId, useState } from "react";

export default function KafkaTaskParallelismSimulator() {
  const id = useId();
  const [partitions, setPartitions] = useState(20);
  const [cores, setCores] = useState(8);
  const concurrent = Math.min(partitions, cores);
  const waves = Math.ceil(partitions / cores);
  const occupancy = Math.round((concurrent / cores) * 1000) / 10;
  const controls = [
    { key: "partitions", label: "Kafka topic partitions", value: partitions, max: 200, set: setPartitions },
    { key: "cores", label: "Available Spark cores", value: cores, max: 128, set: setCores },
  ];

  return (
    <figure aria-label="Kafka reading parallelism simulator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
      <p className="text-center font-bold text-white">Kafka reading parallelism simulator</p>
      <p className="mt-2 text-center text-xs leading-5 text-neutral-400">Default source mapping · every Kafka partition has work · one core per task</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {controls.map(control => (
          <div key={control.key} className="rounded-xl border border-blue-400/35 bg-blue-400/5 p-3">
            <label htmlFor={`${id}-${control.key}`} className="block text-xs font-bold text-blue-200">{control.label}</label>
            <input
              id={`${id}-${control.key}`}
              type="number"
              min={1}
              max={control.max}
              step={1}
              value={control.value}
              onChange={event => {
                const value = event.target.valueAsNumber;
                if (Number.isFinite(value)) control.set(Math.max(1, Math.min(control.max, Math.trunc(value))));
              }}
              className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300"
            />
            <input
              type="range"
              aria-label={`${control.label} slider`}
              min={1}
              max={control.max}
              step={1}
              value={control.value}
              onChange={event => control.set(Number(event.target.value))}
              className="mt-4 w-full accent-blue-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300"
            />
          </div>
        ))}
      </div>
      <dl aria-live="polite" className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Total input tasks", value: partitions },
          { label: "Concurrent tasks", value: concurrent },
          { label: "Illustrative waves", value: waves },
          { label: "Initial slot occupancy", value: `${occupancy}%` },
        ].map(metric => (
          <div key={metric.label} className="rounded-xl border border-emerald-400/35 bg-emerald-400/5 p-3 text-center">
            <dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt>
            <dd className="mt-2 text-xl font-bold text-emerald-200"><output aria-label={metric.label}>{metric.value}</output></dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 space-y-2" aria-label="Illustrative task waves">
        {Array.from({ length: Math.min(waves, 6) }, (_, index) => {
          const tasks = Math.min(cores, partitions - index * cores);
          return <div key={index} className="rounded-lg border border-neutral-700 p-3"><p className="text-xs text-neutral-300">Wave {index + 1} · {tasks} tasks</p><div aria-hidden="true" className="mt-2 h-3 overflow-hidden rounded bg-neutral-800"><div className="h-full rounded bg-emerald-400/60" style={{ width: `${(tasks / cores) * 100}%` }} /></div></div>;
        })}
        {waves > 6 && <p className="text-xs leading-5 text-neutral-400">{waves - 6} additional illustrative waves; final wave has {partitions % cores || Math.min(partitions, cores)} tasks.</p>}
      </div>
      <button type="button" onClick={() => { setPartitions(20); setCores(8); }} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-xs text-neutral-200 hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300">Reset to 20 partitions / 8 cores</button>
      <figcaption className="mt-4 text-xs leading-5 text-neutral-400">An equal-duration illustration without source splitting, empty ranges, retries, other jobs, or resource constraints. Waves are not scheduling barriers: real tasks start as slots become free. Slot occupancy is not measured CPU utilization or a latency prediction.</figcaption>
    </figure>
  );
}
