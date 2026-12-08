const groups = [
  { id: "billing", label: "Billing", purpose: "Payment processing" },
  { id: "analytics", label: "Analytics", purpose: "Business reporting" },
  { id: "notifications", label: "Notifications", purpose: "Customer notifications" },
  { id: "fraud-detection", label: "Fraud Detection", purpose: "Fraud monitoring" },
];

export const KAFKA_TOPIC_GROUP_CAPACITY_DIAGRAM_NAMES = ["topic-four-consumer-groups"];

export default function KafkaTopicGroupCapacityDiagram({ name }: { name: string }) {
  if (name !== "topic-four-consumer-groups") return null;

  return (
    <figure
      aria-label="One orders topic has three logical partitions. Billing, Analytics, Notifications, and Fraud Detection each independently cover all three partitions. If each group reads the same one thousand records once, that is four thousand logical record deliveries across groups, with no separate topic copy per group."
      className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5"
    >
      <p className="mb-2 text-sm font-semibold text-white">Three partitions can serve four independent groups</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Group-level coverage; individual members and replicas omitted</p>
      <div className="rounded-xl border border-sky-800 bg-sky-950/20 p-3">
        <p className="mb-3 text-center text-sm font-semibold text-sky-200">orders · one shared logical topic</p>
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map(partition => (
            <div key={partition} data-group-capacity-topic-partition={partition} className="rounded-lg border border-sky-800 p-2 text-center font-mono text-xs leading-5">P{partition}</div>
          ))}
        </div>
      </div>
      <p aria-hidden="true" className="py-3 text-center text-neutral-400">↓ Separate group assignments and positions ↓</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {groups.map(group => (
          <div key={group.id} data-topic-capacity-group={group.id} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3">
            <p className="text-sm font-semibold text-emerald-200">{group.label}</p>
            <p className="mt-1 text-xs leading-5 text-neutral-300">{group.purpose}</p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {[0, 1, 2].map(partition => (
                <span key={partition} data-capacity-group-partition={partition} className="rounded border border-emerald-800 p-1 text-center font-mono text-xs leading-5">P{partition}</span>
              ))}
            </div>
            <p className="mt-3 text-xs leading-5 text-neutral-300">Can read the same 1,000-record range</p>
          </div>
        ))}
      </div>
      <div className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-center">
        <p data-group-capacity-deliveries="4000" className="text-sm font-semibold leading-6 text-amber-200">4 groups × 1,000 records = 4,000 logical deliveries</p>
        <p className="mt-2 text-xs leading-5 text-neutral-300">Assumes each group reads that range once. More readers add load; they do not create four topic copies.</p>
      </div>
      <figcaption className="mt-3 text-xs leading-5 text-neutral-400">
        Starting positions, access, isolation, and retention determine available records. Replay can add deliveries. See{" "}
        <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">group consumption and positions</a>,{" "}
        <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className="text-sky-300 underline">shared logs, retention, and quotas</a>, and{" "}
        <a href="https://kafka.apache.org/41/configuration/broker-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">broker and group-size configuration</a>.
      </figcaption>
    </figure>
  );
}
