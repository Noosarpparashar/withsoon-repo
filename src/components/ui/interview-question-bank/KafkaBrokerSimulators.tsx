"use client";

import { useId, useState } from "react";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const button = "mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";

export function KafkaBrokerFailureSimulator() {
  const id = useId();
  const [failed, setFailed] = useState(false);
  const [minimumIsr, setMinimumIsr] = useState(2);
  const replicas = failed ? 2 : 3;
  const writable = replicas >= minimumIsr;
  return <figure aria-label="Kafka broker failure and replica promotion simulator" className={frame}>
    <p className="text-sm font-semibold text-white">{failed ? "After Broker 1 failure and successful failover" : "Healthy three-broker scenario"}</p>
    <p className="mt-2 text-sm leading-6 text-neutral-300">3 logical partitions · replication factor 3 · acks=all</p>
    <label htmlFor={id} className="mt-4 block text-sm font-semibold text-sky-200">Minimum in-sync replicas</label>
    <select id={id} value={minimumIsr} onChange={event => setMinimumIsr(Number(event.target.value))} className="mt-2 w-full rounded-lg border border-neutral-600 bg-neutral-900 p-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">{[1,2,3].map(n => <option key={n} value={n}>{n}</option>)}</select>
    <div aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-3">{[0,1,2].map(broker => <div key={broker} data-failure-broker={broker + 1} data-broker-online={!(failed && broker === 0)} className={`min-w-0 rounded-xl border p-3 ${failed && broker === 0 ? "border-red-900 bg-red-950/20" : "border-neutral-600"}`}><p className="text-sm font-semibold text-white">Broker {broker + 1}</p><p className={`mt-1 text-xs ${failed && broker === 0 ? "text-red-300" : "text-emerald-300"}`}>{failed && broker === 0 ? "Offline" : "Online"}</p><div className="mt-3 space-y-2">{[0,1,2].map(partition => {
      const leader = failed && partition === 0 ? 1 : partition;
      const role = failed && broker === 0 ? "unavailable" : broker === leader ? "leader" : "follower";
      return <div key={partition} data-failure-partition={partition} data-failure-role={role} className={`rounded-lg border p-2 text-sm ${role === "leader" ? "border-emerald-800 bg-emerald-950/25" : "border-neutral-700"}`}><p className="font-semibold">Partition {partition}</p><p className={`mt-1 text-xs ${role === "leader" ? "text-emerald-300" : "text-neutral-400"}`}>{role === "unavailable" ? "Replica unavailable" : role === "leader" ? "Leader" : "Follower"}</p></div>;
    })}</div></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-3">{[
      {label:"Available brokers",value:`${failed ? 2 : 3} / 3`},
      {label:"Available logical partitions",value:"3 / 3"},
      {label:"Writes with acks=all",value:writable ? "Allowed" : "Blocked by min ISR"},
    ].map(item => <div key={item.label} className="min-w-0 rounded-xl border border-neutral-700 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{item.label}</dt><dd className="mt-2 text-lg font-semibold text-white"><output aria-label={item.label}>{item.value}</output></dd></div>)}</dl>
    <p className="mt-3 rounded-lg border border-amber-800 bg-amber-950/25 p-3 text-sm leading-6 text-amber-200">{replicas} in-sync replicas per partition in this scenario. acks=all waits for the current ISR; min ISR is an admission requirement, not the exact acknowledgement count.</p>
    <button type="button" aria-pressed={failed} className={button} onClick={() => setFailed(!failed)}>{failed ? "Show healthy scenario" : "Simulate Broker 1 failure"}</button>
    <button type="button" className={`${button} sm:ml-3`} onClick={() => { setFailed(false); setMinimumIsr(2); }}>Reset broker scenario</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Illustrative settled states, not instantaneous failover. Assumes healthy ISR copies, connectivity, and an available separate controller quorum. Partition 0 promotes Broker 2; healthy reset restores the example's original placement, not an automatic recovery policy. Unavailable copies are not necessarily erased. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className="text-sky-300 underline">replication and leader failure</a>.</figcaption>
  </figure>;
}

export function KafkaBrokerCapacityCalculator() {
  const id = useId();
  const [rate, setRate] = useState(100);
  const [days, setDays] = useState(7);
  const [rf, setRf] = useState(3);
  const [disk, setDisk] = useState(4);
  const [bandwidth, setBandwidth] = useState(150);
  const [groups, setGroups] = useState(2);
  const [utilization, setUtilization] = useState(70);
  const fraction = utilization / 100;
  const storage = rate * 86400 * days * rf / 1000000;
  const writes = rate * rf;
  const egress = rate * (rf - 1 + groups);
  const storageBrokers = Math.ceil(storage / (disk * fraction));
  const writeBrokers = Math.ceil(writes / (bandwidth * fraction));
  const egressBrokers = Math.ceil(egress / (bandwidth * fraction));
  const estimate = Math.max(storageBrokers, writeBrokers, egressBrokers, rf);
  const controls = [
    {label:"Peak ingestion rate (MB/s)",value:rate,min:1,max:1000000,set:setRate},
    {label:"Retention period (days)",value:days,min:1,max:3650,set:setDays},
    {label:"Replication factor",value:rf,min:1,max:12,set:setRf},
    {label:"Disk capacity per broker (TB)",value:disk,min:1,max:1000,set:setDisk},
    {label:"Per-broker write/egress budget (MB/s)",value:bandwidth,min:1,max:1000000,set:setBandwidth},
    {label:"Full-stream consumer groups",value:groups,min:0,max:100,set:setGroups},
    {label:"Target resource utilization (%)",value:utilization,min:1,max:95,set:setUtilization},
  ];
  const count = (n:number) => n.toLocaleString("en-US");
  return <figure aria-label="Kafka broker capacity planning calculator" className={frame}>
    <p className="text-sm font-semibold text-white">Estimate storage and traffic constraints separately</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{controls.map((control,index) => <div key={control.label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/25 p-3"><label htmlFor={`${id}-${index}`} className="block text-sm font-semibold text-sky-200">{control.label}</label><input id={`${id}-${index}`} type="number" min={control.min} max={control.max} step={1} value={control.value} onChange={event => { const next = event.target.valueAsNumber; if(Number.isFinite(next)) control.set(Math.max(control.min,Math.min(control.max,Math.trunc(next)))); }} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" /></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[
      {label:"Total replicated storage",value:`${storage.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} TB`},
      {label:"Total replicated write rate",value:`${count(writes)} MB/s`},
      {label:"Consumer plus replication egress",value:`${count(egress)} MB/s`},
      {label:"Brokers for storage",value:count(storageBrokers)},
      {label:"Brokers for writes",value:count(writeBrokers)},
      {label:"Brokers for outgoing traffic",value:count(egressBrokers)},
      {label:"Minimum for replication factor",value:count(rf)},
      {label:"Estimated minimum broker count",value:count(estimate)},
    ].map(item => <div key={item.label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{item.label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={item.label}>{item.value}</output></dd></div>)}</dl>
    <button type="button" className={button} onClick={() => {setRate(100);setDays(7);setRf(3);setDisk(4);setBandwidth(150);setGroups(2);setUtilization(70);}}>Reset broker sizing example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Decimal MB/TB; peak rate sustained throughout retention; rate treated as stored bytes before replication, with no extra compression assumed. Storage = rate × seconds × RF; writes = rate × RF; egress = rate × (RF − 1 + groups). Divide each load by per-broker capacity × utilization and round up, then take the maximum with RF. The same bandwidth number is independently applied to writes and outgoing traffic, not a combined shared-I/O budget. This model omits tiered storage, protocol/index overhead, CPU, skew, controller nodes, and failure/recovery loads; it is not a benchmark or deployment recommendation. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka partition placement and expansion</a>.</figcaption>
  </figure>;
}
