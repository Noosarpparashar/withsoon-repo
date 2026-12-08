import KafkaRetentionStorageCalculator from "./KafkaRetentionStorageCalculator";
import KafkaEffectiveRetentionCalculator from "./KafkaEffectiveRetentionCalculator";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const source = "https://kafka.apache.org/41/configuration/topic-configs/";
export const KAFKA_RETENTION_DIAGRAM_NAMES = ["retention-time-window", "retention-key-compaction", "retention-segment-deletion", "retention-storage-model", "retention-size-cleanup", "retention-effective-window-model"];

export default function KafkaRetentionDiagram({ name }: { name: string }) {
  if (name === "retention-storage-model") return <KafkaRetentionStorageCalculator />;
  if (name === "retention-effective-window-model") return <KafkaEffectiveRetentionCalculator />;

  if (name === "retention-size-cleanup") return <figure aria-label="Illustrative size-based cleanup for one partition with a ten GiB target. Before cleanup, four closed three GiB segments and a one GiB active segment total thirteen GiB. Deleting the oldest eligible three GiB segment leaves ten GiB. Other retention conditions and overhead are omitted." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">10 GiB partition target: remove the oldest eligible segment</p><p className="mb-4 text-xs leading-5 text-neutral-400">Conceptual sizes, not segment defaults · replicas and overhead omitted</p>
    <div className="grid gap-4 sm:grid-cols-2">{[false,true].map(cleaned=><div key={String(cleaned)} data-size-retention-stage={cleaned ? "after" : "before"} className="min-w-0 rounded-xl border border-neutral-600 p-3"><p className="text-sm font-semibold text-white">{cleaned ? "After cleanup: 10 GiB" : "Before cleanup: 13 GiB"}</p><ol className="mt-3 space-y-2">{[3,3,3,3,1].map((size,index)=>{
      const removed=cleaned && index===0;
      return <li key={index} data-size-retention-segment={index} data-size-retention-gib={removed ? 0 : size} data-size-retention-removed={removed} className={`rounded-lg border p-2 text-xs leading-5 ${removed ? "border-neutral-700 text-neutral-400" : index===0 ? "border-amber-800 bg-amber-950/25" : "border-sky-800 bg-sky-950/20"}`}><p className="font-semibold">Segment {index}{index===4 ? " · active" : " · closed"}</p><p className="mt-1">{removed ? "Removed as a whole" : `${size} GiB${index===0 ? " · oldest eligible" : ""}`}</p></li>;
    })}</ol></div>)}</div>
    <figcaption className={caption}>This example lands exactly on the target by construction. Real segment sizes, eligibility, and cleanup timing can leave usage above or below a configured target. It is not a hard disk cap. See <a href={source} target="_blank" rel="noreferrer" className="text-sky-300 underline">retention.bytes and segment settings</a> and <a href="https://kafka.apache.org/41/configuration/broker-configs/#log.retention.check.interval.ms" target="_blank" rel="noreferrer" className="text-sky-300 underline">periodic retention checks</a>.</figcaption>
  </figure>;

  if (name === "retention-time-window") return <figure aria-label="Illustrative seven-day delete-retention snapshot. Closed segments whose newest record timestamps are nine and eight days old are eligible for time-based cleanup. A six-day-old segment remains inside the time limit and the active segment receives new writes. Consumer progress does not determine eligibility." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">Seven-day time limit, independent of consumer progress</p>
    <p className="mb-4 text-xs leading-5 text-neutral-400">Simplified timestamp ages at one cleanup snapshot; other deletion limits omitted</p>
    <div className="grid gap-3 sm:grid-cols-2">{[{age:"9 days",state:"Eligible for cleanup",expired:true},{age:"8 days",state:"Eligible for cleanup",expired:true},{age:"6 days",state:"Inside time limit",expired:false},{age:"New writes",state:"Active segment",expired:false}].map((item,index)=><div key={item.age} data-retention-age={item.age} data-retention-expired={item.expired} className={`min-w-0 rounded-xl border p-3 ${item.expired ? "border-amber-800 bg-amber-950/25" : "border-emerald-800 bg-emerald-950/20"}`}><p className="text-xs text-neutral-400">{index===3 ? "Current log tail" : "Newest record timestamp age"}</p><p className="mt-2 text-lg font-semibold text-white">{item.age}</p><p className="mt-2 text-xs leading-5">{item.state}</p></div>)}</div>
    <p className="mt-3 rounded-lg border border-sky-800 bg-sky-950/20 p-3 text-sm leading-6 text-sky-200">A lagging consumer does not pin expired segments in the log.</p>
    <figcaption className={caption}>Eligibility is not immediate physical deletion. This is not a precise seven-day guarantee for every record. See <a href={source} target="_blank" rel="noreferrer" className="text-sky-300 underline">time retention and segment settings</a>.</figcaption>
  </figure>;

  if (name === "retention-key-compaction") {
    const records = [{offset:0,key:"A",value:100},{offset:1,key:"B",value:200},{offset:2,key:"A",value:150},{offset:3,key:"B",value:250},{offset:4,key:"A",value:300}];
    return <figure aria-label="Compaction example before and after cleaning an eligible log region. Before: offset zero A100, one B200, two A150, three B250, four A300. After: B250 remains at offset three and A300 at offset four. Offsets zero through two become gaps; retained offsets are not renumbered. The active head and tombstones are omitted." className={frame}>
      <p className="mb-2 text-sm font-semibold text-white">Latest values survive; original offsets stay unchanged</p><p className="mb-4 text-xs leading-5 text-neutral-400">Illustrative eligible region after background cleaning · no tombstones shown</p>
      <div className="grid gap-4 sm:grid-cols-2">{[false,true].map(cleaned=><div key={String(cleaned)} data-retention-compaction-stage={cleaned ? "after" : "before"} className="min-w-0 rounded-xl border border-neutral-600 p-3"><p className="mb-3 text-sm font-semibold text-white">{cleaned ? "After compaction" : "Before compaction"}</p><div className="space-y-2">{records.map(record=>{
        const removed=cleaned && record.offset<3;
        return <div key={record.offset} data-retention-record-offset={record.offset} data-retention-record-removed={removed} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-xs leading-5 ${removed ? "border-neutral-700 text-neutral-400" : "border-emerald-800 bg-emerald-950/20"}`}><span>Offset {record.offset}</span><span className="font-mono">{removed ? "Gap (removed)" : `${record.key} = ${record.value}`}</span></div>;
      })}</div></div>)}</div>
      <figcaption className={caption}>This is a possible cleaned result, not an immediate uniqueness constraint. Several versions may remain until the cleaner processes them. See <a href="https://kafka.apache.org/41/design/design/#log-compaction" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka compaction and offset guarantees</a>.</figcaption>
    </figure>;
  }

  if (name === "retention-segment-deletion") return <figure aria-label="A Kafka partition contains four example segments. Segment zero offsets zero through 999 is eligible for deletion as a whole. Segments one and two are retained. Segment three offsets 3000 through 3500 is the active write segment. Offset ranges are illustrative and need not be dense in real logs." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Delete retention removes eligible segments as units</p>
    <ol className="grid gap-3 sm:grid-cols-2">{[{range:"0–999",status:"Eligible for deletion"},{range:"1000–1999",status:"Retained"},{range:"2000–2999",status:"Retained"},{range:"3000–3500",status:"Active · receiving writes"}].map((segment,index)=><li key={segment.range} data-retention-segment={index} className={`min-w-0 rounded-xl border p-3 ${index===0 ? "border-amber-800 bg-amber-950/25" : "border-sky-800 bg-sky-950/20"}`}><p className="text-sm font-semibold text-white">Segment {index}</p><p className="mt-2 font-mono text-xs leading-5">Offsets {segment.range}</p><p className="mt-2 text-xs leading-5">{segment.status}</p></li>)}</ol>
    <figcaption className={caption}>A conceptual snapshot; ranges are illustrative, not segment-size defaults. Rolling, retention checks, and file-deletion delays affect timing. See <a href={source} target="_blank" rel="noreferrer" className="text-sky-300 underline">topic segment and deletion settings</a> and <a href="https://kafka.apache.org/41/configuration/broker-configs/#log.retention.check.interval.ms" target="_blank" rel="noreferrer" className="text-sky-300 underline">broker cleanup-check interval</a>. For expired consumer offsets, see <a href="https://kafka.apache.org/41/configuration/consumer-configs/#auto.offset.reset" target="_blank" rel="noreferrer" className="text-sky-300 underline">offset-reset behavior</a>.</figcaption>
  </figure>;

  return null;
}
