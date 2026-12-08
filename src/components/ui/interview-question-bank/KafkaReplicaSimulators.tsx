"use client";

import { useId, useState } from "react";
import { KAFKA_REPLICA_ASSIGNMENTS } from "./kafkaReplicaPlacement";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const inputStyle = "mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 p-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const buttonStyle = "mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";

export function KafkaReplicaLeaderFailureSimulator() {
  const id = useId();
  const [failed, setFailed] = useState(0);
  const leaders = KAFKA_REPLICA_ASSIGNMENTS.map(replicas => replicas.find(broker => broker !== failed)!);
  const changes = leaders.filter((leader,partition) => leader !== KAFKA_REPLICA_ASSIGNMENTS[partition][0]).length;
  return <figure aria-label="Six partition leader failover simulator" className={frame}>
    <p className="text-sm font-semibold text-white">6 partitions · RF3 · select one failed broker</p>
    <label htmlFor={id} className="mt-4 block text-sm font-semibold text-sky-200">Simulate broker failure</label>
    <select id={id} value={failed} onChange={event => setFailed(Number(event.target.value))} className={inputStyle}>{[0,1,2,3].map(broker => <option key={broker} value={broker}>{broker === 0 ? "None" : `Broker ${broker}`}</option>)}</select>
    <div aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-3">{[1,2,3].map(broker => <div key={broker} data-election-broker={broker} data-election-online={broker !== failed} className={`min-w-0 rounded-xl border p-3 ${broker === failed ? "border-red-900 bg-red-950/20" : "border-neutral-600"}`}><p className="text-sm font-semibold text-white">Broker {broker}</p><p className={`mt-1 text-xs ${broker === failed ? "text-red-300" : "text-emerald-300"}`}>{broker === failed ? "Offline" : "Online"}</p><div className="mt-3 space-y-2">{leaders.map((leader,partition) => {
      const role = broker === failed ? "unavailable" : broker === leader ? "leader" : "follower";
      return <div key={partition} data-election-partition={partition} data-election-role={role} className={`rounded-lg border p-2 text-sm ${role === "leader" ? "border-emerald-800 bg-emerald-950/25" : "border-neutral-700"}`}><p className="font-semibold">Partition {partition}</p><p className={`mt-1 text-xs ${role === "leader" ? "text-emerald-300" : "text-neutral-400"}`}>{role === "unavailable" ? "Replica unavailable" : role === "leader" ? "Leader" : "Follower"}</p></div>;
    })}</div><p className="mt-3 text-xs text-neutral-300">{broker === failed ? 0 : leaders.filter(leader=>leader===broker).length} active leaders</p></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-3">{[{label:"Online brokers",value:`${failed ? 2 : 3}/3`},{label:"Available partitions",value:"6/6"},{label:"Leader changes",value:String(changes)}].map(metric=><div key={metric.label} className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center"><dt className="text-xs text-neutral-300">{metric.label}</dt><dd className="mt-2 text-xl font-semibold text-emerald-200"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    <button type="button" className={buttonStyle} onClick={()=>setFailed(0)}>Reset leader failure example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Settled illustrative states: surviving copies are in sync, a separate controller quorum is available, and each affected partition selects the first surviving replica in its example assignment. Actual election can differ. Selecting None resets original preferred leadership; it does not model instant broker recovery or automatic failback. Write availability also depends on min ISR and acknowledgements. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className="text-sky-300 underline">preferred replicas and elections</a>.</figcaption>
  </figure>;
}

export function KafkaReplicaAvailabilitySimulator() {
  const id = useId();
  const [rf,setRf] = useState(3);
  const [minimum,setMinimum] = useState(2);
  const [failed,setFailed] = useState(1);
  const remaining = rf - failed;
  const writes = remaining === 0 ? "Unavailable (no leader)" : remaining >= minimum ? "Available" : "Rejected (below min ISR)";
  const controls = [
    {label:"Replication factor",value:rf,min:1,max:6,set:(next:number)=>{setRf(next);setFailed(previous=>Math.min(previous,next));}},
    {label:"Minimum in-sync replicas",value:minimum,min:1,max:6,set:setMinimum},
    {label:"Failed replicas",value:failed,min:0,max:rf,set:setFailed},
  ];
  return <figure aria-label="Replica ISR and acknowledgement availability simulator" className={frame}>
    <p className="text-sm font-semibold text-white">One partition · surviving copies assumed in sync · acks=all</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-3">{controls.map((control,index)=><div key={control.label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/25 p-3"><label htmlFor={`${id}-${index}`} className="block text-sm font-semibold text-sky-200">{control.label}</label><input id={`${id}-${index}`} type="number" min={control.min} max={control.max} step={1} value={control.value} onChange={event=>{const next=event.target.valueAsNumber;if(Number.isFinite(next))control.set(Math.max(control.min,Math.min(control.max,Math.trunc(next))));}} className={inputStyle}/></div>)}</div>
    <div aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-3">{Array.from({length:rf},(_,index)=><div key={index} data-availability-replica={index+1} data-availability-state={index>=remaining ? "offline" : index===0 ? "leader" : "in-sync"} className={`rounded-xl border p-3 text-sm ${index>=remaining ? "border-red-900 bg-red-950/20" : "border-emerald-800 bg-emerald-950/25"}`}><p className="font-semibold text-white">Replica {index+1}</p><p className="mt-2 text-xs">{index>=remaining ? "Offline" : index===0 ? "Leader" : "In sync"}</p></div>)}</div>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-3">{[{label:"Remaining ISR",value:String(remaining)},{label:"Producer writes (acks=all)",value:writes},{label:"Reads of eligible committed data",value:remaining ? "Available" : "Unavailable"}].map(metric=><div key={metric.label} className="min-w-0 rounded-xl border border-neutral-700 p-3 text-center"><dt className="text-xs leading-5 text-neutral-300">{metric.label}</dt><dd className="mt-2 text-lg font-semibold text-white"><output aria-label={metric.label}>{metric.value}</output></dd></div>)}</dl>
    {minimum>rf && <p className="mt-3 rounded-lg border border-amber-800 bg-amber-950/25 p-3 text-sm leading-6 text-amber-200">Minimum ISR exceeds the replication factor, so acks=all writes cannot meet it even with every copy healthy.</p>}
    <button type="button" className={buttonStyle} onClick={()=>{setRf(3);setMinimum(2);setFailed(1);}}>Reset replica availability example</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Assumes enough distinct brokers for RF, available controller quorum, successful clean election whenever a copy survives, and previously eligible committed records. Below min ISR, fresh records need not become readable even while older committed data remains available. The model does not simulate lag, networking, ELR history, transactions, or failure timing. Display bounds are not Kafka limits. See <a href="https://kafka.apache.org/41/configuration/topic-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">min ISR</a> and <a href="https://kafka.apache.org/41/operations/eligible-leader-replicas/" target="_blank" rel="noreferrer" className="text-sky-300 underline">eligible leader replicas</a>.</figcaption>
  </figure>;
}
