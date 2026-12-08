const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";

export const KAFKA_IDEMPOTENT_PRODUCER_DIAGRAM_NAMES = ["idempotent-lost-acknowledgment", "idempotent-partition-sequences"];

export default function KafkaIdempotentProducerDiagram({ name }: { name: string }) {
  if (name === "idempotent-lost-acknowledgment") return (
    <figure aria-label="Alternative lost-acknowledgment scenarios. The original payment batch appends, its acknowledgment is lost, and the producer automatically retries. Without idempotence the retry may append a second copy. With compatible idempotence the accepted batch is recognized and only one copy is appended. External payment effects are outside this guarantee." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">The acknowledgment can be lost after the record was stored</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Same failure scenario, different retry handling</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { mode: "ordinary", title: "Without idempotence", result: "Retry can append another copy", copies: 2 },
          { mode: "idempotent", title: "With compatible idempotence", result: "Accepted batch recognized; no second append", copies: 1 },
        ].map(scenario => (
          <div key={scenario.mode} data-idempotent-ack-mode={scenario.mode} className={`min-w-0 rounded-xl border p-3 ${scenario.mode === "ordinary" ? "border-amber-800 bg-amber-950/20" : "border-emerald-800 bg-emerald-950/20"}`}>
            <p className="text-sm font-semibold text-white">{scenario.title}</p>
            <ol className="mt-3 space-y-2">{["Original batch appends", "Acknowledgment is lost", "Producer automatically retries"].map((step, index) => <li key={step} className="rounded-lg border border-neutral-600 p-2 text-xs leading-5">{index + 1}. {step}</li>)}</ol>
            <p className="mb-3 mt-3 text-xs leading-5 text-neutral-300">{scenario.result}</p>
            <div className="space-y-2">{Array.from({ length: scenario.copies }, (_, index) => <div key={index} data-idempotent-payment-copy={index + 1} className="rounded-lg border border-neutral-600 p-2 text-center text-xs leading-5 text-white">Payment event · copy {index + 1}</div>)}</div>
          </div>
        ))}
      </div>
      <figcaption className={caption}>Illustrates automatic retries of an accepted batch, not repeated application sends or a guarantee that every send succeeds. See <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/producer/KafkaProducer.html" target="_blank" rel="noreferrer" className={linkClass}>producer retry scope and session limits</a> and <a href="https://kafka.apache.org/41/configuration/producer-configs/" target="_blank" rel="noreferrer" className={linkClass}>compatible producer settings</a>.</figcaption>
    </figure>
  );

  if (name === "idempotent-partition-sequences") return (
    <figure aria-label="Simplified single-record batch example: producer ID 101, epoch zero sends sequence zero M1, sequence one M2, retries sequence one M2, then sends sequence two M3 and sequence three M4. The retry causes no new append. P0 contains M1 to M4 at illustrative offsets 100 to 103. Producer sequences and log offsets are distinct." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">P0 · PID 101 · epoch 0</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Single-record batches for illustration; sequence values are not log offsets</p>
      <div data-idempotent-retried-sequence="1" className="mb-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">M2, sequence 1, is retried with the same protocol identity. The accepted batch is recognized without another append.</div>
      <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {["M1", "M2", "M3", "M4"].map((record, sequence) => <li key={record} data-idempotent-log-record={record} data-idempotent-log-sequence={sequence} data-idempotent-log-offset={100 + sequence} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-center"><p className="text-xs leading-5 text-neutral-400">Offset {100 + sequence}</p><p className="mt-2 font-mono text-sm font-semibold text-emerald-200">{record}</p><p className="mt-2 text-xs leading-5 text-neutral-300">Producer seq {sequence}</p></li>)}
      </ol>
      <p className="mt-3 text-xs leading-5 text-neutral-300">Four successful record appends, despite five send attempts in the illustration.</p>
      <figcaption className={caption}>Offsets start at 100 only to distinguish them from producer sequences. Real record batches include producer identity, epoch, and base-sequence fields. See the <a href="https://kafka.apache.org/41/implementation/message-format/" target="_blank" rel="noreferrer" className={linkClass}>Kafka record-batch format</a> and <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className={linkClass}>delivery and transaction design</a>.</figcaption>
    </figure>
  );

  return null;
}
