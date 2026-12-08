import KafkaKeyRoutingSimulator from "./KafkaKeyRoutingSimulator";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";

export const KAFKA_KEY_ROUTING_DIAGRAM_NAMES = ["country-key-routing", "country-modulo-model", "country-shared-partitions", "country-traffic-skew"];

export default function KafkaKeyRoutingDiagram({ name }: { name: string }) {
  if (name === "country-modulo-model") return <KafkaKeyRoutingSimulator />;

  if (name === "country-key-routing") return <figure aria-label="Illustrative transactions topic routing with four partitions: both India records go to partition one, both USA records to partition zero, and the UK record to partition two. No example record goes to partition three. These destinations are not computed Murmur2 hashes." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">transactions · explicit record keys, stable routing</p>
    <div className="space-y-3">{[{ key: "India", amounts: "1000, 3000", partition: 1 }, { key: "USA", amounts: "2000, 5000", partition: 0 }, { key: "UK", amounts: "4000", partition: 2 }].map(row => <div key={row.key} data-country-key={row.key} data-country-destination={row.partition} className="grid gap-2 rounded-xl border border-neutral-600 p-3 sm:grid-cols-[1fr_auto_1fr]"><div className="rounded-lg bg-sky-950/25 p-3 text-sm"><p className="font-semibold text-sky-200">Record key: {row.key}</p><p className="mt-1 text-xs text-neutral-300">Payload amount(s): {row.amounts}</p></div><span aria-hidden="true" className="self-center text-center text-neutral-400">→</span><div className="rounded-lg border border-emerald-800 bg-emerald-950/25 p-3 text-sm font-semibold text-emerald-200">Partition {row.partition}</div></div>)}</div>
    <p className="mt-3 text-sm text-neutral-400">Partition 3: no record from this five-record sample</p>
    <figcaption className={caption}>Illustrative assignments, not actual Murmur2 outputs. Repeated keys share a destination under stable serialization, partitioning logic, and partition count. Other keys may share these same partitions. See <a href="https://kafka.apache.org/41/configuration/producer-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">producer key routing</a>.</figcaption>
  </figure>;

  if (name === "country-shared-partitions") return <figure aria-label="Illustrative country-key collisions across four partitions. Partition zero contains USA, Canada, Brazil; partition one India, Japan, France; partition two UK, Australia, Spain; partition three Germany, Italy, China. These are hypothetical groups, not calculated hashes." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Same key is stable; different keys can share a partition</p>
    <div className="grid gap-3 sm:grid-cols-2">{[["USA", "Canada", "Brazil"], ["India", "Japan", "France"], ["UK", "Australia", "Spain"], ["Germany", "Italy", "China"]].map((countries, partition) => <div key={partition} className="rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="mb-3 text-sm font-semibold text-sky-200">Partition {partition}</p><div className="flex flex-wrap gap-2">{countries.map(country => <span key={country} data-shared-country={country} data-shared-partition={partition} className="rounded border border-neutral-600 px-2 py-1 text-xs">{country}</span>)}</div></div>)}</div>
    <figcaption className={caption}>Twelve illustrative keys share four partitions. Hash-based routing does not reserve a partition per country. These destinations are examples, not computed hashes.</figcaption>
  </figure>;

  if (name === "country-traffic-skew") return <figure aria-label="Hypothetical event-volume distribution with each country mapped to a distinct partition: India seventy percent, USA fifteen percent, UK ten percent, Germany five percent. The India partition can bottleneck even when other partitions have spare capacity." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Uneven country traffic can create a hot partition</p>
    <p className="mb-4 text-sm leading-6 text-neutral-300">Separate scenario: each of these four countries maps to a different partition.</p>
    <div className="space-y-4">{[{ country: "India", percent: 70 }, { country: "USA", percent: 15 }, { country: "UK", percent: 10 }, { country: "Germany", percent: 5 }].map(row => <div key={row.country} data-traffic-country={row.country} data-traffic-percent={row.percent}><div className="mb-2 flex justify-between gap-2 text-sm"><span>{row.country}</span><span className="font-mono text-white">{row.percent}%</span></div><div aria-hidden="true" className="h-6 overflow-hidden rounded bg-neutral-800"><div className={`h-full rounded ${row.percent === 70 ? "bg-amber-400/80" : "bg-sky-400/70"}`} style={{ width: `${row.percent}%` }} /></div></div>)}</div>
    <figcaption className={caption}>Hypothetical shares of total event count, totaling 100%; not measured throughput or equal-sized payloads. Actual key collisions can make skew worse. Composite keys or salting can spread a country's traffic but give up a single country-wide partition order.</figcaption>
  </figure>;

  return null;
}
