import { KafkaBrokerCapacityCalculator, KafkaBrokerFailureSimulator } from "./KafkaBrokerSimulators";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const link = "text-sky-300 underline";

export const KAFKA_BROKER_DIAGRAM_NAMES = ["broker-request-path", "broker-produce-replication", "broker-failure-scenario", "broker-controller-planes", "broker-capacity-model", "broker-reassignment"];

export default function KafkaBrokerDiagram({ name }: { name: string }) {
  if(name === "broker-failure-scenario") return <KafkaBrokerFailureSimulator />;
  if(name === "broker-capacity-model") return <KafkaBrokerCapacityCalculator />;

  if(name === "broker-request-path") return <figure aria-label="Simplified Kafka broker request path: clients connect through listeners and network threads to request queues and handler threads. Produce and fetch handlers use replica/log management, operating-system page cache and log files. Group and transaction coordination are additional broker services; response and replication paths are omitted." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Broker request processing and storage</p>
    <div className="space-y-2">{["Producers / consumers / replica fetchers", "Listeners and network threads", "Request queue and handler threads", "Replica manager / log management", "OS page cache ↔ filesystem / storage"].map((step,index) => <div key={step}>{index > 0 && <div aria-hidden="true" className="pb-2 text-center text-neutral-500">↓</div>}<div data-broker-path-step={index} className="rounded-xl border border-sky-800 bg-sky-950/20 p-3 text-center text-sm">{step}</div></div>)}</div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{["Group coordinator: membership and offset commits", "Transaction coordinator: producer transaction state"].map(service => <div key={service} className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-sm leading-6">{service}</div>)}</div>
    <figcaption className={caption}>Conceptual components, not an exhaustive thread or call graph. Coordinators are distributed across brokers; the page cache belongs to the OS, not the JVM heap. Responses, asynchronous waits, security checks, and controller communication are simplified. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className={link}>Kafka design</a>.</figcaption>
  </figure>;

  if(name === "broker-produce-replication") return <figure aria-label="Producer sends a record for partition zero to leader Broker one. Followers Broker two and three initiate fetch requests and receive records from the leader. The leader acknowledges an acks-all request after the required current ISR replication conditions are satisfied. Consumers fetch eligible records from the leader in this example." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Partition 0 · produce and follower-pull replication</p>
    <div className="rounded-xl border border-sky-800 p-3 text-center text-sm">Producer: discover metadata, select partition</div>
    <p aria-hidden="true" className="py-2 text-center text-xs text-neutral-400">↓ Produce request · acks=all</p>
    <div className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center text-sm font-semibold text-emerald-200">Broker 1 · leader · append to log</div>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">{[2,3].map(broker => <div key={broker} data-produce-follower={broker} className="rounded-xl border border-sky-800 p-3 text-center text-sm"><p className="font-semibold text-sky-200">Broker {broker} · follower</p><p className="mt-2 text-xs leading-5">Follower → leader: fetch request<br />Leader → follower: record data</p></div>)}</div>
    <div className="mt-3 rounded-xl border border-amber-800 bg-amber-950/25 p-3 text-sm leading-6">Leader → producer: acknowledge once current ISR conditions are met. Consumers fetch when the record is eligible; transactions also affect read_committed visibility.</div>
    <figcaption className={caption}>Assumes three in-sync replicas and sufficient min ISR. acks=all does not mean only the configured minimum must acknowledge, nor that every replica fsyncs each record. This is not a total timing order between consumer fetches and the producer receiving its response. See <a href="https://kafka.apache.org/41/configuration/producer-configs/" target="_blank" rel="noreferrer" className={link}>acknowledgements</a>.</figcaption>
  </figure>;

  if(name === "broker-controller-planes") return <figure aria-label="Separate KRaft control and data planes: three dedicated controller nodes form a metadata quorum with one active controller; three broker nodes host application partition replicas and serve producers and consumers. Metadata communication connects the planes. Controller nodes are separate from the three data replicas." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Separate KRaft metadata quorum and broker data plane</p>
    <div className="rounded-xl border border-amber-800 bg-amber-950/20 p-3"><p className="mb-3 text-sm font-semibold text-amber-200">Control plane · metadata quorum</p><div className="grid gap-2 sm:grid-cols-3">{[1,2,3].map(node => <div key={node} data-controller-node={node} className="rounded-lg border border-amber-800 p-3 text-sm"><p>Controller {node}</p><p className="mt-1 text-xs text-neutral-400">{node === 1 ? "Active controller" : "Quorum follower"}</p></div>)}</div></div>
    <p className="py-3 text-center text-xs text-neutral-400">Metadata records, broker registration, leadership coordination</p>
    <div className="rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="mb-3 text-sm font-semibold text-sky-200">Data plane · producers ↔ brokers ↔ consumers</p><div className="grid gap-2 sm:grid-cols-3">{[1,2,3].map(node => <div key={node} data-data-broker={node} className="rounded-lg border border-sky-800 p-3 text-sm"><p>Broker {node}</p><p className="mt-1 text-xs text-neutral-400">Partition leaders / followers</p></div>)}</div></div>
    <figcaption className={caption}>Six distinct nodes in this illustration, not three combined-role servers. A three-controller quorum tolerates one controller loss while retaining a majority. Metadata replication and topic-data replication are separate mechanisms. See <a href="https://kafka.apache.org/41/operations/kraft/" target="_blank" rel="noreferrer" className={link}>KRaft roles and deployment considerations</a>.</figcaption>
  </figure>;

  if(name === "broker-reassignment") return <figure aria-label="Eight partition leaders before expansion: Broker one hosts zero through three, Broker two four through seven. Adding Broker three initially moves no existing leaders. After an explicit illustrative reassignment, Broker one hosts zero through two, Broker two three through five, and Broker three six and seven. Replicas omitted; partition IDs and offsets remain unchanged." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">New capacity needs partition placement to serve existing load</p>
    <div className="space-y-4">{[{stage:"Before expansion",assignment:[[0,1,2,3],[4,5,6,7]]},{stage:"Broker 3 added; no reassignment yet",assignment:[[0,1,2,3],[4,5,6,7],[]]},{stage:"After planned reassignment",assignment:[[0,1,2],[3,4,5],[6,7]]}].map((layout,stage) => <div key={layout.stage} className="rounded-xl border border-neutral-700 p-3"><p className="mb-3 text-sm font-semibold text-white">{layout.stage}</p><div className="grid gap-2 sm:grid-cols-3">{layout.assignment.map((partitions,broker) => <div key={broker} className="min-w-0 rounded-lg border border-sky-800 bg-sky-950/20 p-3"><p className="mb-2 text-sm text-sky-200">Broker {broker + 1}</p><div className="flex flex-wrap gap-1">{partitions.length ? partitions.map(partition => <span key={partition} data-placement-stage={stage} data-placement-broker={broker + 1} data-placement-partition={partition} className="rounded border border-neutral-600 px-2 py-1 text-xs">P{partition}</span>) : <span className="text-xs text-neutral-400">No existing partitions moved</span>}</div></div>)}</div></div>)}</div>
    <figcaption className={caption}>Eight logical partition leaders at each stage; followers omitted. Real moves copy replica data and can consume substantial resources. Adding a broker is different from increasing a topic's partition count. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className={link}>cluster expansion and reassignment</a>.</figcaption>
  </figure>;

  return null;
}
