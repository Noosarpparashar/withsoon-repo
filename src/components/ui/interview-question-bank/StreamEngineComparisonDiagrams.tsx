import StreamEngineExecutionTimeline from "./StreamEngineExecutionTimeline";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";
export const STREAM_ENGINE_COMPARISON_DIAGRAM_NAMES = ["stream-engine-architectures", "stream-engine-execution-timeline", "stream-engine-banking-roles"];

export default function StreamEngineComparisonDiagram({ name }: { name: string }) {
  if (name === "stream-engine-execution-timeline") return <StreamEngineExecutionTimeline />;

  if (name === "stream-engine-architectures") return <figure aria-label="Three processing deployment models. Kafka Streams runs tasks and local stores in application instances connected to Kafka. Spark has a driver coordinating executors and durable query checkpoints. Flink has a JobManager coordinating TaskManagers with operators and state plus checkpoint storage. These are logical roles, not a required node count or resource sizing." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Application library versus distributed processing runtimes</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Logical roles · sources, sinks, high-availability replicas, and node counts simplified</p>
    <div className="grid gap-3 sm:grid-cols-3">{[
      { engine: "kafka-streams", title: "Kafka Streams", coordinator: "Your application runtime", workers: ["App instance: tasks + local stores", "App instance: tasks + local stores"], recovery: "Kafka input, logged state, and output topics", detail: "Kafka is still required. No separate Streams processing resource manager." },
      { engine: "spark", title: "Spark Structured Streaming", coordinator: "Driver: query coordination", workers: ["Executor: tasks + state partitions", "Executor: tasks + state partitions"], recovery: "Durable query checkpoint storage", detail: "Distributed Spark compute. Micro-batch is the default execution mode." },
      { engine: "flink", title: "Apache Flink", coordinator: "JobManager: job coordination", workers: ["TaskManager: operators + state", "TaskManager: operators + state"], recovery: "Configured checkpoint/savepoint storage", detail: "Distributed Flink compute. Slots and operator parallelism need planning." },
    ].map(item => <div key={item.engine} data-engine-layout={item.engine} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold leading-6 text-sky-200">{item.title}</p><p className="mt-3 rounded-lg border border-neutral-600 p-2 text-xs leading-5 text-white">{item.coordinator}</p><div className="mt-3 space-y-2">{item.workers.map((worker, i) => <p key={i} data-engine-worker={i} className="rounded-lg border border-neutral-700 p-2 text-xs leading-5 text-neutral-300">{worker}</p>)}</div><p className="mt-3 rounded-lg border border-emerald-800 bg-emerald-950/20 p-2 text-xs leading-5 text-emerald-200">{item.recovery}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}</div>
    <figcaption className={caption}>Working state and durable recovery are distinct. See <a href="https://kafka.apache.org/44/streams/architecture/" target="_blank" rel="noreferrer" className={linkClass}>Kafka Streams tasks/state</a>, <a href="https://spark.apache.org/docs/4.3.0/streaming/index.html" target="_blank" rel="noreferrer" className={linkClass}>Structured Streaming</a>, and <a href="https://nightlies.apache.org/flink/flink-docs-stable/docs/concepts/flink-architecture/" target="_blank" rel="noreferrer" className={linkClass}>Flink runtime roles</a>.</figcaption>
  </figure>;

  if (name === "stream-engine-banking-roles") return <figure aria-label="Illustrative banking roles can coexist on independent Kafka event streams: Kafka Streams validates and enriches events in applications; Flink evaluates event-time fraud rules with keyed state; Spark handles compatible Iceberg ingestion, batch reports, and controlled backfills. No branch implies an automatic exactly-once guarantee or permanent customer-history database." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Different roles can coexist without requiring all three engines</p>
    <div className="rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-center text-sm font-semibold text-sky-200">Governed Kafka transaction events</div>
    <p aria-hidden="true" className="py-2 text-center text-neutral-400">↓ Selected processing paths ↓</p>
    <div className="grid gap-3 sm:grid-cols-3">{[
      { engine: "kafka-streams", title: "Kafka Streams", detail: "Validate, route, and enrich Kafka events", boundary: "Application instances + scoped Kafka state/output" },
      { engine: "flink", title: "Flink", detail: "Evaluate event-time fraud rules with keyed working state", boundary: "Measured response SLA + configured state lifecycle" },
      { engine: "spark", title: "Spark", detail: "Ingest into Iceberg; run batch reports and backfills", boundary: "Compatible sink + checkpoint and correction policy" },
    ].map(item => <div key={item.engine} data-engine-banking-role={item.engine} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{item.title}</p><p className="mt-3 text-sm leading-6 text-white">{item.detail}</p><p className="mt-3 rounded-lg border border-neutral-600 p-2 text-xs leading-5 text-neutral-300">{item.boundary}</p></div>)}</div>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Choose only the necessary paths. Each needs its own progress, state, security, and sink guarantees. Keep durable business history where the data architecture requires it.</p>
    <figcaption className={caption}>Role illustration, not a latency benchmark or live deployment. See <a href="https://kafka.apache.org/44/streams/core-concepts/" target="_blank" rel="noreferrer" className={linkClass}>Streams semantics</a>, <a href="https://nightlies.apache.org/flink/flink-docs-stable/docs/concepts/stateful-stream-processing/" target="_blank" rel="noreferrer" className={linkClass}>Flink state/checkpoints</a>, <a href="https://nightlies.apache.org/flink/flink-docs-stable/docs/ops/state/savepoints/" target="_blank" rel="noreferrer" className={linkClass}>savepoint compatibility</a>, and <a href="https://nightlies.apache.org/flink/flink-docs-stable/docs/libs/cep/" target="_blank" rel="noreferrer" className={linkClass}>Flink CEP</a>.</figcaption>
  </figure>;

  return null;
}
