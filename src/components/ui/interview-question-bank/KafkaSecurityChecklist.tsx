"use client";

import { useId, useState } from "react";

const items = [
  "Enable TLS on all communication paths",
  "Require appropriate SASL, mTLS, or MSK IAM authentication",
  "Implement least-privilege ACLs or IAM policies",
  "Disable unnecessary unsecured listeners",
  "Enable and verify storage encryption",
  "Use private networks and restricted endpoints",
  "Use centralized secret management",
  "Rotate credentials and certificates",
  "Minimize, mask, tokenize, or encrypt sensitive data",
  "Configure client quotas and resource controls",
  "Collect monitoring and security audit evidence",
  "Secure Schema Registry, Connect, and adjacent services",
  "Patch brokers and client libraries regularly",
];

export default function KafkaSecurityChecklist() {
  const id = useId();
  const [checked, setChecked] = useState<string[]>([]);
  return <figure aria-label="Manual Kafka security review checklist with thirteen items" className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5">
    <p className="text-sm font-semibold text-white">Kafka security review</p>
    <p className="mt-2 text-xs leading-5 text-neutral-400">Mark items after verifying your environment. These are manual notes, not a cluster scan or security score.</p>
    <p aria-live="polite" className="mt-4 text-lg font-semibold text-sky-200"><output aria-label="Security items reviewed">{checked.length}/{items.length} reviewed</output></p>
    <div role="progressbar" aria-label="Manual review progress" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={checked.length} className="mt-3 h-3 overflow-hidden rounded-full bg-neutral-800"><div className="h-full bg-sky-400 transition-[width]" style={{ width: `${checked.length / items.length * 100}%` }} /></div>
    <div className="mt-4 grid gap-2 sm:grid-cols-2">{items.map((item, index) => <label key={item} htmlFor={`${id}-${index}`} className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-neutral-700 p-3 text-xs leading-5 hover:bg-neutral-900">
      <input id={`${id}-${index}`} type="checkbox" checked={checked.includes(item)} onChange={event => {
        const next = event.target.checked;
        setChecked(previous => next ? previous.includes(item) ? previous : [...previous, item] : previous.filter(value => value !== item));
      }} className="mt-0.5 h-4 w-4 shrink-0 accent-sky-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300" />
      <span>{item}</span>
    </label>)}</div>
    <button type="button" onClick={() => setChecked([])} className="mt-4 rounded-lg border border-neutral-600 px-3 py-2 text-sm hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Reset security review</button>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">This view changes no Kafka, cloud, or application settings. Notes are not saved and reset when the checklist is remounted or the page reloads. Adapt the review to your deployment and verify controls independently. See the <a href="https://kafka.apache.org/44/security/security-model/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Apache Kafka security model</a>.</figcaption>
  </figure>;
}
