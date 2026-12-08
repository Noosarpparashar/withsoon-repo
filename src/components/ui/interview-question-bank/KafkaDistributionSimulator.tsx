"use client";

import { useId, useState } from "react";

export default function KafkaDistributionSimulator() {
  const id = useId();
  const [brokers, setBrokers] = useState(3);
  const [topics, setTopics] = useState(2);
  const [partitions, setPartitions] = useState(6);
  const [rf, setRf] = useState(3);
  const valid = rf <= brokers;
  const logical = topics * partitions;
  const placements: { topic: number; partition: number; broker: number; leader: boolean }[] = [];
  if (valid) {
    for (let topic = 0; topic < topics; topic++) {
      for (let partition = 0; partition < partitions; partition++) {
        const leader = (topic * partitions + partition) % brokers;
        for (let copy = 0; copy < rf; copy++) placements.push({ topic, partition, broker: (leader + copy) % brokers, leader: copy === 0 });
      }
    }
  }
  const controls = [
    {label:"Number of brokers",value:brokers,max:8,set:setBrokers},
    {label:"Number of topics",value:topics,max:4,set:setTopics},
    {label:"Partitions per topic",value:partitions,max:12,set:setPartitions},
    {label:"Replication factor",value:rf,max:8,set:setRf},
  ];
  return <figure aria-label="Kafka topics partitions and brokers distribution simulator" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Explore logical partitions and their replica placement</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{controls.map((control,index) => <div key={control.label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/25 p-3"><label htmlFor={`${id}-${index}`} className="block text-sm font-semibold text-sky-200">{control.label}</label><input id={`${id}-${index}`} type="number" min={1} max={control.max} step={1} value={control.value} onChange={event => {const next=event.target.valueAsNumber;if(Number.isFinite(next)) control.set(Math.max(1,Math.min(control.max,Math.trunc(next))));}} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" /></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-3">{[
      {label:"Logical partitions",value:String(logical)},
      {label:"Total replicas",value:valid ? String(logical * rf) : "—"},
      {label:"Avg. replicas/broker",value:valid ? (logical * rf / brokers).toFixed(1) : "—"},
    ].map(item => <div key={item.label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{item.label}</dt><dd className="mt-2 text-xl font-semibold text-emerald-200"><output aria-label={item.label}>{item.value}</output></dd></div>)}</dl>
    {!valid ? <p role="alert" className="mt-4 rounded-xl border border-red-800 bg-red-950/25 p-3 text-sm leading-6 text-red-200">Replication factor {rf} exceeds {brokers} brokers. No valid replica placement is shown: copies of the same partition need distinct eligible brokers. Lower the factor or add brokers.</p> : <div aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({length:brokers},(_,broker) => {
      const copies = placements.filter(copy => copy.broker === broker);
      return <div key={broker} data-distribution-broker={broker} className="min-w-0 rounded-xl border border-neutral-600 p-3"><p className="text-sm font-semibold text-white">Broker {broker + 1}</p><p className="mt-1 text-xs text-neutral-400">{copies.length} replicas · {copies.filter(copy=>copy.leader).length} leaders</p><div className="mt-3 space-y-2">{copies.length ? copies.map(copy => <div key={`${copy.topic}-${copy.partition}`} data-distribution-topic={copy.topic} data-distribution-partition={copy.partition} data-distribution-role={copy.leader ? "leader" : "follower"} className={`flex flex-wrap justify-between gap-2 rounded-lg border px-2 py-1.5 text-xs ${copy.leader ? "border-emerald-800 bg-emerald-950/25 text-emerald-200" : "border-sky-800 bg-sky-950/20 text-sky-200"}`}><span>T{copy.topic + 1}-P{copy.partition}</span><span>{copy.leader ? "L · Leader" : "F · Follower"}</span></div>) : <p className="text-sm leading-6 text-neutral-400">No assigned replica in this example</p>}</div></div>;
    })}</div>}
    <button type="button" onClick={()=>{setBrokers(3);setTopics(2);setPartitions(6);setRf(3);}} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset distribution example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">T = topic, P = partition, L = leader, F = follower. Illustrative settled assignment: rotate leaders over brokers, then place followers on subsequent distinct brokers. Assumes equal partitions and no failures; actual assignment considers racks and configuration, and equal replica counts do not imply equal load. Changes redraw a model, not a Kafka reassignment. Display bounds are not Kafka limits. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className="text-sky-300 underline">partition replication and placement</a>.</figcaption>
  </figure>;
}
