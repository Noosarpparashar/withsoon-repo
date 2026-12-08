import KafkaDistributionSimulator from "./KafkaDistributionSimulator";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const link = "text-sky-300 underline";

export const KAFKA_DISTRIBUTION_DIAGRAM_NAMES = ["topic-broker-relationship", "two-topics-unreplicated", "client-partition-leader-route", "topic-broker-distribution-model", "partition-leader-failover", "replicated-storage-example"];

export default function KafkaDistributionDiagram({ name }: { name: string }) {
  if(name === "topic-broker-distribution-model") return <KafkaDistributionSimulator />;

  if(name === "topic-broker-relationship" || name === "two-topics-unreplicated") {
    const perTopic = name === "topic-broker-relationship" ? 3 : 6;
    return <figure aria-label={`Two topics, orders and payments, each have ${perTopic} partitions. Their ${perTopic * 2} logical partitions are placed across three brokers with replication factor one. Both topics span all three brokers, and each broker hosts data from both topics.`} className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">2 topics · {perTopic * 2} logical partitions · 3 brokers</p>
      <p className="mb-4 text-sm leading-6 text-neutral-300">Replication factor 1: each partition has one leader copy.</p>
      <div className="mb-4 grid gap-3 sm:grid-cols-2">{["orders","payments"].map(topic=><div key={topic} className="rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="font-mono text-sm font-semibold text-sky-200">{topic}</p><p className="mt-2 text-xs">P0–P{perTopic - 1} · one independent log per partition</p></div>)}</div>
      <div aria-hidden="true" className="mb-4 text-center text-neutral-400">↓ Partition placement ↓</div>
      <div className="grid gap-3 sm:grid-cols-3">{[0,1,2].map(broker=><div key={broker} className="min-w-0 rounded-xl border border-neutral-600 p-3"><p className="mb-3 text-sm font-semibold text-white">Broker {broker + 1}</p><div className="space-y-2">{["orders","payments"].flatMap(topic=>Array.from({length:perTopic/3},(_,index)=>{
        const partition=broker*(perTopic/3)+index;
        return <div key={`${topic}-${partition}`} data-static-topic={topic} data-static-partition={partition} data-static-broker={broker + 1} className={`rounded-lg border p-2 text-xs ${topic === "orders" ? "border-sky-800 bg-sky-950/20 text-sky-200" : "border-emerald-800 bg-emerald-950/25 text-emerald-200"}`}>{topic}-{partition} · Leader</div>;
      }))}</div></div>)}</div>
      <figcaption className={caption}>Illustrative placement, not a claim that topics are dedicated to brokers. Every partition belongs to exactly one topic. No follower copies exist here. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className={link}>topics, partitions, and replicas</a>.</figcaption>
    </figure>;
  }

  if(name === "client-partition-leader-route") return <figure aria-label="A producer discovers topic metadata through bootstrap Broker one, selects orders partition one, and sends its record directly to its leader Broker two. Consumers normally fetch eligible data from Broker two. Bootstrap Broker one is not a proxy for all subsequent requests." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Logical destination: orders · partition 1</p>
    <div className="space-y-3"><div className="rounded-xl border border-sky-800 p-3 text-sm"><p className="font-semibold text-sky-200">1. Bootstrap / metadata discovery</p><p className="mt-2 leading-6">Client ↔ Broker 1: discover brokers and partition leaders</p></div><div className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-sm"><p className="font-semibold text-emerald-200">2. Direct data requests to Broker 2</p><p className="mt-2 leading-6">Producer → Broker 2: append to orders-1<br />Consumer → Broker 2: fetch eligible orders-1 records</p></div><div className="rounded-xl border border-neutral-700 p-3 text-sm leading-6">3. Followers on Brokers 1 and 3 fetch from Broker 2 to replicate orders-1 in this example.</div></div>
    <figcaption className={caption}>Simplified example with replication factor 3. Producers use the leader; configured consumer follower fetching is an exception to normal leader reads. Clients refresh metadata when leadership changes. See <a href="https://kafka.apache.org/41/configuration/producer-configs/" target="_blank" rel="noreferrer" className={link}>bootstrap discovery</a> and <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className={link}>leader and follower communication</a>.</figcaption>
  </figure>;

  if(name === "partition-leader-failover") return <figure aria-label="Three orders partition leaders before failure: partition zero on Broker one, one on Broker two, two on Broker three. After Broker one fails and an eligible follower is elected, Broker two leads zero and one, while Broker three leads two. Follower copies are omitted." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Move leadership; preserve the logical partition identity</p>
    <div className="space-y-4">{[false,true].map(failed=><div key={String(failed)} className="rounded-xl border border-neutral-700 p-3"><p className="mb-3 text-sm font-semibold text-white">{failed ? "After Broker 1 failure and completed election" : "Before failure"}</p><div className="grid gap-2 sm:grid-cols-3">{[0,1,2].map(broker=><div key={broker} className={`rounded-lg border p-3 ${failed && broker === 0 ? "border-red-900 bg-red-950/20" : "border-emerald-800 bg-emerald-950/25"}`}><p className="text-sm font-semibold">Broker {broker + 1}</p><div className="mt-2 space-y-2">{failed && broker === 0 ? <p className="text-xs text-red-300">Offline</p> : (failed && broker === 1 ? [0,1] : [broker]).map(partition=><p key={partition} data-leadership-stage={failed ? "after" : "before"} data-leadership-partition={partition} data-leadership-broker={broker + 1} className="text-xs text-emerald-200">orders-{partition} · Leader</p>)}</div></div>)}</div></div>)}</div>
    <figcaption className={caption}>Leaders only; assumes RF3, healthy in-sync copies, and an available controller quorum. Failover takes time and does not imply unconditional write availability. Existing committed offsets and partition IDs stay the same; clients discover new leadership. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className={link}>Kafka replication and failover</a>.</figcaption>
  </figure>;

  if(name === "replicated-storage-example") return <figure data-logical-storage-gb="600" data-total-storage-gb="1800" aria-label="Six equally sized partitions contain six hundred decimal gigabytes of logical retained data. Replication factor three creates eighteen copies totaling eighteen hundred gigabytes, or one point eight terabytes. Balanced placement on three brokers stores about six hundred gigabytes per broker, excluding overhead." className={frame}>
    <p className="mb-3 text-sm font-semibold text-white">600 GB retained topic data × RF3 = 1.8 TB across copies</p>
    <div className="rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-center text-sm"><p className="font-semibold text-sky-200">6 logical partitions × 100 GB</p><p className="mt-2 text-xs">600 GB measured once, before replica multiplication</p></div>
    <div aria-hidden="true" className="py-3 text-center text-neutral-400">↓ 3 copies per partition ↓</div>
    <div className="grid gap-3 sm:grid-cols-3">{[1,2,3].map(broker=><div key={broker} data-storage-broker={broker} data-storage-gb="600" className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center text-sm"><p className="font-semibold">Broker {broker}</p><p className="mt-3 text-xl font-semibold text-emerald-200">600 GB</p><p className="mt-2 text-xs text-neutral-400">6 partition replicas</p></div>)}</div>
    <figcaption className={caption}>Decimal GB/TB; balanced placement and equal partitions assumed. Copies on a broker may mix leader and follower roles. Excludes indexes, metadata, filesystem overhead, recovery headroom, and tiered-storage effects; it is not a hardware capacity target.</figcaption>
  </figure>;

  return null;
}
