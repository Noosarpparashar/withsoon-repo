"use client";

import { useId, useState } from "react";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const control = "mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const button = "rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const format = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: value !== 0 && Math.abs(value) < 0.01 ? 6 : 2 });

function Results({ entries }: { entries: [string, string][] }) {
  return <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{entries.map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><dt className="text-xs leading-5 text-neutral-300">{label}</dt><dd className="mt-2 break-words text-xl font-semibold text-emerald-200"><output aria-label={label}>{value}</output></dd></div>)}</dl>;
}

const recoveryDefaults = { backlog: 1000000, incoming: 120000, processing: 125000, horizon: 300 };

export function KafkaMonitoringRecoveryCalculator() {
  const id = useId();
  const [values, setValues] = useState(recoveryDefaults);
  const surplus = values.processing - values.incoming;
  const remaining = (seconds: number) => Math.max(0, values.backlog - surplus * seconds);
  const seconds = values.backlog === 0 ? 0 : surplus > 0 ? values.backlog / surplus : null;
  const time = seconds === 0 ? "Already clear" : seconds === null ? "Not clearing" : seconds < 60 ? `${format(seconds)} seconds` : `${format(seconds)} seconds · ${format(seconds / 60)} minutes`;
  const points = [0, values.horizon / 2, values.horizon];
  const scale = Math.max(1, ...points.map(remaining));
  return <figure aria-label="Kafka monitoring backlog recovery calculator" className={frame}>
    <p className="text-sm font-semibold text-white">Processing must exceed arrivals to clear existing work</p><p className="mt-2 text-xs leading-5 text-neutral-400">Counted pending records and successfully completed records · constant-rate illustration</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{([{ key: "backlog", label: "Pending records", max: 1000000000 }, { key: "incoming", label: "Incoming records per second", max: 1000000 }, { key: "processing", label: "Successful processing capacity per second", max: 1000000 }, { key: "horizon", label: "Projection horizon (seconds)", max: 86400 }] as const).map(field => <div key={field.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><label htmlFor={`${id}-${field.key}`} className="block text-sm font-semibold leading-6 text-sky-200">{field.label}</label><input id={`${id}-${field.key}`} type="number" min={0} max={field.max} step={1} value={values[field.key]} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setValues(current => ({ ...current, [field.key]: Math.max(0, Math.min(field.max, Math.trunc(value))) })); }} className={control} /></div>)}</div>
    <Results entries={[["Net processing surplus", `${format(surplus)} records/s`], ["Estimated clearance time", time], ["Projected pending records", format(remaining(values.horizon))], ["Backlog trend", surplus < 0 ? "Growing" : surplus === 0 ? "Stable" : "Shrinking until clear"]]} />
    <ol aria-label="Projected backlog trajectory" className="mt-4 space-y-3">{points.map((point,index) => <li key={index} data-monitoring-projection={index} className="rounded-xl border border-neutral-700 p-3"><div className="flex flex-wrap justify-between gap-2 text-xs leading-5"><span>At {format(point)} seconds</span><span className="font-semibold text-white">{format(remaining(point))} pending</span></div><div className="mt-2 h-3 rounded bg-neutral-800" aria-hidden="true"><div className="h-full rounded bg-sky-400" style={{width:`${remaining(point) / scale * 100}%`}} /></div></li>)}</ol>
    <p role="status" className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{surplus < 0 ? "Incoming work exceeds capacity. Rate limiting can protect the application, but the queue still grows." : surplus === 0 ? "Matching arrivals prevents growth but cannot clear an existing backlog." : "The positive surplus can drain existing work, assuming retention, resources, and destination throughput remain sufficient."} An empty queue is only the current state; future arrivals still matter.</p>
    <div className="mt-4 flex flex-wrap gap-3"><button type="button" className={button} onClick={() => setValues({ ...recoveryDefaults, processing: 95000 })}>Use growing backlog example</button><button type="button" className={button} onClick={() => setValues(recoveryDefaults)}>Reset recovery example</button></div>
    <figcaption className={caption}>Clearance seconds = pending / (processing − incoming), only for positive surplus. Projection = max(0, pending − surplus × seconds). At 120,000 arrivals/s and 95,000 completions/s, work grows by 25,000/s. This is not a live lag monitor: offset-distance gauges are not necessarily exact pending-record counts. The trajectory is a fluid estimate, not a guarantee of per-partition recovery or an SLA.</figcaption>
  </figure>;
}

const brokerSnapshots = [45, 62, 91, 56, 72];

export function KafkaMonitoringStorageCalculator() {
  const id = useId();
  const [broker, setBroker] = useState(2);
  const [available, setAvailable] = useState(180);
  const [growth, setGrowth] = useState(100);
  const days = available === 0 ? 0 : growth > 0 ? available / growth : null;
  return <figure aria-label="Kafka monitoring storage snapshot and exhaustion forecast" className={frame}>
    <p className="text-sm font-semibold text-white">Per-broker pressure and time to the modeled capacity limit</p><p className="mt-2 text-xs leading-5 text-neutral-400">Illustrative fixed snapshot · 2,000 GB per broker · decimal units</p>
    <ul className="mt-4 space-y-3">{brokerSnapshots.map((used,index) => <li key={index} data-monitoring-storage-broker={index + 1} className="rounded-xl border border-neutral-700 p-3"><div className="flex justify-between gap-2 text-sm"><span>Broker {index + 1}</span><span className={used >= 85 ? "font-semibold text-amber-200" : "font-semibold text-sky-200"}>{used}%</span></div><div className="mt-2 h-3 rounded bg-neutral-800" aria-hidden="true"><div className={`h-full rounded ${used >= 85 ? "bg-amber-400" : "bg-sky-400"}`} style={{width:`${used}%`}} /></div></li>)}</ul>
    <label htmlFor={`${id}-broker`} className="mt-4 block text-sm font-semibold text-sky-200">Broker snapshot for forecast</label><select id={`${id}-broker`} value={broker} onChange={event => { const index = Number(event.target.value); setBroker(index); setAvailable(2000 * (100 - brokerSnapshots[index]) / 100); }} className={control}>{brokerSnapshots.map((used,index) => <option key={index} value={index}>Broker {index + 1} · {used}% snapshot</option>)}</select>
    <div className="mt-4 grid gap-3 sm:grid-cols-2"><div className="min-w-0"><label htmlFor={`${id}-available`} className="block text-sm font-semibold text-sky-200">Available capacity for forecast (GB)</label><input id={`${id}-available`} type="number" min={0} max={1000000} step={1} value={available} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setAvailable(Math.max(0, Math.min(1000000, Math.trunc(value)))); }} className={control} /></div><div className="min-w-0"><label htmlFor={`${id}-growth`} className="block text-sm font-semibold text-sky-200">Net daily disk growth (GB/day)</label><input id={`${id}-growth`} type="number" min={-1000000} max={1000000} step={1} value={growth} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setGrowth(Math.max(-1000000, Math.min(1000000, Math.trunc(value)))); }} className={control} /></div></div>
    <Results entries={[["Selected snapshot pressure", `${brokerSnapshots[broker]}%`], ["Modeled available capacity", `${format(available)} GB`], ["Net daily growth", `${format(growth)} GB/day`], ["Forecast to capacity limit", days === null ? "No finite forecast" : `${format(days)} days`]]} />
    <p role="status" className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{available === 0 ? "Already at the modeled capacity limit. A non-positive trend does not restore free space." : growth <= 0 ? "Non-positive growth produces no finite exhaustion forecast from this trend. Current pressure and filesystem health still require monitoring." : "Use an operating reserve and expansion/recovery lead time; do not wait for the physical limit."} Forecast inputs are editable what-if values and do not change the fixed snapshot above.</p>
    <div className="mt-4 flex flex-wrap gap-3"><button type="button" className={button} onClick={() => { setAvailable(500); setGrowth(100); }}>Use five-day forecast</button><button type="button" className={button} onClick={() => { setBroker(2); setAvailable(180); setGrowth(100); }}>Reset storage example</button></div>
    <figcaption className={caption}>For positive net growth, days = available GB / net GB per day. Zero or negative growth is not a disk-health guarantee. Real retention, compaction, recovery copies, skew, reserve, and other filesystem users can change the trend. Selecting a broker restores its snapshot's available capacity; manual inputs model a separate forecast. No storage is inspected or changed. See <a href="https://prometheus.io/docs/guides/node-exporter/" target="_blank" rel="noreferrer" className="text-sky-300 underline">host metric collection</a>.</figcaption>
  </figure>;
}

const diagnoses = [
  { key: "consumer", label: "Lag grows while brokers look healthy", evidence: "Per-group input, successful completion, sink latency, and partition assignments.", meaning: "A consumer or destination can be the bottleneck despite healthy Kafka request metrics.", next: "Measure completed business effects and tune the actual processing or sink bottleneck." },
  { key: "skew", label: "One partition dominates lag", evidence: "Maximum and total lag, partition arrival rates, keys, task durations, and errors.", meaning: "Skew, expensive records, or a slow assigned worker may dominate recovery.", next: "Inspect the hot partition and worker; adding idle consumers beyond partition count will not split its standard group assignment." },
  { key: "disk", label: "Produce and disk latency rise", evidence: "Disk latency/queue depth, request local time, filesystem errors, and broker I/O.", meaning: "Storage saturation is a candidate, not proof from utilization alone.", next: "Correlate latency and physical I/O with the affected broker, device, and workload." },
  { key: "replication", label: "Produce latency and follower lag rise", evidence: "Remote request time, ISR changes, follower lag, and inter-broker network.", meaning: "Replication or network delay may be extending acknowledgement latency.", next: "Check slow followers, network health, and effective ISR before changing durability settings." },
  { key: "instability", label: "Retries rise while ISR shrinks", evidence: "Broker restarts, request error codes, controller logs, packet loss, and ISR transitions.", meaning: "Broker or network instability can affect both clients and replicas.", next: "Trace the shared failure window and confirm safe recovery and replica catch-up." },
  { key: "rebalance", label: "Consumer rebalances are frequent", evidence: "Membership changes, time between polls, crash logs, timeouts, and coordinator health.", meaning: "Slow polling, failures, or deployment churn may be interrupting progress.", next: "Check processing time and group lifecycle; a partition leader change alone does not require a group rebalance." },
  { key: "storage", label: "Disk keeps growing", evidence: "Stored bytes in, net reclamation, retention, compaction, replica placement, and mount inventory.", meaning: "Ingestion, retained key state, delayed cleanup, or skew can exceed the planned storage model.", next: "Forecast each mount and inspect retention/cleaner health. Consumer commits do not normally reclaim topic logs." },
  { key: "queue", label: "Broker request queue time rises", evidence: "RequestQueueTimeMs, handler/network idle fractions, CPU throttling, GC, and downstream I/O.", meaning: "Queueing can signal admission or processing saturation; the limiting resource still needs identification.", next: "Correlate by request type and broker before increasing concurrency or adding load." },
  { key: "zero", label: "Throughput becomes zero", evidence: "Scrape health, last successful event, upstream heartbeat, producer errors, and expected traffic.", meaning: "A quiet topic, failed producer, and missing telemetry can all look like zero traffic.", next: "Verify collection and source freshness before declaring either a healthy idle period or an outage." },
  { key: "stale", label: "Kafka healthy but destination stale", evidence: "Spark completed source ranges, checkpoint/state health, sink commit outcomes, and table freshness.", meaning: "Fetched or selected offsets do not prove committed destination effects.", next: "Follow the event to its successful sink commit, including retry and replay behavior." },
  { key: "telemetry", label: "Metrics are absent or inconsistent", evidence: "Prometheus up/expected targets, exporter errors, scrape timestamps, labels, and sample validity.", meaning: "Missing data is unknown, not zero; duplicate exporters or mixed units can distort totals.", next: "Restore coverage, deduplicate series, and validate units and scope before interpreting health." },
];

export function KafkaMonitoringDiagnosisExplorer() {
  const id = useId();
  const [selected, setSelected] = useState("consumer");
  const item = diagnoses.find(entry => entry.key === selected)!;
  return <figure aria-label="Kafka monitoring correlated symptom explorer" className={frame}>
    <p className="text-sm font-semibold text-white">Correlate the symptom before choosing a response</p><label htmlFor={`${id}-symptom`} className="mt-4 block text-sm font-semibold text-sky-200">Observed monitoring pattern</label><select id={`${id}-symptom`} value={selected} onChange={event => setSelected(event.target.value)} className={control}>{diagnoses.map(entry => <option key={entry.key} value={entry.key}>{entry.label}</option>)}</select>
    <dl aria-live="polite" data-monitoring-diagnosis={item.key} className="mt-4 space-y-3">{[["Evidence to correlate",item.evidence],["Interpretation",item.meaning],["Next investigation",item.next]].map(([label,value]) => <div key={label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><dt className="text-sm font-semibold text-sky-200">{label}</dt><dd className="mt-2 text-sm leading-6">{value}</dd></div>)}</dl>
    <button type="button" className={`mt-4 ${button}`} onClick={() => setSelected("consumer")}>Reset monitoring diagnosis</button><figcaption className={caption}>A guide to hypotheses, not an automated diagnosis or live monitoring integration. Correlate time-aligned metrics with logs, deployments, and successful destination effects. See <a href="https://kafka.apache.org/44/operations/monitoring/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka monitoring</a> and <a href="https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#monitoring-streaming-queries" target="_blank" rel="noreferrer" className="text-sky-300 underline">Spark query monitoring</a>.</figcaption>
  </figure>;
}
