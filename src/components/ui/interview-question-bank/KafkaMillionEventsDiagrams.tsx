import KafkaMillionEventsCalculator from "./KafkaMillionEventsCalculator";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";
export const KAFKA_MILLION_EVENTS_DIAGRAM_NAMES = ["million-events-zone-architecture", "million-events-sizing-bounds", "million-events-network-fanout", "million-events-burst-recovery", "million-events-storage-tiers", "million-events-capacity-calculator"];

export default function KafkaMillionEventsDiagram({ name }: { name: string }) {
  if (name === "million-events-capacity-calculator") return <KafkaMillionEventsCalculator />;

  if (name === "million-events-zone-architecture") return <figure aria-label="Illustrative three-zone Kafka candidate: each zone has fifteen data brokers and one dedicated KRaft controller, totaling forty-five brokers and three controllers. A sample partition P0 has one replica per zone. The logical input has six hundred partitions and eighteen hundred replicas. Three independent full-stream groups need separate processing capacity. Node counts are estimates, not measured capacity." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Candidate design: 45 data brokers, 3 controllers, 3 zones</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">600 logical input partitions · 1,800 replicas · illustrated P0 placement only</p>
    <div className="rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-center text-xs font-semibold leading-5 text-sky-200">Producer fleet → tested Kafka admission path</div>
    <div className="mt-3 grid gap-3 sm:grid-cols-3">{[1, 2, 3].map(zone => <div key={zone} data-million-zone={zone} data-million-zone-brokers={15} data-million-zone-controllers={1} className="min-w-0 rounded-xl border border-neutral-600 p-3"><p className="text-sm font-semibold text-white">AZ {zone}</p><p className="mt-3 rounded-lg border border-sky-800 p-2 text-xs leading-5 text-sky-200">15 data brokers</p><p className="mt-2 rounded-lg border border-neutral-700 p-2 text-xs leading-5">1 dedicated controller</p><p className="mt-3 rounded-lg border border-emerald-800 bg-emerald-950/20 p-2 text-xs leading-5 text-emerald-200">P0: {zone === 1 ? "illustrative leader" : "follower replica"}</p></div>)}</div>
    <div className="mt-3 rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-xs leading-5 text-sky-200">Independent consumer groups → separately sized workers and destinations</div>
    <p className="mt-3 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">One zone lost: 30 data brokers and 2 controllers remain. Service still depends on healthy ISR, safe leadership, quorum, and adequate surviving resources.</p>
    <figcaption className={caption}>Counts do not establish a 99.99% SLA. Verify actual failure-domain placement and recovery. See <a href="https://kafka.apache.org/44/operations/basic-kafka-operations/#balancing-replicas-across-racks" target="_blank" rel="noreferrer" className={linkClass}>rack-aware placement</a> and <a href="https://kafka.apache.org/44/configuration/broker-configs/" target="_blank" rel="noreferrer" className={linkClass}>broker defaults and overrides</a>.</figcaption>
  </figure>;

  if (name === "million-events-sizing-bounds") return <figure aria-label="Hypothetical sizing arithmetic. Producer partition bound is one hundred, consumer task bound four hundred, and fifty-percent margin yields six hundred partitions. Raw replica-write budget three thousand MB per second divided by one hundred five per broker needs twenty-nine active equivalents. Zone margin and balanced placement yield forty-five. Compressed storage eight hundred sixty-four TB divided by twenty-four per broker needs thirty-six. Select forty-five before other constraints are tested." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Several bounds, one candidate—not a universal broker count</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Hypothetical benchmark inputs · baseline only</p>
    <dl className="grid gap-3 sm:grid-cols-2">{[
      { key: "producer-partitions", title: "Producer partition bound", calculation: "1,000 MB/s ÷ 10 MB/s", result: "100" },
      { key: "consumer-tasks", title: "Consumer task bound", calculation: "1,000,000 events/s ÷ 2,500", result: "400" },
      { key: "partition-margin", title: "Larger bound + 50%", calculation: "max(100, 400) × 1.5", result: "600 partitions" },
      { key: "write-brokers", title: "Write + zone budget", calculation: "ceil(3,000 / 105) = 29; then zone margin and equal distribution", result: "45 brokers" },
      { key: "storage-brokers", title: "Compressed local-disk budget", calculation: "ceil(864 TB ÷ 24 TB)", result: "36 brokers" },
      { key: "selected", title: "Binding candidate", calculation: "max(45, 36), before other bottlenecks", result: "45 brokers" },
    ].map(item => <div key={item.key} data-million-sizing-bound={item.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><dt className="text-xs font-semibold leading-5 text-sky-200">{item.title}</dt><dd className="mt-2 text-xl font-semibold text-white">{item.result}</dd><p className="mt-3 text-xs leading-5 text-neutral-300">{item.calculation}</p></div>)}</dl>
    <figcaption className={caption}>All values require representative measurement. CPU, network, skew, fan-out, peaks, and recovery can raise the result. See <a href="https://kafka.apache.org/44/operations/hardware-and-os/" target="_blank" rel="noreferrer" className={linkClass}>hardware and storage considerations</a>.</figcaption>
  </figure>;

  if (name === "million-events-network-fanout") return <figure aria-label="Directional cluster data-transfer estimates for RF3 and three full-stream consumer groups. Without compression, producer ingress is one thousand, follower transfer two thousand, consumer transfer three thousand, total broker ingress three thousand, and total egress five thousand MB per second. With preserved three-to-one compression those values divide by three. Ingress and egress are separate directions, not separate logical application streams." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Count replication and consumer fan-out by direction</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Cluster totals · RF3 · 3 full-stream groups · excludes protocol and recovery overhead</p>
    <div className="grid gap-3 sm:grid-cols-2">{[{ mode: "raw", title: "No compression", divisor: 1 }, { mode: "compressed", title: "Preserved 3:1 compression", divisor: 3 }].map(scenario => <div key={scenario.mode} data-million-network-mode={scenario.mode} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="mb-3 text-sm font-semibold leading-6 text-sky-200">{scenario.title}</p><dl className="space-y-3">{[{ key: "producer", label: "Producer transfer", rate: 1000 }, { key: "replication", label: "Follower transfer", rate: 2000 }, { key: "consumer", label: "All consumer groups", rate: 3000 }, { key: "ingress", label: "Broker ingress total", rate: 3000 }, { key: "egress", label: "Broker egress total", rate: 5000 }].map(item => <div key={item.key} data-million-network-direction={item.key} data-million-network-rate={item.rate / scenario.divisor}><dt className="text-xs leading-5 text-neutral-400">{item.label}</dt><dd className="mt-1 text-sm font-semibold text-white">{(item.rate / scenario.divisor).toLocaleString("en-US", { maximumFractionDigits: 2 })} MB/s</dd></div>)}</dl></div>)}</div>
    <figcaption className={caption}>Broker ingress = producer + follower input; egress = follower + consumer output. Do not add total rows to their component rows. Decoding, CPU, page cache, and storage I/O are separate. See <a href="https://kafka.apache.org/44/design/design/" target="_blank" rel="noreferrer" className={linkClass}>Kafka batching, compression, and replication</a>.</figcaption>
  </figure>;

  if (name === "million-events-burst-recovery") return <figure aria-label="Conditional backlog arithmetic: if two million events per second are accepted for ten minutes while durable processing is one and a half million, backlog grows by three hundred million. After input returns to one million with the same processing capacity, backlog clears in another ten minutes. The forty-five-broker baseline does not itself prove admission capacity for the burst." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Accepted burst first; backlog recovery second</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Constant-rate illustration · sufficient retained input · no scheduling or recovery pauses</p>
    <div className="grid gap-3 sm:grid-cols-2">{[
      { phase: "burst", title: "0–10 minutes: burst", input: "2,000,000 events/s", processing: "1,500,000 events/s", change: "+500,000 events/s", backlog: "300,000,000 at minute 10" },
      { phase: "recovery", title: "10–20 minutes: catch up", input: "1,000,000 events/s", processing: "1,500,000 events/s", change: "−500,000 events/s", backlog: "0 at minute 20" },
    ].map(item => <div key={item.phase} data-million-burst-phase={item.phase} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold leading-6 text-sky-200">{item.title}</p><p className="mt-3 text-xs leading-5 text-neutral-300">Accepted input: {item.input}</p><p className="mt-2 text-xs leading-5 text-neutral-300">Durable processing: {item.processing}</p><p className="mt-3 text-sm font-semibold text-white">{item.change}</p><p className="mt-3 rounded-lg border border-neutral-600 p-2 text-xs leading-5 text-white">Backlog: {item.backlog}</p></div>)}</div>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Peak admission is a separate test. Conservative peak writes are 6,000 MB/s, exceeding the healthy baseline's 4,725 MB/s write budget.</p>
    <figcaption className={caption}>A producer bottleneck or quota can keep some offered work upstream. Rate control is not extra capacity. See <a href="https://kafka.apache.org/44/design/design/#quotas" target="_blank" rel="noreferrer" className={linkClass}>admission and quota behavior</a> and <a href="https://kafka.apache.org/44/configuration/consumer-configs/" target="_blank" rel="noreferrer" className={linkClass}>consumer polling controls</a>.</figcaption>
  </figure>;

  if (name === "million-events-storage-tiers") return <figure aria-label="Illustrative storage boundaries: one-day local Kafka retention budgets one hundred twenty-three point four three TB of provisioned local disk; seven-day total Kafka retention may include a configured remote tier; an independent archive can retain longer history through a separate pipeline. Seven-day local-only budget is eight hundred sixty-four TB. Reducing local retention does not remove throughput constraints or guarantee total-cost savings." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Separate local capacity, Kafka retention, and independent history</p>
    <div className="grid gap-3 sm:grid-cols-3">{[
      { tier: "local", title: "Hot Kafka logs", time: "1 day local", detail: "About 123.43 TB local-disk budget at the example's RF, compression, and utilization." },
      { tier: "remote", title: "Kafka remote tier", time: "7 days total retention", detail: "Includes the local interval. Configure the remote implementation, retention, security, and reads." },
      { tier: "archive", title: "Independent archive", time: "365 days: example policy", detail: "Separate raw/history pipeline with schemas, provenance, access controls, and tested recovery." },
    ].map(item => <div key={item.tier} data-million-storage-tier={item.tier} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{item.title}</p><p className="mt-3 text-sm font-semibold leading-6 text-white">{item.time}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}</div>
    <p className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-xs leading-5 text-emerald-200">Seven-day local-only budget: 864 TB. One-day local budget: 123.43 TB. Local-retention estimate falls 85.7%; object storage and the other broker constraints remain.</p>
    <figcaption className={caption}>No assumption that remote objects have the same physical copy count as local RF3 replicas. A mutable table is not automatically a complete event archive. See <a href="https://kafka.apache.org/44/operations/tiered-storage/" target="_blank" rel="noreferrer" className={linkClass}>Kafka local/total retention and remote-storage requirements</a>.</figcaption>
  </figure>;

  return null;
}
