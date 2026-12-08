import KafkaPartitionCountCalculator from "./KafkaPartitionCountCalculator";
import { KafkaConsumerAssignmentSimulator } from "./KafkaPartitionSimulators";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
export const KAFKA_PARTITION_COUNT_DIAGRAM_NAMES = ["partition-count-bounds", "partition-count-calculator", "partition-count-consumer-assignment", "partition-count-key-expansion"];

export default function KafkaPartitionCountDiagram({ name }: { name: string }) {
  if (name === "partition-count-calculator") return <KafkaPartitionCountCalculator />;
  if (name === "partition-count-consumer-assignment") return <KafkaConsumerAssignmentSimulator initialPartitions={12} initialConsumers={16} showAssignmentShare />;
  if (name === "partition-count-bounds") return <figure aria-label="Partition count example: fifty producer-side partitions, one hundred consumer-side, one hundred thirty with thirty percent extra capacity, rounded to one hundred thirty-two for twelve brokers. One hundred forty-four is an optional extra twelve-partition margin." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">The largest constraint sets the starting point</p>
    <ol className="grid gap-3 sm:grid-cols-2">{[
      { label: "Producer bound", value: 50, formula: "1,000 MB/s ÷ 20 MB/s" },
      { label: "Consumer bound", value: 100, formula: "1,000 MB/s ÷ 10 MB/s" },
      { label: "Throughput + 30%", value: 130, formula: "max(50, 100) × 1.3" },
      { label: "Optional broker-multiple rounding", value: 132, formula: "ceil(130 ÷ 12) × 12" },
    ].map(item => <li key={item.label} data-partition-count-bound={item.value} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-xs font-semibold leading-5 text-sky-200">{item.label}</p><p className="mt-2 text-2xl font-semibold text-white">{item.value}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{item.formula}</p></li>)}</ol>
    <p className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-sm leading-6 text-emerald-200">132 partitions · RF3 · 396 replicas · ideal averages of 11 leaders and 33 replicas per broker.</p>
    <p className="mt-3 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">144 = 132 + 12: an explicit extra margin, not the next multiple above 130. The 50-consumer floor is already satisfied.</p>
    <figcaption className={caption}>Illustrative arithmetic, not benchmark results. Broker multiples are a planning preference; replica placement and actual traffic need independent validation. See <a href="https://docs.confluent.io/kafka/operations-tools/partition-determination.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">Confluent's partition-count formula</a>.</figcaption>
  </figure>;
  if (name === "partition-count-key-expansion") return <figure aria-label="Illustrative hash routing when expanding from four to eight partitions. Hash twenty-five remains in partition one. Hash twenty-nine moves from partition one to partition five for newly produced records. Existing records are not moved." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Expansion can change where new records for a key go</p>
    <div className="grid gap-3 sm:grid-cols-2">{[25, 29].map(hash => <div key={hash} data-expansion-hash={hash} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">Hypothetical positive hash: {hash}</p><p className="mt-3 rounded-lg border border-neutral-600 p-3 text-sm leading-6">Before: {hash} % 4 = <strong>P{hash % 4}</strong></p><p className="my-2 text-center text-neutral-400" aria-hidden="true">↓</p><p className="rounded-lg border border-neutral-600 p-3 text-sm leading-6">New records: {hash} % 8 = <strong>P{hash % 8}</strong></p><p className="mt-3 text-xs leading-5 text-neutral-300">{hash % 4 === hash % 8 ? "Same destination in this example." : "Destination changes; old records remain in P1."}</p></div>)}</div>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">A key spanning old and new partitions loses automatic partition-level ordering across its full history. Plan ordering-sensitive expansion or migration.</p>
    <figcaption className={caption}>Simplified positive-hash modulo model; these are not hashes of named business keys. See <a href="https://kafka.apache.org/44/operations/basic-kafka-operations/#modifying-topics" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka's partition expansion considerations</a>.</figcaption>
  </figure>;
  return null;
}
