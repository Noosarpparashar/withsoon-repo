export const KAFKA_DATA_LOSS_DIAGRAM_NAMES = ["data-loss-protection-layers"];

export default function KafkaDataLossDiagram({ name }: { name: string }) {
  if (name !== "data-loss-protection-layers") return null;

  return (
    <figure aria-label="Data-loss protection spans a recoverable event source, producer delivery confirmation, replicated Kafka storage and retention, and consumer durable effects before safe progress commits. Each boundary needs recovery; producer idempotence alone does not protect all downstream business effects." className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
      <p className="mb-2 text-sm font-semibold text-white">Protect the event across every handoff</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Durability, replay, and processing progress are separate responsibilities</p>
      <div className="rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-center"><p className="text-sm font-semibold text-amber-200">Recoverable source / durable outbox</p><p className="mt-2 text-xs leading-5 text-neutral-300">An event existing only in a producer buffer can disappear before confirmed delivery.</p></div>
      <p aria-hidden="true" className="py-3 text-center text-neutral-400">↓ Deliver, preserve, process, then save safe progress ↓</p>
      <ol className="grid gap-3 sm:grid-cols-3">
        {[
          { layer: "producer", title: "1. Producer", detail: "Observe delivery results. Handle retry exhaustion and unsent events.", scope: "acks=all · supported idempotent retries" },
          { layer: "broker", title: "2. Kafka storage", detail: "Verify replicas, effective minimum ISR, elections, and replay retention.", scope: "Copies across actual failure domains" },
          { layer: "consumer", title: "3. Consumer + sink", detail: "Finish durable effects before saving corresponding safe progress.", scope: "Replay-safe output · coordinated commits" },
        ].map(item => <li key={item.layer} data-loss-protection-layer={item.layer} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{item.title}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p><p className="mt-3 rounded border border-neutral-600 p-2 text-xs leading-5 text-white">{item.scope}</p></li>)}
      </ol>
      <figcaption className="mt-3 text-xs leading-5 text-neutral-400">A configuration at one layer does not replace recovery at the others. See <a href="https://kafka.apache.org/41/configuration/producer-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">producer delivery settings</a>, <a href="https://kafka.apache.org/41/configuration/topic-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">topic replication and retention</a>, <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">consumer progress coordination</a>, and <a href="https://kafka.apache.org/41/operations/eligible-leader-replicas/" target="_blank" rel="noreferrer" className="text-sky-300 underline">ELR-aware election and configuration</a>.</figcaption>
    </figure>
  );
}
