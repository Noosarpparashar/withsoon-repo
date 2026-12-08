import { KafkaDuplicateDestinationExplorer, KafkaDuplicateRebalanceExplorer } from "./KafkaDuplicateRecordTools";
import KafkaIdempotentProducerDiagram from "./KafkaIdempotentProducerDiagrams";
import KafkaDeliveryDiagram from "./KafkaDeliveryDiagrams";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
export const KAFKA_DUPLICATE_RECORD_DIAGRAM_NAMES = ["duplicate-record-identity", "duplicate-producer-retry", "duplicate-rebalance-replay", "duplicate-transaction-boundary", "duplicate-destination-replay", "duplicate-streaming-scope"];
export default function KafkaDuplicateRecordDiagram({ name }: { name: string }) {
  if (name === "duplicate-producer-retry") return <KafkaIdempotentProducerDiagram name="idempotent-lost-acknowledgment" />;
  if (name === "duplicate-rebalance-replay") return <KafkaDuplicateRebalanceExplorer />;
  if (name === "duplicate-transaction-boundary") return <KafkaDeliveryDiagram name="delivery-transaction-boundary" />;
  if (name === "duplicate-destination-replay") return <KafkaDuplicateDestinationExplorer />;
  if (name === "duplicate-record-identity") return <figure aria-label="Distinguish repeated production from replay and expected fan-out. One logical event at offsets 100 and 101 is two appends; offset 100 handled twice is record replay; two independent groups each handling offset 100 can be intended behavior." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Compare logical identity and full Kafka record identity</p><div className="grid gap-3 sm:grid-cols-3">{[
      { kind: "production", title: "Multiple appends", records: ["EVT-1001 · P0 · offset 100", "EVT-1001 · P0 · offset 101"], detail: "Two stored records may represent one logical event." },
      { kind: "replay", title: "Same record replayed", records: ["Attempt 1 · P0 · offset 100", "Attempt 2 · P0 · offset 100"], detail: "One stored record; multiple processing attempts." },
      { kind: "fanout", title: "Expected independent groups", records: ["Group A · P0 · offset 100", "Group B · P0 · offset 100"], detail: "Separate intended business operations can each consume it." },
    ].map(item => <div key={item.kind} data-duplicate-identity={item.kind} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{item.title}</p>{item.records.map(record => <p key={record} className="mt-3 rounded-lg border border-neutral-600 p-2 text-xs leading-5 text-white">{record}</p>)}<p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}</div><figcaption className={caption}>Illustrative same-cluster, same-topic-lifecycle records. Include cluster, topic lifecycle, partition, offset, stable event ID, business scope, and sink evidence in real investigations. Similar IDs can also be collisions or intentional routing, so these are observations to investigate. See <a href="https://kafka.apache.org/44/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">record identity and group progress</a>.</figcaption>
  </figure>;
  if (name === "duplicate-streaming-scope") return <figure aria-label="Three distinct streaming protections: a checkpoint recovers compatible query progress and state; watermark deduplication retains bounded event identity; a replay-safe destination protocol protects the final effect across its supported replay horizon. None is a universal replacement for the others." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Checkpoint recovery, bounded deduplication, and sink replay protection have different jobs</p><div className="grid gap-3 sm:grid-cols-3">{[
      ["Checkpoint", "Recover compatible query progress and state", "Preserve its identity and durable storage; a new checkpoint can start a different replay."],
      ["Watermark deduplication", "Recognize covered duplicate event IDs while retaining bounded state", "State can be evicted; too-late events can be dropped. It is not permanent historical deduplication."],
      ["Destination protocol", "Prevent repeated intended effects across the required replay horizon", "Use retained identity, safe keys, atomic conditional effects, or appropriate version-aware writes."],
    ].map(([title, purpose, limit]) => <div key={title} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{title}</p><p className="mt-3 text-sm font-semibold leading-6 text-white">{purpose}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{limit}</p></div>)}</div><figcaption className={caption}>A scope comparison, not a prediction of an exact eviction batch. Choose event-time delay and destination identity retention from the replay contract. See <a href="https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.dropDuplicatesWithinWatermark.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">Spark's bounded deduplication API</a> and <a href="https://iceberg.apache.org/docs/latest/spark-writes/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Iceberg MERGE semantics</a>.</figcaption>
  </figure>;
  return null;
}
