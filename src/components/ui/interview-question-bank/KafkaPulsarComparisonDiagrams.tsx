import KafkaPulsarScenarioExplorer from "./KafkaPulsarScenarioExplorer";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";

export const KAFKA_PULSAR_COMPARISON_DIAGRAM_NAMES = ["pulsar-comparison-kafka-architecture", "pulsar-comparison-pulsar-architecture", "pulsar-comparison-cdc-pipeline", "pulsar-comparison-scenario-explorer"];

export default function KafkaPulsarComparisonDiagram({ name }: { name: string }) {
  if (name === "pulsar-comparison-scenario-explorer") return <KafkaPulsarScenarioExplorer />;

  if (name === "pulsar-comparison-kafka-architecture") return <figure aria-label="Conventional Kafka layout: producers and consumers connect to brokers that serve requests and maintain local partition replicas. Three illustrative brokers have local log storage. KRaft controllers manage cluster metadata, not application message storage. Optional tiered storage offloads older segments with a configured implementation." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Kafka: brokers serve requests and maintain partition replicas</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Conceptual layout · actual partitions, leaders, and replica placement omitted</p>
    <div className="grid gap-2 sm:grid-cols-2">{["Producers publish", "Consumers read"].map(role => <div key={role} className="rounded-lg border border-sky-800 bg-sky-950/20 p-3 text-center text-xs font-semibold text-sky-200">{role}</div>)}</div>
    <p aria-hidden="true" className="py-2 text-center text-neutral-400">↕ Client requests and records ↕</p>
    <div className="grid gap-3 sm:grid-cols-3">{[1, 2, 3].map(broker => <div key={broker} data-platform-kafka-broker={broker} className="min-w-0 rounded-xl border border-neutral-600 p-3"><p className="text-sm font-semibold text-white">Broker {broker}</p><p className="mt-3 text-xs leading-5 text-neutral-300">Request serving</p><p className="mt-3 rounded-lg border border-emerald-800 bg-emerald-950/20 p-2 text-xs leading-5 text-emerald-200">Local partition replicas</p></div>)}</div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2"><div data-platform-kafka-control="kraft" className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-xs leading-5 text-sky-200">Control plane: KRaft controller quorum manages metadata.</div><div data-platform-kafka-storage="optional-tier" className="min-w-0 rounded-xl border border-dashed border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Optional remote tier: older segments through a configured storage implementation.</div></div>
    <figcaption className={caption}>Tiering changes storage options without making this identical to Pulsar's broker/BookKeeper split. See <a href="https://kafka.apache.org/44/design/design/" target="_blank" rel="noreferrer" className={linkClass}>Kafka log and replication design</a> and <a href="https://kafka.apache.org/44/operations/tiered-storage/" target="_blank" rel="noreferrer" className={linkClass}>remote-tier requirements</a>.</figcaption>
  </figure>;

  if (name === "pulsar-comparison-pulsar-architecture") return <figure aria-label="Persistent Pulsar topic layout: producers and consumers connect to a serving layer of brokers. Brokers use a separate BookKeeper pool of bookies for durable messages and a metadata service for coordination. Broker caches and ownership still exist. Optional offload is separate; displayed node counts do not specify quorum or replication settings." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Pulsar: serving and persistent storage are separate pools</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Persistent topics · illustrative node counts, not quorum settings</p>
    <div className="grid gap-2 sm:grid-cols-2">{["Producers publish", "Consumers receive"].map(role => <div key={role} className="rounded-lg border border-sky-800 bg-sky-950/20 p-3 text-center text-xs font-semibold text-sky-200">{role}</div>)}</div>
    <p aria-hidden="true" className="py-2 text-center text-neutral-400">↕ Client requests and records ↕</p>
    <div className="rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="mb-3 text-xs font-semibold text-sky-200">Broker serving pool · caches, dispatch, and ownership</p><div className="grid grid-cols-2 gap-2">{[1, 2].map(broker => <div key={broker} data-platform-pulsar-broker={broker} className="min-w-0 rounded-lg border border-neutral-600 p-3 text-center text-xs text-white">Broker {broker}</div>)}</div></div>
    <p aria-hidden="true" className="py-2 text-center text-neutral-400">↕ Durable message storage ↕</p>
    <div className="rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><p className="mb-3 text-xs font-semibold text-emerald-200">BookKeeper storage pool</p><div className="grid grid-cols-3 gap-2">{[1, 2, 3].map(bookie => <div key={bookie} data-platform-pulsar-bookie={bookie} className="min-w-0 rounded-lg border border-neutral-600 p-2 text-center text-xs leading-5 text-white">Bookie {bookie}</div>)}</div></div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2"><div data-platform-pulsar-control="metadata" className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-xs leading-5 text-sky-200">Metadata services coordinate ownership and configuration; topology is deployment-specific.</div><div data-platform-pulsar-storage="optional-tier" className="min-w-0 rounded-xl border border-dashed border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Optional tiered-storage offload needs its own configuration and operations.</div></div>
    <figcaption className={caption}>Scaling and recovery still depend on topic ownership, storage capacity, caches, and metadata health. See the <a href="https://pulsar.apache.org/docs/4.1.x/concepts-architecture-overview/" target="_blank" rel="noreferrer" className={linkClass}>Pulsar persistent-storage architecture</a> and <a href="https://pulsar.apache.org/docs/4.1.x/schema-understand/" target="_blank" rel="noreferrer" className={linkClass}>integrated schema model</a>.</figcaption>
  </figure>;

  if (name === "pulsar-comparison-cdc-pipeline") return <figure aria-label="Illustrative Kafka preference for an established CDC stack: source databases feed Debezium on Kafka Connect, then Kafka, then Spark Structured Streaming, then an Iceberg table. The example has 100 databases, 5,000 tables, a peak of 200,000 events per second, and seven-day retention in one AWS region across availability zones. These are requirements, not measured capacity or exactly-once proof." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Reuse an established CDC and processing stack</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Example requirements: 100 databases · 5,000 tables · 200,000 events/s peak</p>
    <ol className="space-y-2">{[
      { role: "source", title: "Source databases", detail: "Supported database logs, snapshots, and change events" },
      { role: "capture", title: "Debezium on Kafka Connect", detail: "Capture and publish changes through tested connectors" },
      { role: "log", title: "Kafka", detail: "Retained partitioned event log and independent readers" },
      { role: "processing", title: "Spark Structured Streaming", detail: "Decode, validate, transform, and recover from checkpoints" },
      { role: "sink", title: "Apache Iceberg", detail: "Table writes through the selected compatible sink path" },
    ].map((item, index) => <li key={item.role} data-platform-cdc-stage={item.role} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{index + 1}. {item.title}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{item.detail}</p></li>)}</ol>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Single region, multiple AZs · seven-day retention target · benchmark the complete path, including sink recovery.</p>
    <figcaption className={caption}>This is an integration choice, not proof that Pulsar cannot serve CDC or that the diagram guarantees exactly-once effects. See <a href="https://debezium.io/documentation/reference/stable/architecture.html" target="_blank" rel="noreferrer" className={linkClass}>Debezium deployment models</a>, <a href="https://spark.apache.org/docs/3.5.7/structured-streaming-kafka-integration.html" target="_blank" rel="noreferrer" className={linkClass}>Spark Kafka integration</a>, <a href="https://kafka.apache.org/44/streams/architecture/" target="_blank" rel="noreferrer" className={linkClass}>Kafka Streams architecture</a>, and <a href="https://pulsar.apache.org/docs/4.1.x/functions-overview/" target="_blank" rel="noreferrer" className={linkClass}>Pulsar Functions</a>.</figcaption>
  </figure>;

  return null;
}
