"use client";

import { useId, useState } from "react";

const scenarios = {
  cdc: { label: "Existing Kafka CDC stack", choice: "Start with Kafka", reason: "Reuse the established Debezium/Kafka Connect and Spark path when it meets the requirements.", verify: "Validate connector coverage, schemas, replay, sink recovery, throughput, and provider support." },
  streams: { label: "Kafka Streams stateful applications", choice: "Start with Kafka", reason: "Kafka Streams integrates Kafka topics, state stores, joins, and supported transactional processing.", verify: "Check the actual topology and recovery needs; external effects need their own replay protection." },
  tenants: { label: "Multi-region tenant messaging", choice: "Evaluate Pulsar and alternatives", reason: "Native tenants/namespaces and built-in geo-replication may simplify the required messaging policy model.", verify: "Test isolation, replication lag, failover, connectors, and operational cost; native features are not automatic guarantees." },
  delay: { label: "Native delayed tasks", choice: "Evaluate Pulsar", reason: "Native delayed delivery can fit supported Shared or Key_Shared subscription workloads.", verify: "Verify subscription behavior, timing, TTL, redelivery, backlog, and client compatibility in the chosen version." },
  queue: { label: "Queue-style work sharing", choice: "Evaluate both", reason: "Pulsar subscriptions and supported modern Kafka share groups can both support cooperative work distribution.", verify: "Match acknowledgements, ordering trade-offs, retry behavior, broker/client versions, and service feature support." },
} as const;
type Scenario = keyof typeof scenarios;

export default function KafkaPulsarScenarioExplorer() {
  const id = useId();
  const [selected, setSelected] = useState<Scenario>("cdc");
  const scenario = scenarios[selected];
  return <figure aria-label="Kafka versus Pulsar workload scenario explorer" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Explore the reason for a starting preference</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">Scenario guidance, not a score, benchmark, or live compatibility check</p>
    <label htmlFor={id} className="mt-4 block text-xs font-semibold text-sky-200">Workload scenario</label>
    <select id={id} value={selected} onChange={event => { if (event.target.value in scenarios) setSelected(event.target.value as Scenario); }} className="mt-3 w-full min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">{Object.entries(scenarios).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}</select>
    <div aria-live="polite" data-platform-scenario={selected} className="mt-4 rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="text-lg font-semibold leading-7 text-sky-200"><output aria-label="Scenario starting preference">{scenario.choice}</output></p><p className="mt-3 text-sm leading-6 text-white">{scenario.reason}</p><p className="mt-3 text-xs leading-5 text-neutral-300">{scenario.verify}</p></div>
    <button type="button" onClick={() => setSelected("cdc")} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset platform scenario</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Preferences depend on the stated scenario. Verify current product, client, and provider behavior. See <a href="https://kafka.apache.org/42/getting-started/upgrade/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka share-group support</a>, <a href="https://pulsar.apache.org/docs/4.1.x/concepts-messaging/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Pulsar subscription and delay behavior</a>, and <a href="https://pulsar.apache.org/docs/4.1.x/concepts-multi-tenancy/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Pulsar tenancy concepts</a>.</figcaption>
  </figure>;
}
