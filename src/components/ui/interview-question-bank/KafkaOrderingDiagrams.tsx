const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";
const consumerSource = "https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html";
const producerSource = "https://kafka.apache.org/41/configuration/producer-configs/";

export const KAFKA_ORDERING_DIAGRAM_NAMES = [
  "ordering-single-partition",
  "ordering-multiple-partitions",
  "ordering-account-keys",
  "ordering-producer-retries",
];

export default function KafkaOrderingDiagram({ name }: { name: string }) {
  if (name === "ordering-single-partition") return (
    <figure aria-label="Partition zero contains M1, M2, M3, M4, and M5 at illustrative offsets zero through four. A forward read follows that partition's offset sequence. Application completion order is a separate concern." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Partition 0 · one append sequence</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Read forward in offset order</p>
      <ol className="grid grid-cols-5 gap-1.5">
        {[1, 2, 3, 4, 5].map((record, offset) => (
          <li key={record} data-ordered-single-record={`M${record}`} data-ordered-single-offset={offset} className="min-w-0 rounded-lg border border-sky-800 bg-sky-950/20 p-2 text-center">
            <p className="font-mono text-xs font-semibold text-sky-200">M{record}</p>
            <p className="mt-2 text-[10px] leading-4 text-neutral-400">Offset {offset}</p>
          </li>
        ))}
      </ol>
      <p aria-hidden="true" className="mt-3 text-center text-xs leading-5 text-neutral-400">Earlier append → Later append</p>
      <figcaption className={caption}>Dense offsets illustrate the sequence; visible records can have gaps. Replays can revisit earlier offsets. See <a href={consumerSource} target="_blank" rel="noreferrer" className={linkClass}>consumer positions and reading</a>.</figcaption>
    </figure>
  );

  if (name === "ordering-multiple-partitions") return (
    <figure aria-label="Three independent partition sequences: partition zero M1 M4 M7; partition one M2 M5 M8; partition two M3 M6 M9. Each row has illustrative offsets zero one two. No global merge sequence is guaranteed between rows." className={frame}>
      <p className="mb-4 text-sm font-semibold text-white">Three ordered logs, no guaranteed order between them</p>
      <div className="space-y-3">
        {[[1, 4, 7], [2, 5, 8], [3, 6, 9]].map((records, partition) => (
          <div key={partition} data-ordering-partition={partition} className="rounded-xl border border-sky-800 bg-sky-950/20 p-3">
            <p className="mb-3 text-sm font-semibold text-sky-200">Partition {partition}</p>
            <ol className="grid grid-cols-3 gap-2">
              {records.map((record, offset) => (
                <li key={record} data-partition-order-record={`M${record}`} data-partition-order-offset={offset} className="rounded border border-neutral-600 p-2 text-center">
                  <p className="font-mono text-xs font-semibold text-white">M{record}</p>
                  <p className="mt-1 text-xs leading-5 text-neutral-400">Offset {offset}</p>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
      <div className="mt-3 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">M1, M2, and M3 belong to different logs. Their labels do not establish a cross-partition delivery sequence.</div>
      <figcaption className={caption}>Offsets are local to a topic-partition. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className={linkClass}>Kafka partition logs and consumer design</a>.</figcaption>
    </figure>
  );

  if (name === "ordering-account-keys") return (
    <figure aria-label="Illustrative account routing: ACC101 uses partition zero with deposit ten thousand, withdrawal two thousand, deposit three thousand at offsets zero one two. ACC102 uses partition one with deposit five thousand and withdrawal one thousand at offsets zero one. These destinations are hypothetical, not computed hashes." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Related account events share a partition sequence</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Hypothetical destinations with stable key-aware routing</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { key: "ACC101", partition: 0, events: ["Deposit ₹10,000", "Withdraw ₹2,000", "Deposit ₹3,000"] },
          { key: "ACC102", partition: 1, events: ["Deposit ₹5,000", "Withdraw ₹1,000"] },
        ].map(account => (
          <div key={account.key} data-ordering-account={account.key} data-ordering-account-partition={account.partition} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3">
            <p className="font-mono text-sm font-semibold text-emerald-200">{account.key}</p>
            <p className="mt-1 text-xs leading-5 text-neutral-300">Partition {account.partition}</p>
            <ol className="mt-3 space-y-2">
              {account.events.map((event, offset) => (
                <li key={event} data-account-event-offset={offset} className="rounded-lg border border-emerald-800 p-3 text-xs leading-5">
                  <p className="text-neutral-400">Offset {offset}</p><p className="mt-1 text-white">{event}</p>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
      <figcaption className={caption}>Different keys may collide in one partition. Same-key routing does not reconstruct a business sequence from independent writers. See <a href={producerSource} target="_blank" rel="noreferrer" className={linkClass}>partition selection and key settings</a>.</figcaption>
    </figure>
  );

  if (name === "ordering-producer-retries") return (
    <figure aria-label="Intended send order is batch A then B to one partition. In an unsafe non-idempotent example, A fails before append, B appends, then retried A appends, giving B then A. With supported idempotent automatic retries, the successful append sequence preserves A then B. These are alternative scenarios, not a detailed network trace." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Retry handling must preserve the producer's intended sequence</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Intended send order: A → B · same producer, same partition</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { mode: "unsafe", title: "Without idempotence", detail: "Retries enabled; more than one request in flight", steps: ["A fails before append", "B appends while A is unresolved", "Retried A appends after B"], result: ["B", "A"] },
          { mode: "idempotent", title: "Idempotent automatic retries", detail: "Compatible producer settings; at most five in flight", steps: ["Producer tracks identity and sequences", "Retry handling preserves partition order", "Successful sequence follows A then B"], result: ["A", "B"] },
        ].map(scenario => (
          <div key={scenario.mode} data-ordering-retry-mode={scenario.mode} className={`min-w-0 rounded-xl border p-3 ${scenario.mode === "unsafe" ? "border-amber-800 bg-amber-950/20" : "border-emerald-800 bg-emerald-950/20"}`}>
            <p className="text-sm font-semibold text-white">{scenario.title}</p><p className="mt-2 text-xs leading-5 text-neutral-300">{scenario.detail}</p>
            <ol className="mt-3 space-y-2">{scenario.steps.map((step, index) => <li key={step} className="rounded-lg border border-neutral-600 p-2 text-xs leading-5">{index + 1}. {step}</li>)}</ol>
            <p className="mb-2 mt-3 text-xs leading-5 text-neutral-400">Resulting batch order in the log</p>
            <ol className="grid grid-cols-2 gap-2">{scenario.result.map(batch => <li key={batch} data-ordering-retry-batch={batch} className="rounded border border-neutral-600 p-2 text-center font-mono text-sm font-semibold text-white">{batch}</li>)}</ol>
          </div>
        ))}
      </div>
      <figcaption className={caption}>Illustrates retry reordering and its prevention, not guaranteed delivery success or exactly-once business effects. See <a href={`${producerSource}#enable.idempotence`} target="_blank" rel="noreferrer" className={linkClass}>idempotence</a> and <a href={`${producerSource}#max.in.flight.requests.per.connection`} target="_blank" rel="noreferrer" className={linkClass}>in-flight request constraints</a>.</figcaption>
    </figure>
  );

  return null;
}
