const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";

export const KAFKA_REPLAY_DIAGRAM_NAMES = ["replay-fixed-offset-window", "replay-consumer-group-isolation", "replay-spark-checkpoint-isolation"];

export default function KafkaReplayDiagram({ name }: { name: string }) {
  if (name === "replay-fixed-offset-window") return (
    <figure aria-label="Illustrative orders partition zero has offsets 100 through 108. Replay selects 103, 104, and 105. The start is 103 inclusive and the captured stop is 106 exclusive. Records 100 to 102 are earlier unaffected data; 106 to 108 are outside the fixed replay range. Dense offsets are illustrative." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">orders · P0 · replay [103, 106)</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Start included · Stop excluded · Capture the end before replay</p>
      <ol className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {[100, 101, 102, 103, 104, 105, 106, 107, 108].map(offset => <li key={offset} data-replay-window-offset={offset} data-replay-window-selected={offset >= 103 && offset < 106} className={`min-w-0 rounded-lg border p-2 text-center ${offset >= 103 && offset < 106 ? "border-emerald-700 bg-emerald-950/25" : "border-neutral-700"}`}><p className="font-mono text-sm font-semibold text-white">{offset}</p><p className={`mt-2 text-xs leading-5 ${offset >= 103 && offset < 106 ? "text-emerald-200" : "text-neutral-400"}`}>{offset < 103 ? "Earlier" : offset < 106 ? "Replay" : "Outside"}</p></li>)}
      </ol>
      <div data-replay-stop-exclusive="106" className="mt-3 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Stop before 106. New live records do not extend this captured replay window.</div>
      <figcaption className={caption}>One-partition example with retained, readable records. Offsets can have gaps; choose bounds consistent with read isolation and state dependencies. See <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className={linkClass}>consumer positions</a> and <a href="https://spark.apache.org/docs/3.5.7/structured-streaming-kafka-integration.html" target="_blank" rel="noreferrer" className={linkClass}>Spark batch offset ranges</a>.</figcaption>
    </figure>
  );

  if (name === "replay-consumer-group-isolation") return (
    <figure aria-label="For custom group-managed consumers, production group order-consumer and replay group order-reprocessing-v1 have independent progress on the same orders topic. Production progress is not reset by the new group's replay. Both still share broker resources, and replay output must be staged or protected against stale and duplicate effects." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Independent group progress does not isolate destination effects</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Custom Kafka consumer groups · same retained orders logs</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { role: "production", group: "order-consumer", detail: "Continue the live processing contract", progress: "Existing saved offsets stay separate" },
          { role: "replay", group: "order-reprocessing-v1", detail: "Read the selected retained history", progress: "Own start, bounds, and safe commits" },
        ].map(item => <div key={item.role} data-replay-group-role={item.role} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold capitalize text-sky-200">{item.role}</p><p className="mt-3 break-all font-mono text-xs leading-5 text-white">{item.group}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p><p className="mt-3 rounded border border-neutral-600 p-2 text-xs leading-5 text-white">{item.progress}</p></div>)}
      </div>
      <div className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Throttle shared resources. Stage corrected output or coordinate replay-safe destination writes; do not repeat payments, emails, or other unintended actions.</div>
      <figcaption className={caption}>This is not Spark checkpoint recovery or a guarantee of resource isolation. See <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className={linkClass}>group progress and seek behavior</a> and <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className={linkClass}>inactive-group offset resets</a>.</figcaption>
    </figure>
  );

  if (name === "replay-spark-checkpoint-isolation") return (
    <figure aria-label="Separate Spark queries use distinct checkpoint paths. The live query preserves its production checkpoint. A new replay query uses a new replay checkpoint and applies startingOffsets only on its initial start. Restarting that replay restores its checkpoint, rather than rewinding because startingOffsets says earliest. Each output needs its own safe replay policy." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">New replay query, separate checkpoint identity</p>
      <p className="mb-4 text-xs leading-5 text-neutral-400">Spark source recovery follows checkpoint progress</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { role: "live", title: "Production query", path: "s3://checkpoints/orders-production/", detail: "Preserve existing progress and state" },
          { role: "replay", title: "New replay query", path: "s3://checkpoints/orders-replay-v1/", detail: "Use an unused path for the new run" },
        ].map(item => <div key={item.role} data-replay-checkpoint-role={item.role} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{item.title}</p><p className="mt-3 break-all rounded border border-neutral-600 p-2 font-mono text-xs leading-5 text-white">{item.path}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{item.detail}</p></div>)}
      </div>
      <div className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-xs leading-5 text-emerald-200">Recover the same replay run with the same checkpoint. A distinct replay run needs its own progress identity and a destination policy that handles deliberate replay.</div>
      <figcaption className={caption}>AvailableNow and foreachBatch still require supported source behavior, correct state, and replay-safe writes. endingOffsets belongs to batch reads. See <a href="https://spark.apache.org/docs/3.5.7/structured-streaming-kafka-integration.html" target="_blank" rel="noreferrer" className={linkClass}>Kafka offset/checkpoint options</a> and <a href="https://spark.apache.org/docs/3.5.7/structured-streaming-programming-guide.html" target="_blank" rel="noreferrer" className={linkClass}>Spark triggers and foreachBatch guarantees</a>.</figcaption>
    </figure>
  );

  return null;
}
