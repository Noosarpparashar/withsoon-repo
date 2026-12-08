"use client";

import { useId, useState } from "react";
const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";
const control = "mt-2 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const button = "rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300";
const caption = "mt-3 text-xs leading-5 text-neutral-400";
const scenarios = [
  { key: "retry", label: "Retry the same query/checkpoint batch", query: "query-v1", event: "TXN_001", expected: 1 },
  { key: "replay", label: "New checkpoint replays the same logical event", query: "query-v2", event: "TXN_001", expected: 1 },
  { key: "independent", label: "Another query has a different legitimate event", query: "query-v2", event: "TXN_002", expected: 2 },
];
const policies = [
  { key: "append", label: "Plain append on every callback" },
  { key: "scoped", label: "Atomic ledger by stable query scope and batch ID" },
  { key: "unscoped", label: "Unsafe ledger by batch ID alone" },
  { key: "event", label: "Atomic business-scope and event-ID protection" },
];

export function KafkaExactlyOnceBatchScopeExplorer() {
  const id = useId();
  const [scenarioKey, setScenario] = useState("retry");
  const [policy, setPolicy] = useState("append");
  const scenario = scenarios.find(item => item.key === scenarioKey) ?? scenarios[0];
  const key = `${scenario.query}:7`;
  const apply = policy === "append" || (policy === "scoped" && key !== "query-v1:7") || (policy === "event" && scenario.event !== "TXN_001");
  const total = 1 + Number(apply);
  const result = total < scenario.expected ? "missing" : total > scenario.expected ? "duplicate" : policy === "unscoped" ? "unsafe" : "matches";
  const resultText = { missing: "Missing intended effect", duplicate: "Duplicate effect", unsafe: "Unsafe unscoped key", matches: "Counts match intended events" }[result];
  return <figure aria-label="Spark foreachBatch query scope and batch ID replay explorer" className={frame}>
    <p className="text-sm font-semibold text-white">Batch 7 is not a global event identity</p><p className="mt-2 text-xs leading-5 text-neutral-400">Previously committed: one TXN_001 effect from query-v1, batch 7. Protected alternatives retained their corresponding marker.</p>
    <label htmlFor={`${id}-scenario`} className="mt-4 block text-sm font-semibold text-sky-200">Current callback scenario</label><select id={`${id}-scenario`} value={scenarioKey} onChange={event => setScenario(event.target.value)} className={control}>{scenarios.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
    <label htmlFor={`${id}-policy`} className="mt-4 block text-sm font-semibold text-sky-200">Destination replay protocol</label><select id={`${id}-policy`} value={policy} onChange={event => setPolicy(event.target.value)} className={control}>{policies.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
    <dl aria-live="polite" className="mt-4 grid gap-3 sm:grid-cols-2">{[["Current scoped batch key", key], ["Current logical event", scenario.event], ["New destination effects on this callback", String(Number(apply))], ["Total committed destination effects", String(total)], ["Intended distinct logical events", String(scenario.expected)], ["Modeled result", resultText]].map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><dt className="text-xs leading-5 text-neutral-300">{label}</dt><dd className="mt-2 break-words text-lg font-semibold text-white"><output aria-label={label}>{value}</output></dd></div>)}</dl>
    <p role="status" data-eos-batch-result={result} className={`mt-4 rounded-xl border p-3 text-xs leading-5 ${result === "matches" ? "border-emerald-800 bg-emerald-950/20 text-emerald-200" : "border-amber-800 bg-amber-950/20 text-amber-200"}`}>{result === "missing" ? "An unscoped batch-7 marker suppressed TXN_002 even though it is a new event. Preventing duplicates must not discard legitimate input." : result === "duplicate" ? policy === "scoped" ? "The new query has a new batch key, so its valid batch ledger does not recognize the old business event. Event-level protection is needed across this replay." : "The callback repeats an already committed effect because this append has no replay protection." : result === "unsafe" ? "The counts happen to match here, but a batch ID without query scope can collide with unrelated work. This is not a safe global protocol." : "The counts match this scenario. This arithmetic alone does not establish an end-to-end exactly-once guarantee."}</p>
    <p className="mt-3 text-xs leading-5 text-neutral-300">All examples use one intended business operation. Distinct business operations need distinct scopes even when consuming the same event. Atomic ledger policies assume the accepted data/effect and marker commit together.</p><button type="button" className={`mt-4 ${button}`} onClick={() => { setScenario("retry"); setPolicy("append"); }}>Reset batch scope example</button>
    <figcaption className={caption}>Hypothetical batch 7 in every query, initially retained destination evidence, and one valid event per callback. No Spark or database operation runs. A new runId is not a stable query scope. See <a href="https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch" target="_blank" rel="noreferrer" className="text-sky-300 underline">foreachBatch guarantees</a>, <a href="https://spark.apache.org/docs/latest/api/python/reference/pyspark.ss/api/pyspark.sql.streaming.StreamingQuery.id.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">query.id</a>, and <a href="https://spark.apache.org/docs/latest/api/python/reference/pyspark.ss/api/pyspark.sql.streaming.StreamingQuery.runId.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">runId</a>.</figcaption>
  </figure>;
}

const causes = [
  { key: "source", label: "Same event ID exists in distinct source records", boundary: "Exactly-once processing can correctly process both input records.", check: "Compare full Kafka identity, logical event ID, payload, and intentional routing.", response: "Use stable business-event identity and a properly scoped deduplication contract." },
  { key: "sink", label: "An external sink commits before progress is saved", boundary: "The external destination may be outside the processor's commit boundary.", check: "Trace destination commits, progress/checkpoint completion, and retries around the failure.", response: "Use replay-safe destination effects or an atomic marker-plus-conditional-mutation protocol." },
  { key: "isolation", label: "A reader observes aborted transactional output", boundary: "read_uncommitted does not enforce committed-only transactional visibility.", check: "Inspect transaction outcomes and the actual downstream reader isolation.", response: "Use appropriate committed-only consumption; separately committed logical duplicates still need their own identity rule." },
  { key: "recovery", label: "Checkpoint, group, or restored progress changed", boundary: "A new recovery identity can start a new replay contract while old sink effects remain.", check: "Compare checkpoints, query IDs, group IDs, source bounds, and destination ledger restoration.", response: "Preserve compatible recovery state and define cross-replay destination identity and reconciliation." },
  { key: "batch", label: "foreachBatch repeats a JDBC append", boundary: "The callback's at-least-once default is not a global database transaction.", check: "Inspect stable query scope, batch ID, partial writes, executor connections, and marker/data commit atomicity.", response: "Use a compatible atomic scoped-batch protocol or event-level replay protection; do not use batch ID alone." },
  { key: "expiry", label: "An event ID returns after state eviction", boundary: "A bounded state store is not permanent historical deduplication.", check: "Inspect event timestamps, the effective watermark, retained state, and source replay age.", response: "Choose an appropriate horizon and durable business uniqueness where required; too-late rows may instead be dropped." },
  { key: "writers", label: "Independent pipelines perform the same sink operation", boundary: "Per-query or per-group guarantees do not create one global sink owner.", check: "Compare business-operation scopes, pipeline identities, and destination ownership.", response: "Coordinate the shared operation or enforce its shared identity, while preserving different intended operations." },
  { key: "fanout", label: "One input creates several output rows", boundary: "One correct execution may legitimately produce multiple outputs.", check: "Check join match counts, reference-data uniqueness, explode/flatMap logic, and expected cardinality.", response: "Correct unintended transformation expansion; do not assume every multi-row result is a retry duplicate." },
];
export function KafkaExactlyOnceCauseExplorer() {
  const id = useId();
  const [selected, setSelected] = useState("source");
  const cause = causes.find(item => item.key === selected) ?? causes[0];
  return <figure aria-label="Exactly once apparent duplicate cause explorer" className={frame}>
    <p className="text-sm font-semibold text-white">Locate the observation relative to the promised guarantee</p><label htmlFor={id} className="mt-4 block text-sm font-semibold text-sky-200">Observed apparent duplication</label><select id={id} value={selected} onChange={event => setSelected(event.target.value)} className={control}>{causes.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
    <div aria-live="polite" data-eos-duplicate-cause={cause.key} className="mt-4 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-sm font-semibold leading-6 text-sky-200">{cause.label}</p><dl className="mt-4 space-y-4">{[["Boundary", cause.boundary], ["Evidence to check", cause.check], ["Targeted response", cause.response]].map(([label, value]) => <div key={label}><dt className="text-xs font-semibold text-white">{label}</dt><dd className="mt-1 text-sm leading-6 text-neutral-200">{value}</dd></div>)}</dl></div><button type="button" className={`mt-4 ${button}`} onClick={() => setSelected("source")}>Reset EOS diagnosis</button><figcaption className={caption}>A reasoning guide, not a live diagnosis. If retries duplicate committed effects inside the actual promised boundary, investigate a violated contract or implementation problem. See <a href="https://kafka.apache.org/44/streams/developer-guide/config-streams/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka Streams processing guarantees</a> and <a href="https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">Spark sink guarantees</a>.</figcaption>
  </figure>;
}
