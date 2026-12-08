import { KafkaConsumerAssignmentSimulator, KafkaPartitionSizingCalculator } from "./KafkaPartitionSimulators";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const link = "text-sky-300 underline";

export const KAFKA_PARTITION_DIAGRAM_NAMES = ["partition-log-records", "partition-scale-comparison", "partition-key-routing", "partition-order-events", "partition-consumer-assignment", "partition-segment-layout", "partition-sizing-calculator"];

export default function KafkaPartitionDiagram({ name }: { name: string }) {
  if (name === "partition-consumer-assignment") return <KafkaConsumerAssignmentSimulator />;
  if (name === "partition-sizing-calculator") return <KafkaPartitionSizingCalculator />;

  if (name === "partition-log-records") return <figure aria-label="Topic orders has three partitions, each containing four illustrative records with independent offsets zero through three. Offsets increase within each partition, with no global order between partitions." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Topic: orders · independent ordered logs</p>
    <div className="space-y-3">{[0,1,2].map(partition => <div key={partition} className="rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="mb-3 text-sm font-semibold text-sky-200">Partition {partition}</p><div className="grid grid-cols-4 gap-2">{[0,1,2,3].map(offset => <div key={offset} data-log-partition={partition} data-log-offset={offset} className="min-w-0 text-center"><div className="rounded border border-neutral-600 bg-neutral-800 py-2 text-sm text-white">R{partition * 4 + offset + 1}</div><p className="mt-2 text-xs text-neutral-400">offset {offset}</p></div>)}</div><p className="mt-3 text-right text-xs text-emerald-300">Append new records at the tail →</p></div>)}</div>
    <figcaption className={caption}>R labels distinguish illustrative records; numbers below are offsets. Dense offsets are illustrative: compaction, deletion, and transactional visibility can leave gaps. No replica placement is shown. See <a href="https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html" target="_blank" rel="noreferrer" className={link}>offsets and consumer position</a>.</figcaption>
  </figure>;

  if (name === "partition-scale-comparison") return <figure aria-label="One topic with one partition has one write leader. A topic with three partitions can have three write leaders on three different brokers. Followers are omitted. This illustrates potential distribution, not guaranteed throughput scaling." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Distribute one topic across partition leaders</p>
    <div className="grid gap-3 sm:grid-cols-2">{[1,3].map(count => <div key={count} className="min-w-0 rounded-xl border border-neutral-600 p-3"><p className="mb-3 text-sm font-semibold text-white">{count === 1 ? "Single partition" : "Three partitions"}</p><div className="space-y-3">{Array.from({ length: count }, (_, partition) => <div key={partition} data-scale-partitions={count} data-scale-leader={partition} className="rounded-lg border border-sky-800 bg-sky-950/20 p-3 text-sm"><p className="font-semibold text-sky-200">Broker {partition + 1}</p><p className="mt-2">Partition {partition} leader</p></div>)}</div><p className="mt-3 text-sm leading-6">{count === 1 ? "One leader handles this topic's writes." : "Leaders can handle independent partition writes concurrently."}</p></div>)}</div>
    <figcaption className={caption}>Two alternative layouts of one topic; replicas omitted. More partitions enable distribution when leaders are placed across available capacity. They do not automatically rebalance existing data or guarantee linear scaling. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className={link}>partitioning and expansion</a>.</figcaption>
  </figure>;

  if (name === "partition-key-routing") return <figure aria-label="Illustrative stable customer-key routing. Events for customer CUST501 go to partition zero, CUST502 to partition one, and CUST503 to partition two. These are example destinations, not computed Murmur2 outputs." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Same serialized key + stable partitioning → same partition</p>
    <div className="space-y-3">{["CUST501", "CUST502", "CUST503"].map((key, partition) => <div key={key} data-routing-key={key} data-routing-partition={partition} className="grid gap-2 rounded-xl border border-neutral-600 p-3 sm:grid-cols-[1fr_auto_1fr]"><div className="rounded-lg bg-sky-950/30 p-3 text-sm"><p className="font-mono text-sky-200">{key}</p><p className="mt-1 text-xs">Insert · Update · Delete</p></div><span aria-hidden="true" className="self-center text-center text-neutral-400">→</span><div className="rounded-lg border border-emerald-800 bg-emerald-950/25 p-3 text-sm font-semibold text-emerald-200">Partition {partition}</div></div>)}</div>
    <figcaption className={caption}>Destinations are illustrative, not calculated hashes. Requires compatible key bytes, partitioner configuration, and partition count across producers. Different keys may share a partition. See <a href="https://kafka.apache.org/41/configuration/producer-configs/" target="_blank" rel="noreferrer" className={link}>producer partition selection</a> and <a href="https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/clients/producer/internals/BuiltInPartitioner.java" target="_blank" rel="noreferrer" className={link}>built-in keyed hashing</a>.</figcaption>
  </figure>;

  if (name === "partition-order-events") return <figure aria-label="Four events for key ORD101 are appended to partition zero: Created at offset zero, Paid at one, Shipped at two, and Delivered at three. The illustration assumes the producer establishes this send order and preserves it through retries." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Partition 0 · record key: ORD101</p>
    <ol className="grid gap-3 sm:grid-cols-4">{["Created", "Paid", "Shipped", "Delivered"].map((operation, offset) => <li key={operation} data-order-offset={offset} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3"><p className="text-xs text-neutral-400">E{offset + 1} · offset {offset}</p><p className="mt-2 break-words text-sm font-semibold text-emerald-200">{operation}</p></li>)}</ol>
    <figcaption className={caption}>Append/offset order, not automatic business-time sorting. Multiple producers need coordination to establish the intended sequence; retry settings and asynchronous downstream processing also matter. See <a href="https://kafka.apache.org/41/configuration/producer-configs/" target="_blank" rel="noreferrer" className={link}>producer ordering and idempotence settings</a>.</figcaption>
  </figure>;

  if (name === "partition-segment-layout") return <figure aria-label="Topic orders partition zero is split into three illustrative log segments with base offsets zero, one million, and two million. The first two segments are closed and the final segment is active. Each segment has log, offset-index, and time-index files." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">orders · partition 0 · segment files</p>
    <p className="mb-4 break-all font-mono text-xs text-sky-200">/kafka-logs/orders-0/</p>
    <div className="space-y-3">{[0,1000000,2000000].map((base, index) => <div key={base} data-segment-base={base} data-segment-state={index === 2 ? "active" : "closed"} className={`min-w-0 rounded-xl border p-3 ${index === 2 ? "border-emerald-800 bg-emerald-950/25" : "border-neutral-600"}`}><p className="mb-2 text-sm font-semibold text-white">Base offset {base.toLocaleString("en-US")} · {index === 2 ? "Active: new appends" : "Closed: retained history"}</p><div className="space-y-1">{["log","index","timeindex"].map(extension => <p key={extension} className="break-all font-mono text-xs leading-5 text-neutral-300">{String(base).padStart(20,"0")}.{extension}</p>)}</div></div>)}</div>
    <figcaption className={caption}>Simplified broker-local replica layout; other metadata files can exist. Segment names use base offsets, not a fixed record count or byte size. Closed segments remain readable and become eligible for policy-driven cleanup. See <a href="https://kafka.apache.org/41/implementation/log/" target="_blank" rel="noreferrer" className={link}>Kafka log implementation</a>.</figcaption>
  </figure>;

  return null;
}
