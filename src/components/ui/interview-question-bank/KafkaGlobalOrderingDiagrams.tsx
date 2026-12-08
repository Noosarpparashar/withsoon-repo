const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";

export const KAFKA_GLOBAL_ORDERING_DIAGRAM_NAMES = ["global-single-partition-pipeline", "global-application-sequence-buffer"];

export default function KafkaGlobalOrderingDiagram({ name }: { name: string }) {
  if (name === "global-single-partition-pipeline") return (
    <figure aria-label="All producers write ordered-events partition zero. Its illustrative log has M1 to M5 at offsets zero to four. Replication factor three means one leader replica and two follower replicas of P0. One member per standard consumer group owns this topic's partition; the application must preserve the required processing effect order." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">ordered-events · one partition, one append sequence</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Record labels show append order, not event creation time</p>
      <div className="rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-center text-sm font-semibold text-sky-200">All topic producers → P0 leader</div>
      <ol className="my-3 grid grid-cols-5 gap-1.5">
        {[1, 2, 3, 4, 5].map((record, offset) => <li key={record} data-global-log-record={`M${record}`} data-global-log-offset={offset} className="min-w-0 rounded-lg border border-sky-800 p-2 text-center"><p className="font-mono text-xs font-semibold text-sky-200">M{record}</p><p className="mt-2 text-[10px] leading-4 text-neutral-400">Offset {offset}</p></li>)}
      </ol>
      <div className="grid grid-cols-3 gap-2">
        {["Leader", "Follower", "Follower"].map((role, index) => <div key={index} data-global-replica={index + 1} className="min-w-0 rounded-lg border border-neutral-600 p-2 text-center text-xs leading-5"><p className="font-semibold text-white">Broker {index + 1}</p><p className="text-neutral-400">P0 · {role}</p></div>)}
      </div>
      <p className="mt-2 text-xs leading-5 text-neutral-400">Three replicas protect the same log; they do not split its write load into three partitions.</p>
      <p aria-hidden="true" className="py-3 text-center text-neutral-400">↓ Forward reads follow P0 offset order ↓</p>
      <div data-global-assigned-member="one" className="rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-center"><p className="text-sm font-semibold text-emerald-200">One assigned member in each standard group</p><p className="mt-2 text-xs leading-5 text-neutral-300">Preserve the required effect order in application processing. Other groups can read independently.</p></div>
      <figcaption className={caption}>Dense offsets and broker placement are illustrative. See <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className={linkClass}>partition ownership and reading</a>, <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className={linkClass}>topic creation and partition changes</a>, and <a href="https://kafka.apache.org/41/configuration/producer-configs/" target="_blank" rel="noreferrer" className={linkClass}>producer retry settings</a>.</figcaption>
    </figure>
  );

  if (name === "global-application-sequence-buffer") return (
    <figure aria-label="Conceptual application protocol, not Kafka offset ordering: the next required global sequence is one. Records arrive as one, three, two. Emit one, hold three while waiting for two, then emit two and three. A strict sequencer needs durable progress and a gap-resolution policy; these sequence values are not Kafka partition offsets." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Across partitions, an application must define the sequence</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Illustration assumes an agreed sequence with next required position 1</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { step: 1, arrival: "Sequence 1", action: "Emit 1", waiting: "Next required: 2" },
          { step: 2, arrival: "Sequence 3", action: "Hold 3 in the buffer", waiting: "Still waiting for 2" },
          { step: 3, arrival: "Sequence 2", action: "Emit 2, then buffered 3", waiting: "Next required: 4" },
        ].map(item => <div key={item.step} data-global-buffer-step={item.step} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-xs leading-5 text-neutral-400">Arrival {item.step}</p><p className="mt-2 text-sm font-semibold text-sky-200">{item.arrival}</p><p className="mt-3 text-xs leading-5 text-white">{item.action}</p><p className="mt-2 text-xs leading-5 text-neutral-400">{item.waiting}</p></div>)}
      </div>
      <div className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3"><p className="mb-3 text-center text-sm font-semibold text-emerald-200">Ordered application output</p><ol className="grid grid-cols-3 gap-2">{[1, 2, 3].map(sequence => <li key={sequence} data-global-output-sequence={sequence} className="rounded-lg border border-emerald-800 p-2 text-center font-mono text-sm text-white">{sequence}</li>)}</ol></div>
      <div className="mt-3 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">If 2 never arrives, strict processing must wait or use a coordinated gap-resolution rule. A timeout or watermark alone cannot promise complete order for arbitrarily late records.</div>
      <figcaption className={caption}>This is an illustrative application contract, not a built-in Kafka cross-partition ordering feature. Kafka offsets remain partition-local; see <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className={linkClass}>offsets and consumer positions</a>.</figcaption>
    </figure>
  );

  return null;
}
