const stages = [
  { title: "Raw data", detail: "Amazon S3", color: "border-blue-400/35 bg-blue-400/5" },
  { title: "Transform and enrich", detail: "Spark on AWS Glue or Amazon EMR", color: "border-amber-400/35 bg-amber-400/5" },
  { title: "Curated tables", detail: "Apache Iceberg on Amazon S3", color: "border-blue-400/35 bg-blue-400/5" },
  { title: "Serve analytical queries", detail: "Amazon Athena and Amazon Redshift", color: "border-emerald-400/35 bg-emerald-400/5" },
  { title: "Consume data", detail: "Dashboards, analysts and ML applications", color: "border-purple-400/35 bg-purple-400/5" },
];

const sharedServices = [
  { title: "Metadata", detail: "Glue Data Catalog" },
  { title: "Orchestration", detail: "Amazon MWAA or Step Functions" },
  { title: "Security and governance", detail: "IAM, KMS, Lake Formation and Secrets Manager" },
  { title: "Monitoring and auditing", detail: "CloudWatch and CloudTrail" },
];

export default function AwsDataEngineeringArchitecture() {
  return (
    <figure className="rounded-2xl border border-neutral-700 bg-[#0b0d10] p-3 text-neutral-200 sm:p-5">
      <figcaption className="mb-4 text-center text-sm font-bold text-white">AWS data pipeline flow</figcaption>
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center">
          <p className="text-sm font-bold leading-5 text-white">Database changes</p>
          <p className="mt-1 text-xs leading-5">AWS DMS captures changes</p>
        </div>
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center">
          <p className="text-sm font-bold leading-5 text-white">Application events</p>
          <p className="mt-1 text-xs leading-5">A consumer writes Amazon MSK events to S3</p>
        </div>
        <div className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</div>
        <div className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</div>
      </div>
      <ol className="mt-2 space-y-2">
        {stages.map(({ title, detail, color }, index) => (
          <li key={title}>
            {index > 0 ? <div className="mb-2 text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</div> : null}
            <div className={`rounded-lg border p-3 text-center ${color}`}>
              <p className="text-sm font-bold leading-5 text-white">{title}</p>
              <p className="mt-1 text-xs leading-5">{detail}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-4 border-t border-neutral-700 pt-4">
        <p className="mb-3 text-xs font-bold text-white">Services used across the pipeline</p>
        <dl className="grid gap-2 sm:grid-cols-2">
          {sharedServices.map(({ title, detail }) => (
            <div key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs leading-5">
              <dt className="font-bold text-white">{title}</dt>
              <dd>{detail}</dd>
            </div>
          ))}
        </dl>
      </div>
    </figure>
  );
}
