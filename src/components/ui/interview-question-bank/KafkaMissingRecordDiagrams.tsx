import { KafkaMissingRecordDiagnosticExplorer, KafkaMissingRecordOffsetExplorer } from "./KafkaMissingRecordTools";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
export const KAFKA_MISSING_RECORD_DIAGRAM_NAMES = ["missing-record-guarantee-stages", "missing-record-offset-explorer", "missing-record-transaction-visibility", "missing-record-diagnostic-explorer"];
export default function KafkaMissingRecordDiagram({ name }: { name: string }) {
  if (name === "missing-record-offset-explorer") return <KafkaMissingRecordOffsetExplorer />;
  if (name === "missing-record-diagnostic-explorer") return <KafkaMissingRecordDiagnosticExplorer />;
  if (name === "missing-record-guarantee-stages") return <figure aria-label="Five distinct observations: local submission, broker acknowledgement, consumer readability, application fetch, and successful sink effect. Evidence at one stage does not establish later stages." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Trace the record through separate guarantees</p><ol className="grid gap-3 sm:grid-cols-2">{[
      ["1. Submitted", "send() returned", "The producer may still be buffering or delivering."],
      ["2. Acknowledged", "Completion metadata + ack mode", "Confirm what that mode establishes; acks=0 has no broker acknowledgement."],
      ["3. Readable", "Exact offset returned under intended isolation", "Replication, transactions, retention, and access affect visibility."],
      ["4. Fetched", "Application poll/handler evidence", "Ownership, offsets, and deserialization determine the receiving path."],
      ["5. Applied", "Destination commit or business acknowledgement", "Filters, retries, failures, and replay protection determine the effect."],
    ].map(([title, proof, limit], index) => <li key={title} data-missing-guarantee-stage={index + 1} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{title}</p><p className="mt-3 text-sm font-semibold leading-6 text-white">{proof}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{limit}</p></li>)}</ol>
    <figcaption className={caption}>An evidence checklist, not a universal timing diagram: transaction commit can occur after an individual send acknowledgement. See <a href="https://kafka.apache.org/44/configuration/producer-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">producer completion conditions</a> and <a href="https://kafka.apache.org/44/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">consumer processing stages</a>.</figcaption>
  </figure>;
  if (name === "missing-record-transaction-visibility") return <figure aria-label="In a separate illustrative partition, transactional record 100 precedes nontransactional record 101. While the transaction is open, read committed withholds both. After commit both can be read. After abort, record 100 is filtered while 101 can be read once the stable boundary advances." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">A send acknowledgement does not commit its transaction</p><p className="mb-4 text-xs leading-5 text-neutral-400">Separate example: P0 · transactional record 100 · later nontransactional record 101</p>
    <div className="grid gap-3 sm:grid-cols-3">{[
      { state: "Open", target: "100: withheld", later: "101: withheld", detail: "The open transaction holds the stable boundary back." },
      { state: "Committed", target: "100: readable", later: "101: readable", detail: "Both are eligible after commit visibility and replication progress." },
      { state: "Aborted", target: "100: filtered", later: "101: readable", detail: "Aborted output is excluded; later records can progress." },
    ].map(item => <div key={item.state} data-missing-transaction-state={item.state} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{item.state}</p><p className="mt-3 rounded-lg border border-neutral-600 p-2 text-xs leading-5 text-white">{item.target}</p><p className="mt-2 rounded-lg border border-neutral-600 p-2 text-xs leading-5 text-white">{item.later}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}</div>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">read_uncommitted can expose the fully replicated transactional record even while open or after abort. That does not prove a committed business event.</p>
    <figcaption className={caption}>Assumes no earlier open transaction, sufficient replication, retained records, and advanced commit/abort visibility. Transaction control records and offset gaps are omitted. See <a href="https://kafka.apache.org/44/configuration/consumer-configs/#isolation.level" target="_blank" rel="noreferrer" className="text-sky-300 underline">isolation and the stable offset boundary</a>. Modern command names in this answer can be checked against the <a href="https://github.com/apache/kafka/blob/4.2.0/tools/src/main/java/org/apache/kafka/tools/consumer/ConsoleConsumerOptions.java" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka console-consumer option definitions</a>.</figcaption>
  </figure>;
  return null;
}
