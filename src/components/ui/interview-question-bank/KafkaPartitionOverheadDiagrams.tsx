const frame="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";

export const KAFKA_PARTITION_OVERHEAD_DIAGRAM_NAMES=["partition-replica-overhead-example","partition-throughput-tradeoff"];

export default function KafkaPartitionOverheadDiagram({name}:{name:string}) {
  if(name==="partition-replica-overhead-example")return <figure data-overhead-logical-partitions="10000" data-overhead-replicas="30000" aria-label="Illustrative cluster with five brokers, one hundred topics, one hundred partitions per topic, and replication factor three. Ten thousand logical partitions create thirty thousand replica copies. Perfectly balanced placement gives each broker six thousand replicas, including two thousand leaders and four thousand followers. This is arithmetic, not a recommended limit." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">100 topics × 100 partitions × RF3</p>
    <dl className="mb-4 grid gap-3 sm:grid-cols-2">{[{label:"Logical partitions",value:"10,000"},{label:"Replica copies",value:"30,000"}].map(metric=><div key={metric.label} className="rounded-xl border border-sky-800 bg-sky-950/25 p-3 text-center"><dt className="text-xs text-neutral-300">{metric.label}</dt><dd className="mt-2 text-xl font-semibold text-sky-200">{metric.value}</dd></div>)}</dl>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[1,2,3,4,5].map(broker=><div key={broker} data-overhead-broker={broker} data-overhead-local-replicas="6000" data-overhead-local-leaders="2000" className="min-w-0 rounded-xl border border-amber-800 bg-amber-950/20 p-3"><p className="text-sm font-semibold text-white">Broker {broker}</p><p className="mt-3 text-lg font-semibold text-amber-200">6,000 replicas</p><p className="mt-2 text-xs leading-5 text-neutral-300">2,000 leaders<br/>4,000 followers</p></div>)}</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Assumes equal replica and leader counts across five brokers; internal topics are excluded. Per-replica costs vary with activity, retained segments, producer state, and implementation. This count alone does not prove the cluster is overloaded. Monitor local PartitionCount and LeaderCount alongside actual resource and recovery metrics. See <a href="https://kafka.apache.org/41/operations/monitoring/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka monitoring</a>.</figcaption>
  </figure>;

  if(name==="partition-throughput-tradeoff")return <figure data-qualitative-throughput="true" aria-label="Conceptual throughput trade-off: adding partitions can improve throughput when parallelism is insufficient; benefits can level off and overhead can eventually lower throughput. The shape is illustrative and contains no measured partition counts, throughput values, or universal optimum." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">More partitions can help until another cost dominates</p><p className="mb-3 text-xs leading-5 text-neutral-400">Illustrative relative throughput · no measured values</p>
    <svg viewBox="0 0 640 220" role="img" aria-label="An illustrative curve rises, levels off, and falls as partition-management overhead becomes dominant." className="h-auto w-full">
      <path d="M 40 20 V 190 H 615" fill="none" stroke="#737373" strokeWidth="2"/>
      <path d="M 40 20 l -5 9 M 40 20 l 5 9 M 615 190 l -9 -5 M 615 190 l -9 5" fill="none" stroke="#737373" strokeWidth="2"/>
      <path d="M 55 173 C 120 140, 150 62, 240 49 S 360 50, 410 76 S 520 145, 595 165" fill="none" stroke="#38bdf8" strokeWidth="5" strokeLinecap="round"/>
    </svg>
    <div className="grid grid-cols-3 gap-3 text-center text-xs leading-5 text-neutral-300"><p>Too little parallelism</p><p>Enough useful parallelism</p><p>Overhead may dominate</p></div><p className="mt-3 text-right text-xs text-neutral-400">More partitions →</p>
    <figcaption className="mt-4 text-xs leading-5 text-neutral-400">One possible qualitative shape, not benchmark data or a prediction. Actual throughput may plateau, decline, or behave differently. No x-axis partition threshold is implied; the sizing example's 100/120 counts are unrelated to this curve's position.</figcaption>
  </figure>;
  return null;
}
