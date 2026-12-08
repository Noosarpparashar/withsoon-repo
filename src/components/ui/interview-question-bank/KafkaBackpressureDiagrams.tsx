import KafkaBackpressureCalculator from "./KafkaBackpressureCalculator";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";
const consumerApi = "https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html";

export const KAFKA_BACKPRESSURE_DIAGRAM_NAMES = ["backpressure-throughput-gap", "backpressure-pause-resume", "backpressure-worker-progress", "backpressure-backlog-calculator"];

export default function KafkaBackpressureDiagram({ name }: { name: string }) {
  if (name === "backpressure-backlog-calculator") return <KafkaBackpressureCalculator />;

  if (name === "backpressure-throughput-gap") return <figure aria-label="Constant-rate example: production is 100,000 records per second and durable processing is 60,000. Backlog grows by 40,000 per second and 144 million per hour. Kafka buffers unread retained data; application queues must also be bounded." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Production outpaces durable processing</p>
    <div className="grid gap-3 sm:grid-cols-3">{[
      { role: "production", label: "Producers", value: "100,000/s", detail: "Incoming logical records" },
      { role: "buffer", label: "Kafka retained log", value: "+40,000/s", detail: "Growing unread backlog" },
      { role: "processing", label: "Consumer → sink", value: "60,000/s", detail: "Durable completed work" },
    ].map(item => <div key={item.role} data-pressure-rate-role={item.role} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-xs font-semibold leading-5 text-sky-200">{item.label}</p><p className="mt-2 text-xl font-semibold text-white">{item.value}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}</div>
    <div data-pressure-hour-growth="144000000" className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-sm leading-6 text-amber-200">40,000 × 3,600 = 144,000,000 additional pending records per hour</div>
    <figcaption className={caption}>Constant-rate arithmetic, not benchmark data. Kafka retention can expire unread input; pulling faster does not prove successful processing. See <a href="https://kafka.apache.org/41/operations/monitoring/" target="_blank" rel="noreferrer" className={linkClass}>client and broker monitoring</a>.</figcaption>
  </figure>;

  if (name === "backpressure-pause-resume") return <figure aria-label="Illustrative bounded queue flow control: pause assigned overloaded partitions at or above 80 percent occupancy, continue polling, and resume at or below 30 percent after workers drain work. The gap avoids toggling. Reserve capacity for returned records and reevaluate after rebalances." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Bound the queue, then pause and resume</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Consumer owner thread → bounded queue → workers → destination</p>
    <div className="grid gap-3 sm:grid-cols-2">{[
      { action: "pause", percent: 80, rule: "Queue ≥ 80%", api: "pause(assigned partitions)", detail: "Stop admitting more work from affected partitions." },
      { action: "resume", percent: 30, rule: "Queue ≤ 30%", api: "resume(paused partitions)", detail: "Resume only after sufficient capacity is available." },
    ].map(item => <div key={item.action} data-pressure-queue-action={item.action} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{item.rule}</p><div role="meter" aria-label={`${item.action} queue occupancy example`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.percent} className="my-3 h-3 overflow-hidden rounded-full bg-neutral-800"><div className="h-full bg-sky-400" style={{ width: `${item.percent}%` }} /></div><p className="break-words font-mono text-xs leading-5 text-white">{item.api}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}</div>
    <div className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-xs leading-5 text-emerald-200">Keep calling poll while paused. Keep enough space for a full admitted batch; pausing does not undo already returned work.</div>
    <figcaption className={caption}>Thresholds are examples, not Kafka defaults. Rebalance changes can clear pause state; apply controls to current assignments. See <a href={consumerApi} target="_blank" rel="noreferrer" className={linkClass}>Kafka pause/resume and consumer ownership</a> and <a href="https://kafka.apache.org/41/configuration/consumer-configs/" target="_blank" rel="noreferrer" className={linkClass}>poll and fetch limits</a>.</figcaption>
  </figure>;

  if (name === "backpressure-worker-progress") return <figure aria-label="A dedicated Kafka consumer owner polls and dispatches to bounded worker queues. Workers report durable completion, not commits. In one illustrative partition, 100 is complete, 101 pending, and 102 complete. The safe committed next position is 101, not 103, because unfinished 101 must replay after failure." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Polling progress is not processing completion</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Owner polls and commits · workers report durable outcomes</p>
    <ol className="grid gap-2 sm:grid-cols-3">{["Consumer owner thread", "Bounded partition queues", "Workers + durable sink"].map((step, i) => <li key={step} data-pressure-worker-stage={i} className="min-w-0 rounded-lg border border-sky-800 bg-sky-950/20 p-3 text-xs leading-5 text-sky-200">{i + 1}. {step}</li>)}</ol>
    <div className="mt-4 grid grid-cols-3 gap-2">{[100, 101, 102].map(offset => <div key={offset} data-pressure-work-offset={offset} data-pressure-work-complete={offset !== 101} className={`min-w-0 rounded-lg border p-3 text-center ${offset === 101 ? "border-amber-800 bg-amber-950/20" : "border-emerald-800 bg-emerald-950/20"}`}><p className="font-mono text-sm font-semibold text-white">{offset}</p><p className="mt-2 text-xs leading-5">{offset === 101 ? "Pending" : "Durable"}</p></div>)}</div>
    <p data-pressure-safe-next="101" className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-sm leading-6 text-amber-200">Safe next position: 101. Do not commit 103 past unfinished work.</p>
    <figcaption className={caption}>One-partition dense-offset illustration. Gaps, revocation, retries, ordering, and stale workers require explicit coordination; asynchronous work alone is not exactly-once. See <a href={consumerApi} target="_blank" rel="noreferrer" className={linkClass}>consumer position and multi-threaded processing</a>.</figcaption>
  </figure>;

  return null;
}
