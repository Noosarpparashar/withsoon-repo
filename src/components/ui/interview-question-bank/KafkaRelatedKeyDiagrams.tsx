import KafkaKeyRoutingSimulator from "./KafkaKeyRoutingSimulator";

export const KAFKA_RELATED_KEY_DIAGRAM_NAMES = ["related-account-partition-affinity", "related-account-modulo-model"];

export default function KafkaRelatedKeyDiagram({ name }: { name: string }) {
  if (name === "related-account-modulo-model") return <KafkaKeyRoutingSimulator entityLabel="ACC101" initialPartitions={3} />;
  if (name !== "related-account-partition-affinity") return null;

  const accounts = [
    { key: "ACC101", partition: 0, events: ["Deposit ₹10,000", "Withdraw ₹2,000", "Withdraw ₹1,000"] },
    { key: "ACC102", partition: 1, events: ["Deposit ₹5,000", "Withdraw ₹500"] },
    { key: "ACC103", partition: 2, events: ["Deposit ₹8,000"] },
  ];

  return (
    <figure aria-label="Illustrative bank-transactions routing: ACC101's three events share partition zero, ACC102's two events share partition one, and ACC103's event uses partition two. These are hypothetical destinations, not computed hashes; other accounts may share the same partitions." className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
      <p className="mb-2 text-sm font-semibold text-white">bank-transactions · stable key-based routing</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Illustrative assignments, with three logical partitions</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {accounts.map(account => (
          <div key={account.key} data-related-account={account.key} data-related-account-partition={account.partition} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3">
            <p className="font-mono text-sm font-semibold text-sky-200">{account.key}</p>
            <p aria-hidden="true" className="py-2 text-center text-neutral-400">↓ Same destination ↓</p>
            <p className="mb-3 text-sm font-semibold text-emerald-200">Partition {account.partition}</p>
            <ol className="space-y-2">
              {account.events.map((event, index) => <li key={event} data-related-account-event={index} className="rounded-lg border border-emerald-800 bg-emerald-950/20 p-2 text-xs leading-5 text-white">{event}</li>)}
            </ol>
          </div>
        ))}
      </div>
      <figcaption className="mt-3 text-xs leading-5 text-neutral-400">
        Match key bytes and partitioners across clients; different keys can share a partition. See{" "}
        <a href="https://github.com/apache/kafka/blob/4.1.2/clients/src/main/java/org/apache/kafka/clients/producer/internals/BuiltInPartitioner.java" target="_blank" rel="noreferrer" className="text-sky-300 underline">Java keyed routing</a>,{" "}
        <a href="https://docs.confluent.io/platform/current/clients/librdkafka/html/md_CONFIGURATION.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">librdkafka partitioners</a>, and{" "}
        <a href="https://docs.confluent.io/platform/current/clients/confluent-kafka-python/html/index.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">Python delivery handling</a>.
      </figcaption>
    </figure>
  );
}
