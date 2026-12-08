"use client";

import { useId, useState } from "react";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const control = "mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const button = "rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const number = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

function Results({ entries }: { entries: [string, string][] }) {
  return <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{entries.map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><dt className="text-xs leading-5 text-neutral-300">{label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={label}>{value}</output></dd></div>)}</dl>;
}

export function KafkaBrokerRestartIsrExplorer() {
  const id = useId();
  const [isr, setIsr] = useState(2);
  const [minimum, setMinimum] = useState(2);
  const [ready, setReady] = useState(true);
  const leader = ready && isr > 0;
  const allowed = leader && isr >= minimum;
  return <figure aria-label="Broker restart ISR availability explorer" className={frame}>
    <p className="text-sm font-semibold text-white">Reduced replication is different from blocked writes</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">RF=3 · acks=all · traditional ISR-only model · ELR not modeled</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{[{ key: "isr", label: "Available in-sync replicas", value: isr, min: 0, set: setIsr }, { key: "minimum", label: "Required minimum ISR", value: minimum, min: 1, set: setMinimum }].map(field => <div key={field.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-${field.key}`} className="block text-sm font-semibold text-sky-200">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={field.min} max={3} step={1} value={field.value} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) field.set(Math.max(field.min, Math.min(3, Math.trunc(value)))); }} className={control} /></div>)}</div>
    <button type="button" aria-pressed={ready} className={`mt-4 ${button}`} onClick={() => setReady(current => !current)}>Leader and metadata ready: {ready ? "yes" : "no"}</button>
    <Results entries={[["acks=all write gate", !leader ? "No usable leader" : allowed ? "Allowed by ISR check" : "Rejected: below minimum ISR"], ["Existing committed data reads", leader ? "May be served" : "Unavailable"], ["Current ISR acknowledgers", allowed ? String(isr) : "Not accepting writes"], ["Replication health", isr === 3 ? "Full ISR" : "Reduced ISR"]]} />
    <p role="status" className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{allowed ? `All ${isr} current ISR replicas must acknowledge, even when the minimum is lower.` : leader ? "Existing committed records may remain readable while new acks=all writes are rejected." : "This ISR-only example cannot serve requests until an eligible leader and its metadata are ready."} Passing this gate does not prove authentication, network, coordinator health, or throughput capacity.</p>
    <button type="button" className={`mt-4 ${button}`} onClick={() => { setIsr(2); setMinimum(2); setReady(true); }}>Reset ISR example</button>
    <figcaption className={caption}>Explore the condition; lowering the minimum changes durability and is not a maintenance recommendation. Zero ISR means no candidate only within this simplified model: <a href="https://kafka.apache.org/44/operations/eligible-leader-replicas/" target="_blank" rel="noreferrer" className="text-sky-300 underline">ELR can provide safe candidates outside the ISR</a>. See also <a href="https://kafka.apache.org/44/configuration/topic-configs/#min.insync.replicas" target="_blank" rel="noreferrer" className="text-sky-300 underline">minimum ISR and all-ISR acknowledgements</a>.</figcaption>
  </figure>;
}

const loadDefaults = { rate: 90000, brokers: 3, offline: 1, capacity: 60000 };

export function KafkaBrokerRestartLoadCalculator() {
  const id = useId();
  const [values, setValues] = useState(loadDefaults);
  const survivors = values.brokers - values.offline;
  const before = values.rate / values.brokers;
  const after = survivors > 0 ? values.rate / survivors : null;
  const increase = after === null ? null : values.rate === 0 ? 0 : (values.brokers / survivors - 1) * 100;
  const utilization = after === null ? null : after / values.capacity * 100;
  const unavailable = "Unavailable";
  return <figure aria-label="Broker restart survivor load calculator" className={frame}>
    <p className="text-sm font-semibold text-white">Can surviving brokers absorb the serving workload?</p><p className="mt-2 text-xs leading-5 text-neutral-400">Even leader/client-serving distribution · illustrative sustained per-broker capacity</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{([{ key: "rate", label: "Total serving demand (events/s)", min: 0, max: 1000000 }, { key: "brokers", label: "Brokers before restart", min: 3, max: 32 }, { key: "offline", label: "Unavailable brokers", min: 0, max: values.brokers }, { key: "capacity", label: "Serving capacity per broker (events/s)", min: 1, max: 1000000 }] as const).map(field => <div key={field.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-${field.key}`} className="block text-sm font-semibold leading-6 text-sky-200">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={field.min} max={field.max} step={1} value={values[field.key]} onChange={event => { const value = event.target.valueAsNumber; if (!Number.isFinite(value)) return; const bounded = Math.max(field.min, Math.min(field.max, Math.trunc(value))); setValues(current => { const next = { ...current, [field.key]: bounded }; if (field.key === "brokers") next.offline = Math.min(next.offline, bounded); return next; }); }} className={control} /></div>)}</div>
    <Results entries={[["Surviving brokers", String(survivors)], ["Before: serving demand per broker", `${number(before)} events/s`], ["After: serving demand per broker", after === null ? unavailable : `${number(after)} events/s`], ["Increase per survivor", increase === null ? unavailable : `${number(increase)}%`], ["Before: modeled capacity usage", `${number(before / values.capacity * 100)}%`], ["After: modeled capacity usage", utilization === null ? unavailable : `${number(utilization)}%`]]} />
    <p role={after === null || (utilization !== null && utilization > 100) ? "alert" : "status"} className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-sm leading-6 text-amber-200">{after === null ? "No serving brokers remain. The workload cannot be assigned in this model." : utilization !== null && utilization > 100 ? "Above modeled capacity: the average serving demand exceeds the supplied per-broker limit." : "Within modeled capacity. Leadership, replication, coordinators, and actual resource bottlenecks still determine availability."}</p>
    <button type="button" className={`mt-4 ${button}`} onClick={() => setValues(loadDefaults)}>Reset survivor load example</button>
    <figcaption className={caption}>Demand per broker = total demand / serving brokers. At 90,000 events/s, three to two brokers changes 30,000 to 45,000, a 50% increase. This is not a benchmark, a failure-tolerance calculator, or a model of all physical broker work. Replica I/O, catch-up, caches, and coordinators require separate budgets; RF=3 on three brokers can already place every partition replica on each broker. No cluster is contacted.</figcaption>
  </figure>;
}

const causes = [
  { key: "leader", label: "Partition has no usable leader", evidence: "Offline partitions, leader-election errors, and controller logs.", meaning: "Failure detection or safe leader recovery is incomplete; inspect ISR and ELR eligibility for the deployed configuration.", response: "Restore a safe candidate and controller health. Do not use unclean election as a routine shortcut." },
  { key: "isr", label: "Writes fail below minimum ISR", evidence: "NotEnoughReplicas errors and UnderMinIsrPartitionCount.", meaning: "A usable leader can exist while the current ISR is too small for acks=all writes.", response: "Recover lagging replicas and wait for ISR restoration; verify the effective durability settings." },
  { key: "group", label: "Group commits or heartbeats fail", evidence: "Coordinator discovery/loading errors and __consumer_offsets partition health.", meaning: "The group coordinator is being rediscovered or recovering state. Rebalancing may occur, but is not automatic for every leader change.", response: "Check internal-topic replication and recovery, group membership, and client retry deadlines." },
  { key: "transaction", label: "Transactions stall", evidence: "Transaction coordinator errors, commit/abort latency, and __transaction_state health.", meaning: "Transactional operations depend on separate coordinator state, beyond the user topic's leaders.", response: "Check the transaction-state partition and coordinator recovery before treating an uncertain outcome as a new business event." },
  { key: "metadata", label: "Clients keep contacting an old endpoint", evidence: "NOT_LEADER_OR_FOLLOWER, metadata refresh, DNS, and advertised-listener reachability.", meaning: "The cluster may have recovered while a client still has stale metadata or cannot reach the new endpoint.", response: "Verify bootstrap discovery, actual leader/coordinator connectivity, and bounded retry behavior." },
  { key: "recovery", label: "Broker is up but replicas are catching up", evidence: "UnderReplicatedPartitions, ISR expansion, recovery logs, disk latency, and replication traffic.", meaning: "Process availability is not ISR restoration; recovery and cold caches can consume resources.", response: "Wait for confirmed catch-up and inspect disk/network bottlenecks before the next rolling restart." },
  { key: "capacity", label: "Survivor latency and lag increase", evidence: "Request latency, low request/network idle percentages, CPU, disk, and serving distribution.", meaning: "Leader movement succeeded, but surviving brokers may lack headroom for client and recovery work.", response: "Relieve the measured bottleneck and rebalance deliberately; validate capacity under a broker-loss workload." },
  { key: "quorum", label: "Metadata decisions stop progressing", evidence: "Controller quorum health, active-controller state, roles, and broker fencing logs.", meaning: "A combined-role restart or separate controller outage can impair control-plane progress.", response: "Restore quorum and follow role-aware rolling maintenance. Data replica count does not substitute for controller quorum." },
];

export function KafkaBrokerRestartDiagnosisExplorer() {
  const id = useId();
  const [selected, setSelected] = useState("leader");
  const cause = causes.find(item => item.key === selected)!;
  return <figure aria-label="Broker restart diagnosis explorer" className={frame}>
    <p className="text-sm font-semibold text-white">Match the symptom to the recovery path</p><label htmlFor={`${id}-cause`} className="mt-4 block text-sm font-semibold text-sky-200">Observed restart symptom</label><select id={`${id}-cause`} value={selected} onChange={event => setSelected(event.target.value)} className={control}>{causes.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
    <dl aria-live="polite" data-broker-restart-cause={cause.key} className="mt-4 space-y-3">{[["Evidence to correlate", cause.evidence], ["Interpretation", cause.meaning], ["Next response", cause.response]].map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><dt className="text-sm font-semibold text-sky-200">{label}</dt><dd className="mt-2 text-sm leading-6">{value}</dd></div>)}</dl>
    <button type="button" className={`mt-4 ${button}`} onClick={() => setSelected("leader")}>Reset restart diagnosis</button><figcaption className={caption}>Troubleshooting guide, not an automated health check. It does not restart brokers, change settings, or elect leaders. Correlate <a href="https://kafka.apache.org/44/operations/monitoring/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka replication, request, and controller metrics</a> with logs and application outcomes.</figcaption>
  </figure>;
}
