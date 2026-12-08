import { KafkaBrokerRestartDiagnosisExplorer, KafkaBrokerRestartIsrExplorer, KafkaBrokerRestartLoadCalculator } from "./KafkaBrokerRestartTools";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
export const KAFKA_BROKER_RESTART_DIAGRAM_NAMES = ["broker-restart-leadership", "broker-restart-isr-gate", "broker-restart-coordinators", "broker-restart-survivor-load", "broker-restart-diagnosis"];

export default function KafkaBrokerRestartDiagram({ name }: { name: string }) {
  if (name === "broker-restart-isr-gate") return <KafkaBrokerRestartIsrExplorer />;
  if (name === "broker-restart-survivor-load") return <KafkaBrokerRestartLoadCalculator />;
  if (name === "broker-restart-diagnosis") return <KafkaBrokerRestartDiagnosisExplorer />;
  if (name === "broker-restart-leadership") return <figure aria-label="Three phases of partition leadership during Broker 1 restart" className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">A replica copy is not yet a serving replacement leader</p>
    <ol className="grid gap-3 lg:grid-cols-3">{[
      { key: "before", title: "Before restart", leaders: ["Broker 1", "Broker 2", "Broker 3"], detail: "All three brokers are online. Each partition has three assigned replicas." },
      { key: "transition", title: "During failover", leaders: ["No serving leader", "Broker 2", "Broker 3"], detail: "Broker 1 is offline. The controller and clients must complete the leadership transition for P0." },
      { key: "after", title: "After safe election", leaders: ["Broker 2", "Broker 2", "Broker 3"], detail: "P0 requests can resume at Broker 2 after metadata and connectivity recover. Replication remains reduced until catch-up." },
    ].map(phase => <li key={phase.key} data-broker-restart-phase={phase.key} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{phase.title}</p><dl className="mt-3 space-y-3">{phase.leaders.map((leader, index) => <div key={index} className="rounded-lg border border-neutral-700 bg-neutral-950 p-3"><dt className="text-xs text-neutral-400">Partition P{index}</dt><dd className={`mt-2 text-sm font-semibold ${leader === "No serving leader" ? "text-amber-200" : "text-emerald-200"}`}>{leader}</dd></div>)}</dl><p className="mt-3 text-xs leading-5 text-neutral-300">{phase.detail}</p></li>)}</ol>
    <figcaption className={caption}>Illustrative unexpected-outage sequence, not measured timings or a guaranteed placement. Assumes safe surviving replicas and a healthy controller quorum. A <a href="https://kafka.apache.org/44/operations/basic-kafka-operations/#graceful-shutdown" target="_blank" rel="noreferrer" className="text-sky-300 underline">graceful shutdown</a> can transfer leadership before exit and reduce recovery work.</figcaption>
  </figure>;
  if (name === "broker-restart-coordinators") return <figure aria-label="Four independent broker restart recovery responsibilities" className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">User partitions are only one part of availability</p><ul className="grid gap-3 sm:grid-cols-2">{[
      ["User partition leader", "Recover a safe leader and current metadata.", "A data replica election is coordinated by the active controller."],
      ["Consumer group coordinator", "Recover group and committed-offset state from __consumer_offsets.", "Clients rediscover the coordinator; a rebalance depends on the disruption."],
      ["Transaction coordinator", "Recover transaction state from __transaction_state.", "Initialization and commit/abort operations can pause independently of user-topic health."],
      ["KRaft controller quorum", "Maintain metadata consensus and an active controller.", "Dedicated controllers are separate; a combined-role node can affect both planes."],
    ].map(([title, action, detail], index) => <li key={title} data-broker-restart-role={index} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{title}</p><p className="mt-3 break-words text-sm leading-6">{action}</p><p className="mt-3 text-xs leading-5 text-neutral-400">{detail}</p></li>)}</ul>
    <figcaption className={caption}>Internal topics have their own replica and minimum-ISR requirements. Healthy user-topic leaders do not prove successful group commits or transactions. See <a href="https://kafka.apache.org/44/design/design/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka coordinators and replication design</a> and <a href="https://kafka.apache.org/44/operations/kraft/" target="_blank" rel="noreferrer" className="text-sky-300 underline">KRaft roles and quorum operations</a>.</figcaption>
  </figure>;
  return null;
}
