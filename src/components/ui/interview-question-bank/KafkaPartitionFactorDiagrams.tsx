import { KafkaPartitionGrowthCalculator, KafkaPartitionSkewExplorer } from "./KafkaPartitionFactorTools";
import { KafkaConsumerAssignmentSimulator } from "./KafkaPartitionSimulators";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
export const KAFKA_PARTITION_FACTOR_DIAGRAM_NAMES = ["partition-factors-consumer-assignment", "partition-factors-ordering", "partition-factors-growth-routing", "partition-factors-key-skew", "partition-factors-sizing-calculator"];

export default function KafkaPartitionFactorDiagram({ name }: { name: string }) {
  if (name === "partition-factors-consumer-assignment") return <KafkaConsumerAssignmentSimulator initialPartitions={12} initialConsumers={20} showAssignmentShare />;
  if (name === "partition-factors-key-skew") return <KafkaPartitionSkewExplorer />;
  if (name === "partition-factors-sizing-calculator") return <KafkaPartitionGrowthCalculator />;
  if (name === "partition-factors-ordering") return <figure aria-label="Ordering choices: one partition gives topic-wide append order, while account keys place each account's events together and let different accounts run independently. Neither approach automatically establishes event-time or processing-completion order." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Choose the business ordering boundary before scaling</p>
    <div className="grid gap-3 sm:grid-cols-2"><div className="min-w-0 rounded-xl border border-amber-800 bg-amber-950/20 p-3"><p className="text-sm font-semibold text-amber-200">Topic-wide log order</p><p className="mt-3 rounded-lg border border-neutral-600 p-3 text-sm leading-6">P0: A1 → B1 → A2 → B2</p><p className="mt-3 text-xs leading-5 text-neutral-300">One partition. Standard-group partition parallelism is limited to one assigned member.</p></div><div className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">Per-account order</p><p className="mt-3 rounded-lg border border-neutral-600 p-3 text-sm leading-6">P0: Account A · A1 → A2</p><p className="mt-3 rounded-lg border border-neutral-600 p-3 text-sm leading-6">P1: Account B · B1 → B2</p><p className="mt-3 text-xs leading-5 text-neutral-300">Illustrative stable key mapping. No order is promised between A and B.</p></div></div>
    <figcaption className={caption}>Append order is not event-time order. Preserve processing order and use consistent routing plus safe producer retry settings. See <a href="https://kafka.apache.org/44/configuration/producer-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">producer partitioning and idempotence</a>.</figcaption>
  </figure>;
  if (name === "partition-factors-growth-routing") return <figure aria-label="A hypothetical traffic forecast doubles from one hundred thousand to eight hundred thousand events per second, requiring ten, twenty, forty, and eighty partitions at ten thousand events per second each. Separately, hash twelve thousand three hundred forty-five maps to partitions five, five, fifteen, and twenty-five as the partition count changes to ten, twenty, thirty, and forty." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Size a planning horizon; plan routing changes too</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Throughput-only forecast · 10,000 events/s per partition · no reserve included</p>
    <ol className="grid gap-3 sm:grid-cols-2">{[100000, 200000, 400000, 800000].map((rate, year) => <li key={year} data-growth-year={year} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-xs font-semibold text-sky-200">{year === 0 ? "Current" : `Year ${year}`}</p><p className="mt-2 text-lg font-semibold text-white">{rate.toLocaleString("en-US")} events/s</p><p className="mt-2 text-xs text-neutral-300">{rate / 10000} partitions</p></li>)}</ol>
    <p className="mb-3 mt-5 text-sm font-semibold text-white">Separate routing example: positive hash 12345</p>
    <div className="grid gap-3 sm:grid-cols-2">{[10, 20, 30, 40].map(count => <div key={count} data-growth-hash-partitions={count} data-growth-hash-destination={12345 % count} className="min-w-0 rounded-xl border border-neutral-600 p-3"><p className="text-xs text-neutral-300">{count} partitions</p><p className="mt-2 text-sm font-semibold text-white">12345 % {count} = P{12345 % count}</p></div>)}</div>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">24 or 32 partitions cover only part of this forecast. Expansion does not redistribute old records and can move new records for an existing key.</p>
    <figcaption className={caption}>Two independent arithmetic examples; the routing counts are not the forecast counts. Hypothetical hash, not an actual customer key. See <a href="https://kafka.apache.org/44/operations/basic-kafka-operations/#modifying-topics" target="_blank" rel="noreferrer" className="text-sky-300 underline">partition expansion behavior</a>.</figcaption>
  </figure>;
  return null;
}
