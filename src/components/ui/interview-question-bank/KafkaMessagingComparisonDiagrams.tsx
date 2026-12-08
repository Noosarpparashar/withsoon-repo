const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
export const KAFKA_MESSAGING_COMPARISON_DIAGRAM_NAMES = ["messaging-queue-log-comparison"];

export default function KafkaMessagingComparisonDiagram({ name }: { name: string }) {
  if (name !== "messaging-queue-log-comparison") return null;
  return <figure aria-label="Conventional work-queue consumption versus a retained Kafka log. A producer sends A, B, and C. After a worker successfully acknowledges A, the conventional queue keeps B and C, not A. In the Kafka standard consumer-group example, the group commits next offset one after processing offset zero A, while offsets zero A, one B, and two C remain in the retained log. The committed position does not delete A." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Acknowledge queued work or advance a position in retained history</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Conceptual successful-processing examples · replication, expiry, and failures omitted</p>
    <div className="grid gap-4 sm:grid-cols-2">
      <div data-messaging-model="queue" className="min-w-0 rounded-xl border border-amber-800 bg-amber-950/20 p-3">
        <p className="text-sm font-semibold text-amber-200">Conventional work queue</p>
        <ol className="mt-3 space-y-3 text-xs leading-5">
          <li className="rounded-lg border border-neutral-600 p-3"><span className="font-semibold text-white">1. Publish</span><p className="mt-1">Producer → queue: A, B, C</p></li>
          <li className="rounded-lg border border-neutral-600 p-3"><span className="font-semibold text-white">2. Deliver and acknowledge</span><p className="mt-1">Worker completes A and acknowledges it.</p></li>
          <li className="rounded-lg border border-amber-800 p-3"><span className="font-semibold text-white">3. Remaining queue data</span><div className="mt-2 flex flex-wrap gap-2">{["B","C"].map(record=><span key={record} data-messaging-queue-record={record} className="rounded border border-amber-800 px-3 py-1">{record}</span>)}</div><p className="mt-2 text-neutral-300">A leaves this queue after successful acknowledgment.</p></li>
        </ol>
      </div>
      <div data-messaging-model="log" className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3">
        <p className="text-sm font-semibold text-sky-200">Kafka retained partition log</p>
        <ol className="mt-3 space-y-3 text-xs leading-5">
          <li className="rounded-lg border border-neutral-600 p-3"><span className="font-semibold text-white">1. Append</span><p className="mt-1">Producer → log: 0:A, 1:B, 2:C</p></li>
          <li className="rounded-lg border border-neutral-600 p-3"><span className="font-semibold text-white">2. Process and commit progress</span><p className="mt-1">Group finishes A; saves next offset 1.</p></li>
          <li className="rounded-lg border border-sky-800 p-3"><span className="font-semibold text-white">3. Retained log data</span><div className="mt-2 flex flex-wrap gap-2">{["A","B","C"].map((record,offset)=><span key={record} data-messaging-log-offset={offset} data-messaging-log-record={record} className="rounded border border-sky-800 px-2 py-1">{offset}:{record}</span>)}</div><p className="mt-2 text-neutral-300">A remains until the cleanup policy removes it.</p></li>
        </ol>
      </div>
    </div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Standard consumer groups versus conventional acknowledged queues, not all modes of every product. Committing an offset is assumed to follow completed work here; it does not prove external business effects are exactly once. See <a href="https://kafka.apache.org/41/getting-started/introduction/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka's retained log</a>, <a href="https://www.rabbitmq.com/docs/confirms" target="_blank" rel="noreferrer" className="text-sky-300 underline">queue acknowledgments</a>, <a href="https://www.rabbitmq.com/docs/exchanges" target="_blank" rel="noreferrer" className="text-sky-300 underline">routing</a>, <a href="https://www.rabbitmq.com/docs/priority" target="_blank" rel="noreferrer" className="text-sky-300 underline">queue priorities</a>, <a href="https://www.rabbitmq.com/docs/streams" target="_blank" rel="noreferrer" className="text-sky-300 underline">RabbitMQ Streams</a>, and <a href="https://kafka.apache.org/41/design/design/#share-groups" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka 4.1 share groups</a>.</figcaption>
  </figure>;
}
