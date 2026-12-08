import KafkaPeakSizingCalculator from "./KafkaPeakSizingCalculator";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const linkClass = "text-sky-300 underline";
export const KAFKA_PEAK_SIZING_DIAGRAM_NAMES = ["peak-sizing-zone-layout", "peak-sizing-partition-assignment", "peak-sizing-resource-bounds", "peak-sizing-directional-network", "peak-sizing-capacity-calculator"];

export default function KafkaPeakSizingDiagram({ name }: { name: string }) {
  if (name === "peak-sizing-capacity-calculator") return <KafkaPeakSizingCalculator />;

  if (name === "peak-sizing-zone-layout") return <figure aria-label="Illustrative peak-based three-zone design: each zone has twelve data brokers, one dedicated controller, thirty producer workers, and one hundred fifty consumer workers per full-stream group. Totals are thirty-six brokers, three controllers, ninety producers, and four hundred fifty consumers per group. Use six hundred partitions in the balanced candidate; all rates and guarantees require testing." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Peak-based candidate, with explicit worker and broker margins</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">2:1 compression scenario · 600 partitions · RF3 · three full-stream groups</p>
    <div className="grid gap-3 sm:grid-cols-3">{[1, 2, 3].map(zone => <div key={zone} data-peak-zone={zone} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">AZ {zone}</p><ul className="mt-3 space-y-2">{["12 data brokers", "1 dedicated controller", "30 producer workers", "150 consumers per group"].map(item => <li key={item} className="rounded-lg border border-neutral-600 p-2 text-xs leading-5 text-white">{item}</li>)}</ul></div>)}</div>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">One zone lost: 24 data brokers, 2 controllers, 60 producers, and 300 consumers per group remain. Verify replica placement, quorum, capacity, and recovery.</p>
    <figcaption className={caption}>Separate scenario from question 39's different hardware/compression assumptions. Counts alone do not prove an SLA. See <a href="https://kafka.apache.org/44/operations/basic-kafka-operations/#balancing-replicas-across-racks" target="_blank" rel="noreferrer" className={linkClass}>rack-aware placement</a>.</figcaption>
  </figure>;

  if (name === "peak-sizing-partition-assignment") return <figure aria-label="Uniform two-million-event-per-second input and three hundred surviving consumers: five hundred forty partitions put about seven thousand four hundred seven events per second on a two-partition worker, above a seven-thousand budget. Six hundred partitions put about six thousand six hundred sixty-seven on a two-partition worker. Actual skew and assignors may differ." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Aggregate worker capacity does not prove each assignment fits</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Peak 2,000,000 events/s · 300 surviving workers · target 7,000 events/s/worker</p>
    <div className="grid gap-3 sm:grid-cols-2">{[540, 600].map(partitions => { const perWorker = Math.ceil(partitions / 300) * 2000000 / partitions; const fits = perWorker <= 7000; return <div key={partitions} data-peak-partition-choice={partitions} data-peak-partition-fit={fits} className={`min-w-0 rounded-xl border p-3 ${fits ? "border-emerald-800 bg-emerald-950/20" : "border-amber-800 bg-amber-950/20"}`}><p className="text-sm font-semibold text-white">{partitions} partitions</p><p className="mt-3 text-xs leading-5 text-neutral-300">A busiest worker handles two equal-rate partitions.</p><p className="mt-3 text-lg font-semibold leading-7 text-white">{perWorker.toLocaleString("en-US", { maximumFractionDigits: 2 })} events/s</p><p className="mt-3 rounded-lg border border-neutral-600 p-2 text-xs leading-5">{fits ? "Fits this simplified worker budget" : "Exceeds the 70% worker target"}</p></div>; })}</div>
    <figcaption className={caption}>The 600-partition choice assumes a balanced single-topic or equivalent assignment. Multiple-topic range assignment and hot keys need separate checks. See <a href="https://kafka.apache.org/44/javadoc/org/apache/kafka/clients/consumer/RangeAssignor.html" target="_blank" rel="noreferrer" className={linkClass}>Kafka's integer partition assignment</a>. The rates here are arithmetic inferences, not measurements.</figcaption>
  </figure>;

  if (name === "peak-sizing-resource-bounds") return <figure aria-label="Modeled broker constraints: eighteen for peak replica writes, fifteen for ingress, eighteen for egress, twenty-seven after throughput zone-loss margin, and thirty-three for local storage. Thirty-three is already evenly divisible across three zones. Choosing thirty-six adds one operating-margin broker per zone; mixed disk reads and other bottlenecks still need testing." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Take the largest modeled constraint, then state extra policy margins</p>
    <dl className="grid gap-3 sm:grid-cols-2">{[
      { key: "writes", title: "Replica writes", formula: "ceil(3,000 / 175)", count: 18 },
      { key: "ingress", title: "Network ingress", formula: "ceil(3,000 / 210)", count: 15 },
      { key: "egress", title: "Network egress", formula: "ceil(5,000 / 280)", count: 18 },
      { key: "zone", title: "Throughput + zone loss", formula: "ceil(18 / (2/3))", count: 27 },
      { key: "storage", title: "Local-disk budget", formula: "ceil(1,296 TB / 40 TB)", count: 33 },
      { key: "candidate", title: "Candidate with explicit margin", formula: "33 + one broker per zone", count: 36 },
    ].map(item => <div key={item.key} data-peak-broker-bound={item.key} data-peak-broker-count={item.count} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><dt className="text-xs font-semibold leading-5 text-sky-200">{item.title}</dt><dd className="mt-2 text-xl font-semibold text-white">{item.count} brokers</dd><p className="mt-3 text-xs leading-5 text-neutral-300">{item.formula}</p></div>)}</dl>
    <p className="mt-4 rounded-xl border border-amber-800 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">Mixed physical I/O, CPU, cache misses, rebuilds, skew, and overhead remain test requirements. The modeled bounds are not a completed performance validation.</p>
    <figcaption className={caption}>All capacities are hypothetical inputs. Selecting 36 is an explicit margin choice, not required rounding of 33 for three zones. See <a href="https://kafka.apache.org/44/operations/hardware-and-os/" target="_blank" rel="noreferrer" className={linkClass}>Kafka hardware considerations</a>.</figcaption>
  </figure>;

  if (name === "peak-sizing-directional-network") return <figure aria-label="Peak compressed cluster broker ingress is twenty-four gigabits per second and egress forty. With thirty-six brokers, average ingress is eighty-three point three three MB per second and egress one hundred thirty-eight point eight nine. With twenty-four survivors and unchanged aggregate transfers, ingress is one hundred twenty-five and egress two hundred eight point three three MB per second. Real imbalance, recovery, and interface limits need testing." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Ingress and egress are separate capacity checks</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Peak compressed payload model: cluster ingress 24 Gbps · egress 40 Gbps</p>
    <div className="grid gap-3 sm:grid-cols-2">{[{ brokers: 36, title: "Healthy candidate" }, { brokers: 24, title: "One-zone loss" }].map(item => <div key={item.brokers} data-peak-network-brokers={item.brokers} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold text-sky-200">{item.title}: {item.brokers} brokers</p><dl className="mt-3 space-y-3">{[{ direction: "ingress", total: 3000 }, { direction: "egress", total: 5000 }].map(row => <div key={row.direction} data-peak-network-direction={row.direction} data-peak-network-mbps={row.total / item.brokers}><dt className="text-xs capitalize leading-5 text-neutral-400">{row.direction}</dt><dd className="mt-1 text-sm font-semibold leading-6 text-white">{(row.total / item.brokers).toLocaleString("en-US", { maximumFractionDigits: 2 })} MB/s</dd><dd className="mt-1 text-xs leading-5 text-neutral-300">{(row.total / item.brokers * 8 / 1000).toFixed(2)} Gbps</dd></div>)}</dl></div>)}</div>
    <figcaption className={caption}>Ideal per-broker averages with unchanged aggregate traffic, not peak load on each broker. Account for replica recovery, replay, skew, TLS, and network/fabric constraints. See <a href="https://kafka.apache.org/44/design/design/" target="_blank" rel="noreferrer" className={linkClass}>Kafka replication and cache behavior</a> and <a href="https://kafka.apache.org/44/configuration/producer-configs/" target="_blank" rel="noreferrer" className={linkClass}>producer batching/compression</a>.</figcaption>
  </figure>;

  return null;
}
