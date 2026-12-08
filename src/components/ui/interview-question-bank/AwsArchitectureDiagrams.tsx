import { useState, type ReactNode } from "react";

export function ArchitectureFigure({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <figure className="space-y-3 rounded-2xl border border-neutral-700 bg-[#0b0d10] p-3 text-neutral-200 sm:p-5">
      <figcaption className="text-center text-sm font-bold text-white">{caption}</figcaption>
      {children}
    </figure>
  );
}

function RegionBlock({ title }: { title: string }) {
  return (
    <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
      <p className="mb-2 text-center text-sm font-bold text-white">{title}</p>
      <ul className="grid grid-cols-2 gap-2 text-center text-xs leading-5">
        <li className="rounded-md border border-blue-400/30 bg-neutral-900 p-2">Availability Zone A</li>
        <li className="rounded-md border border-blue-400/30 bg-neutral-900 p-2">Availability Zone B</li>
      </ul>
    </div>
  );
}

export function AwsRegionDiagram() {
  return (
    <ArchitectureFigure caption="Regional infrastructure and edge delivery">
      <RegionBlock title="Example AWS Region" />
      <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">CloudFront edge locations</p>
        <p className="mt-1 text-xs leading-5">Distributed locations that cache and deliver content closer to users</p>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsScalingDiagram() {
  return (
    <ArchitectureFigure caption="Two ways to add compute capacity">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">Scale out</p>
          <p className="text-xs leading-5">Increase the worker count</p>
          <div className="mt-2 rounded-md border border-neutral-700 bg-neutral-900 p-2 text-xs">1 worker</div>
          <p className="py-1 text-neutral-400" aria-hidden="true">↓</p>
          <ul className="grid grid-cols-3 gap-1.5 text-xs">
            <li className="rounded-md border border-blue-400/35 bg-neutral-900 p-1.5">Worker 1</li>
            <li className="rounded-md border border-blue-400/35 bg-neutral-900 p-1.5">Worker 2</li>
            <li className="rounded-md border border-blue-400/35 bg-neutral-900 p-1.5">Worker 3</li>
          </ul>
        </div>
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">Scale up</p>
          <p className="text-xs leading-5">Increase memory per worker</p>
          <div className="mt-2 rounded-md border border-neutral-700 bg-neutral-900 p-2 text-xs">1 worker with 16 GB RAM</div>
          <p className="py-1 text-neutral-400" aria-hidden="true">↓</p>
          <div className="rounded-md border border-amber-400/35 bg-neutral-900 p-2 text-xs">1 worker with 64 GB RAM</div>
        </div>
      </div>
    </ArchitectureFigure>
  );
}

const responsibilities = [
  {
    owner: "Customer — Security in the cloud",
    color: "border-blue-400/35 bg-blue-400/5",
    items: ["Data protection", "IAM and access policies", "Application security", "Encryption configuration", "Network configuration", "OS and software patching where applicable"],
  },
  {
    owner: "AWS — Security of the cloud",
    color: "border-emerald-400/35 bg-emerald-400/5",
    items: ["Physical data centers", "Hardware infrastructure", "Physical networking", "Virtualization", "Underlying infrastructure", "Physical security"],
  },
];

export function AwsResponsibilityDiagram() {
  return (
    <ArchitectureFigure caption="AWS and customer security responsibilities">
      <div className="grid gap-3 sm:grid-cols-2">
        {responsibilities.map(({ owner, color, items }) => (
          <div key={owner} className={`rounded-lg border p-3 ${color}`}>
            <p className="mb-2 text-sm font-bold text-white">{owner}</p>
            <ul className="list-disc space-y-1 pl-4 text-xs leading-5">
              {items.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
        ))}
      </div>
    </ArchitectureFigure>
  );
}

export function AwsAvailabilityDiagram() {
  return (
    <ArchitectureFigure caption="Multi-AZ deployment with optional regional recovery">
      <RegionBlock title="Primary Region with workloads across AZs" />
      <p className="text-center text-xs leading-5 text-neutral-300">
        Asynchronous cross-Region replication when configured
        <span className="block text-lg text-neutral-400" aria-hidden="true">↓</span>
      </p>
      <RegionBlock title="Secondary Region with recovery workloads" />
    </ArchitectureFigure>
  );
}

const iamOutcomes = [
  { title: "Explicit deny", detail: "An explicit deny overrides any allow", color: "border-red-400/35 bg-red-400/5" },
  { title: "Allow", detail: "The effective permissions authorize the request", color: "border-emerald-400/35 bg-emerald-400/5" },
  { title: "Implicit deny", detail: "The effective permissions leave the request unauthorized", color: "border-amber-400/35 bg-amber-400/5" },
];

export function AwsIamEvaluationDiagram() {
  return (
    <ArchitectureFigure caption="IAM request evaluation">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Authenticate the API caller</p>
        <p className="text-xs leading-5">Verify the credentials in the request</p>
      </div>
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Evaluate applicable policies</p>
        <p className="text-xs leading-5">Check the requested action, resource and conditions</p>
      </div>
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
      <dl className="grid gap-2 sm:grid-cols-3">
        {iamOutcomes.map(({ title, detail, color }) => (
          <div key={title} className={`rounded-lg border p-3 text-center ${color}`}>
            <dt className="text-sm font-bold leading-5 text-white">{title}</dt>
            <dd className="mt-1 text-xs leading-5">{detail}</dd>
          </div>
        ))}
      </dl>
    </ArchitectureFigure>
  );
}

export function AwsGlueRoleDiagram() {
  return (
    <ArchitectureFigure caption="Glue ETL access through a dedicated role">
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">AWS Glue assumes the IAM role for the job</p>
        <p className="text-xs leading-5">AWS STS provides temporary credentials</p>
      </div>
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
      <ol className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-1 text-center sm:gap-2">
        <li className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-2">
          <p className="text-sm font-bold leading-5 text-white">Bronze S3</p>
          <p className="mt-1 text-xs leading-5">Read raw data</p>
        </li>
        <li className="self-center text-lg text-neutral-400" aria-hidden="true">→</li>
        <li className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-2">
          <p className="text-sm font-bold leading-5 text-white">Glue job</p>
          <p className="mt-1 text-xs leading-5">Transform records</p>
        </li>
        <li className="self-center text-lg text-neutral-400" aria-hidden="true">→</li>
        <li className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-2">
          <p className="text-sm font-bold leading-5 text-white">Silver S3</p>
          <p className="mt-1 text-xs leading-5">Write results</p>
        </li>
      </ol>
    </ArchitectureFigure>
  );
}

export function ArchitectureFlow({ caption, steps }: { caption: string; steps: { title: string; detail: string }[] }) {
  return (
    <ArchitectureFigure caption={caption}>
      <ol className="space-y-2">
        {steps.map(({ title, detail }, index) => (
          <li key={title}>
            {index > 0 ? <p className="mb-2 text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p> : null}
            <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
              <p className="text-sm font-bold text-white">{title}</p>
              <p className="text-xs leading-5">{detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </ArchitectureFigure>
  );
}

export function AwsLambdaArchitectureDiagram() {
  return (
    <ArchitectureFlow caption="Event-driven Lambda architecture" steps={[
      { title: "Event sources", detail: "S3 and EventBridge push events. Event source mappings read from SQS, Kinesis or Kafka (including MSK)." },
      { title: "AWS Lambda", detail: "AWS runs the runtime and handler in isolated execution environments and adds environments as invocation demand grows." },
      { title: "Downstream services", detail: "The handler can start Glue or Step Functions workflows, write to S3, or update DynamoDB." },
      { title: "Security and monitoring", detail: "IAM, KMS and Secrets Manager support access and encryption. CloudWatch tracks logs and metrics across the flow." },
    ]} />
  );
}

const lambdaFollowUpFlows = {
  "lambda-starts": [
    { caption: "Cold start", steps: [
      { title: "Invocation arrives", detail: "No initialized environment is available for this request." },
      { title: "Initialize a new environment", detail: "Start the runtime, load dependencies and run code outside the handler." },
      { title: "Execute the handler", detail: "Process the event after initialization." },
    ] },
    { caption: "Warm start", steps: [
      { title: "Invocation arrives", detail: "An initialized environment is available." },
      { title: "Reuse the environment", detail: "SDK clients and temporary files may still be available. Check that open connections are healthy." },
      { title: "Execute the handler", detail: "Process the new event with the existing runtime." },
    ] },
  ],
  "lambda-invocation-modes": [
    { caption: "Synchronous invocation", steps: [
      { title: "Client sends a request", detail: "The client waits while Lambda runs the handler." },
      { title: "Lambda returns the result", detail: "The client or invoking service decides whether to retry." },
    ] },
    { caption: "Asynchronous invocation", steps: [
      { title: "Event enters Lambda’s queue", detail: "The caller receives an acknowledgement once Lambda accepts the event." },
      { title: "Lambda invokes the handler", detail: "Processing and retries happen separately from the original request." },
    ] },
    { caption: "Event source mapping", steps: [
      { title: "Lambda polls the source", detail: "A managed poller reads records from a queue or stream." },
      { title: "Lambda invokes with a batch", detail: "The result determines which messages are deleted or where stream processing resumes." },
    ] },
  ],
  "lambda-backpressure": [
    { caption: "Buffer bursts and cap downstream load", steps: [
      { title: "Producers send events to SQS", detail: "The queue holds messages when arrivals outpace processing." },
      { title: "Lambda polls within a concurrency limit", detail: "Bound simultaneous batches so the consumer stays within downstream capacity." },
      { title: "Success, retry or dead-letter queue", detail: "SQS deletes successful messages. Failed messages become visible for retry and can move to a DLQ after the configured receive limit." },
    ] },
  ],
  "lambda-private-rds": [
    { caption: "Private PostgreSQL access through RDS Proxy", steps: [
      { title: "VPC-connected Lambda", detail: "Lambda uses private subnets and a dedicated security group. Its execution role grants access only to the required AWS resources." },
      { title: "RDS Proxy", detail: "Allow TLS traffic on PostgreSQL port 5432 from the Lambda security group. The proxy pools database connections and can use credentials stored in Secrets Manager." },
      { title: "Private RDS PostgreSQL", detail: "Allow connections from the proxy security group. Enable TLS for the database connection." },
    ] },
  ],
  "lambda-idempotency": [
    { caption: "Idempotent ingestion from S3 to analytics storage", steps: [
      { title: "S3 sends the object event to SQS", detail: "SQS buffers spikes and can send repeatedly failed messages to a dead-letter queue for controlled replay." },
      { title: "Lambda claims the event in DynamoDB", detail: "Validate the event and conditionally acquire a lease using a stable key for the object version." },
      { title: "Glue or EMR runs ETL", detail: "Track the downstream job so a retry can reconcile an existing run before submitting another." },
      { title: "Iceberg or Redshift commits the output", detail: "Use idempotent writes, then mark the event complete in the processing table and record the successful run." },
    ] },
  ],
};

export function AwsLambdaFollowUpDiagram({ name }: { name: string }) {
  if (!Object.hasOwn(lambdaFollowUpFlows, name)) return null;
  const flows = lambdaFollowUpFlows[name as keyof typeof lambdaFollowUpFlows];
  const columns = flows.length === 3 ? "sm:grid-cols-3" : flows.length === 2 ? "sm:grid-cols-2" : "";

  return (
    <div className={`grid gap-3 ${columns}`}>
      {flows.map((flow) => <ArchitectureFlow key={flow.caption} {...flow} />)}
    </div>
  );
}

export function AwsLambdaInvocationDiagram() {
  return (
    <ArchitectureFlow caption="Lambda invocation lifecycle" steps={[
      { title: "Receive an event", detail: "An API request, asynchronous trigger or event source mapping invokes the function." },
      { title: "Prepare the execution environment", detail: "Lambda reuses an initialized environment if available or initializes the runtime and dependencies in a new one." },
      { title: "Run the handler", detail: "The handler receives the payload, applies business logic and calls downstream services." },
      { title: "Finish the invocation", detail: "Lambda returns a synchronous response or completes background processing. The environment may stay available for reuse." },
    ]} />
  );
}

export function AwsLambdaIngestionDiagram() {
  return (
    <ArchitectureFlow caption="Event-driven transaction ingestion" steps={[
      { title: "Amazon S3 landing zone", detail: "A new transaction file arrives." },
      { title: "S3 event notification", detail: "An ObjectCreated event invokes the Lambda function." },
      { title: "AWS Lambda", detail: "Validate file metadata and submit processing." },
      { title: "AWS Glue or EMR", detail: "Run distributed ETL and data quality checks." },
      { title: "Amazon S3 and Apache Iceberg", detail: "Publish curated analytical tables." },
      { title: "Athena or Redshift", detail: "Query curated data for analytics and reporting." },
    ]} />
  );
}

const orchestrationFlows = {
  "mwaa-components": {
    caption: "How a conventional MWAA environment runs an Airflow task",
    steps: [
      { title: "Amazon S3 supplies workflow files", detail: "MWAA synchronizes DAG files. The environment also uses the configured requirements and plugins." },
      { title: "Airflow parses and schedules the DAG", detail: "The DAG processor parses workflow definitions. The scheduler creates runs and checks dependencies, pools and concurrency before queuing tasks." },
      { title: "Celery executor dispatches through Amazon SQS", detail: "The task queue connects the scheduler to the available Airflow workers." },
      { title: "A worker runs the operator", detail: "The worker can submit work to Glue, EMR, Redshift or Lambda. Distributed compute runs in the target service." },
    ],
  },
  "airflow-pool": {
    caption: "A shared pool limits concurrent database extraction",
    steps: [
      { title: "Eight extraction tasks are ready", detail: "Each task requests one slot from the five-slot postgres_ingestion pool." },
      { title: "Tasks 1–5 occupy the five slots", detail: "Tasks 6–8 wait, even if Airflow has spare worker capacity." },
      { title: "A task completes and releases its slot", detail: "One waiting task can start. Other DAGs using the same pool share the same limit." },
    ],
  },
  "mwaa-dag-factory": {
    caption: "Metadata-driven orchestration for 300 pipelines",
    steps: [
      { title: "Central pipeline configuration", detail: "Define each source, target, schedule, dependency, deadline and resource pool." },
      { title: "Reusable DAG factory", detail: "Validate configuration and generate consistent DAGs for Finance (100), Customer (80) and Operations (120)." },
      { title: "Amazon MWAA schedules the generated DAGs", detail: "Apply shared pool limits, dependency rules and backfill controls." },
      { title: "Execution services run the work", detail: "Submit jobs to Glue or EMR, start Step Functions workflows, and publish or query in Redshift or Athena." },
      { title: "Central monitoring links each run to its jobs", detail: "Track pipeline run IDs and external job IDs in logs and audit tables. Use shared alerts and data quality checks." },
    ],
  },
  overview: {
    caption: "From pipeline trigger to data consumption",
    steps: [
      { title: "Pipeline triggers", detail: "A schedule, S3 event, API request or upstream dependency starts a run." },
      { title: "Orchestration layer", detail: "MWAA runs enterprise DAGs, Step Functions handles event-driven state machines, and Glue Workflows coordinates Glue ETL." },
      { title: "Ingest and transform", detail: "Read data from DMS, APIs, S3 or MSK. Run transformations in Glue, EMR Spark or Lambda according to workload size." },
      { title: "Validate data quality", detail: "Check schema, completeness, uniqueness and reconciliation before publishing." },
      { title: "Publish and serve", detail: "Publish Iceberg tables or Redshift datasets and register metadata as needed. Athena, dashboards and applications consume the results." },
    ],
  },
  mwaa: {
    caption: "Scheduled Airflow DAG on Amazon MWAA",
    steps: [
      { title: "Check source readiness", detail: "Confirm the expected inputs are available for the scheduled data interval." },
      { title: "Ingest and transform", detail: "Run ingestion first, then start the transformation task after ingestion succeeds." },
      { title: "Validate and publish", detail: "Release the dataset only after checks pass. Rerun the same data interval for a backfill." },
    ],
  },
  glue: {
    caption: "Glue jobs and crawlers coordinated by workflow triggers",
    steps: [
      { title: "Scheduled trigger", detail: "Start the workflow and run a crawler to discover raw data and update source table metadata." },
      { title: "Raw data processing job", detail: "Read the newly discovered input and prepare it for the curated stage." },
      { title: "Conditional trigger", detail: "Start the curated processing job when the raw processing job succeeds." },
      { title: "Curated data processing and catalog update", detail: "Write curated data and update its catalog metadata from the job or through a downstream crawler." },
    ],
  },
};

const orchestrationComparisons = {
  "airflow-deferral": [
    { caption: "Traditional polling", steps: [
      { title: "Worker submits the job", detail: "The operator captures the external job ID." },
      { title: "Worker polls for completion", detail: "The operator occupies a worker slot between checks." },
      { title: "Worker reports the outcome", detail: "Airflow records task success or failure." },
    ] },
    { caption: "Deferrable execution", steps: [
      { title: "Worker submits and defers", detail: "The task saves the job ID and releases the worker slot." },
      { title: "Triggerer waits asynchronously", detail: "The triggerer checks external job status without reserving a worker slot." },
      { title: "Airflow resumes the task", detail: "An available worker handles the completion event and reports success or failure." },
    ] },
  ],
  "step-functions-parallel-map": [
    { caption: "Parallel state runs predefined branches", steps: [
      { title: "Start the daily ETL workflow", detail: "The state defines the branches before execution." },
      { title: "Run independent branches concurrently", detail: "Orders ETL, Customer ETL and Payment ETL can each run different steps." },
      { title: "Join before publication", detail: "Continue after every branch completes successfully, or route an unhandled branch failure to error handling." },
    ] },
    { caption: "Map state repeats work for each item", steps: [
      { title: "Read the input items", detail: "The number of iterations follows the input. For example, the input contains files A, B and C." },
      { title: "Run the same steps for every file", detail: "Each iteration receives its own item. Set MaxConcurrency to protect the processing service." },
      { title: "Continue after the iterations finish", detail: "Use an Inline Map for smaller sets or a Distributed Map for larger datasets and separate child executions." },
    ] },
  ],
};

export function AwsOrchestrationDiagram({ name }: { name: string }) {
  if (Object.hasOwn(orchestrationComparisons, name)) {
    const flows = orchestrationComparisons[name as keyof typeof orchestrationComparisons];
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        {flows.map((flow) => <ArchitectureFlow key={flow.caption} {...flow} />)}
      </div>
    );
  }

  if (name === "step-functions") {
    return (
      <div className="space-y-2">
        <ArchitectureFlow caption="Step Functions routes an S3 event through validation" steps={[
          { title: "S3 object arrives", detail: "An EventBridge rule starts a state machine execution." },
          { title: "Lambda validates the file", detail: "Return a validation result that the state machine can inspect." },
          { title: "Choice state", detail: "Select the next branch using the validation result." },
        ]} />
        <div className="grid gap-3 sm:grid-cols-2">
          <ArchitectureFlow caption="Valid file" steps={[
            { title: "Run the Glue job", detail: "Wait for the job to finish." },
            { title: "Publish the dataset", detail: "Publish after the job succeeds and finish the execution." },
          ]} />
          <ArchitectureFlow caption="Invalid file" steps={[
            { title: "Quarantine the file", detail: "Move it out of the normal processing path." },
            { title: "Notify operators", detail: "Include the validation reason and end in a Fail state." },
          ]} />
        </div>
      </div>
    );
  }

  if (name === "hybrid") {
    const childWorkflows = [
      { title: "Step Functions", detail: "Validate events with Lambda and run AWS-native processing." },
      { title: "Glue Workflows", detail: "Coordinate dependent bronze and silver ETL jobs." },
      { title: "EMR Spark jobs", detail: "Run distributed transformations." },
      { title: "Redshift", detail: "Validate warehouse data and publish approved outputs." },
    ];

    return (
      <ArchitectureFigure caption="Hybrid enterprise orchestration">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">Amazon MWAA</p>
          <p className="text-xs leading-5">Own the enterprise DAG, pass the run ID and track downstream status.</p>
        </div>
        <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {childWorkflows.map(({ title, detail }) => (
            <li key={title} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
              <p className="text-sm font-bold text-white">{title}</p>
              <p className="text-xs leading-5">{detail}</p>
            </li>
          ))}
        </ul>
      </ArchitectureFigure>
    );
  }

  if (!Object.hasOwn(orchestrationFlows, name)) return null;
  const flow = orchestrationFlows[name as keyof typeof orchestrationFlows];
  if (name === "mwaa-components") {
    return (
      <div className="space-y-3">
        <ArchitectureFlow {...flow} />
        <ArchitectureFigure caption="Shared Airflow state and monitoring">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
              <p className="text-sm font-bold text-white">Metadata database</p>
              <p className="text-xs leading-5">Airflow records DAG runs and task states here so dependency checks and monitoring can use the same state.</p>
            </div>
            <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
              <p className="text-sm font-bold text-white">Airflow web interface</p>
              <p className="text-xs leading-5">Operators inspect runs, review task logs and trigger workflows.</p>
            </div>
          </div>
        </ArchitectureFigure>
      </div>
    );
  }
  return <ArchitectureFlow {...flow} />;
}

const messagingModels = [
  { caption: "Amazon SQS · Message queue", steps: [
    { title: "Producer sends a message", detail: "The message represents work, such as processing an uploaded file." },
    { title: "SQS buffers the message", detail: "The queue retains work until consumers can receive it." },
    { title: "A worker polls and processes", detail: "Workers share the workload. A successful consumer deletes the message." },
  ] },
  { caption: "Amazon SNS · Publish-subscribe", steps: [
    { title: "Publisher sends one message", detail: "For example, notify listeners that a dataset is ready." },
    { title: "SNS evaluates subscriptions", detail: "It applies each subscription’s filter policy where configured." },
    { title: "Matching subscribers receive copies", detail: "Reporting and audit can each receive the message in their own SQS queue." },
  ] },
  { caption: "Amazon EventBridge · Event routing", steps: [
    { title: "Sources emit events", detail: "AWS services and custom applications send events to an event bus." },
    { title: "Rules match event attributes", detail: "Rules can inspect fields such as source, event type and object key." },
    { title: "Targets receive matching events", detail: "A matching rule can send an event to targets such as SQS or Step Functions." },
  ] },
];

export function AwsMessagingModelsDiagram() {
  return (
    <div className="grid gap-3 xl:grid-cols-3">
      {messagingModels.map((model) => <ArchitectureFlow key={model.caption} {...model} />)}
    </div>
  );
}

export function AwsMessagingPipelineDiagram() {
  return (
    <div className="space-y-2">
      <ArchitectureFlow caption="From transaction upload to completion notification" steps={[
        { title: "Amazon S3", detail: "A new transaction file arrives in the landing bucket." },
        { title: "Amazon EventBridge", detail: "Match transaction uploads and route them to the processing queue." },
        { title: "Amazon SQS", detail: "Hold pending events during upload bursts." },
        { title: "Lambda, Glue or EMR", detail: "Validate the input, transform it and publish the dataset." },
        { title: "Amazon SNS", detail: "Publish a completion message after the dataset is ready." },
      ]} />
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
      <ArchitectureFigure caption="SNS fans out to independent subscribers">
        <ul className="grid gap-2 text-center text-xs sm:grid-cols-3">
          {['Reporting pipeline', 'Audit pipeline', 'Notification service'].map((subscriber) => (
            <li key={subscriber} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 font-bold text-white">{subscriber}</li>
          ))}
        </ul>
      </ArchitectureFigure>
    </div>
  );
}

const messagingFollowUpFlows = {
  visibility: {
    caption: "SQS visibility timeout and acknowledgement",
    steps: [
      { title: "Consumer receives a message", detail: "SQS starts the visibility timeout and temporarily hides the message from other consumers." },
      { title: "Consumer processes the message", detail: "Extend visibility if the operation needs longer and the consumer is still healthy." },
      { title: "Delete on success or retry after expiry", detail: "Delete only after committing the outcome. An undeleted message can become visible again for redelivery." },
    ],
  },
  "fan-out": {
    caption: "SNS gives each subscriber its own queue",
    steps: [
      { title: "Publish one Order Created message", detail: "The producer publishes to an SNS topic." },
      { title: "SNS evaluates each subscription", detail: "Configured filters determine whether each subscriber receives a copy." },
      { title: "Inventory, analytics and billing process independently", detail: "Each matching SQS subscription has its own backlog, consumers and recovery policy." },
    ],
  },
  replay: {
    caption: "EventBridge archive and replay",
    steps: [
      { title: "Applications publish to the event bus", detail: "Production rules route live events while an archive captures events that match its filter." },
      { title: "Choose an archive time range", detail: "Start a replay for the interval you need to recover or reprocess." },
      { title: "Replay to the original event bus", detail: "Select the rules that should receive replayed events. Consumers use stable event IDs to avoid repeating committed effects." },
    ],
  },
  redrive: {
    caption: "SQS retries, dead-letter queue and redrive",
    steps: [
      { title: "Consumer receives a source queue message", detail: "On success, delete it. On failure, leave it undeleted so it can be retried after visibility expires." },
      { title: "Repeated failures reach the receive limit", detail: "SQS moves the message to the configured dead-letter queue and a CloudWatch alarm can notify operators." },
      { title: "Investigate, fix and redrive", detail: "Move messages to the source or another compatible queue at a controlled rate after resolving the underlying issue." },
    ],
  },
  "resilient-pipeline": {
    caption: "Resilient processing from S3 upload to publication",
    steps: [
      { title: "S3 uploads enter EventBridge", detail: "Match object creation events for the landing bucket and prefix. Route undeliverable events to a target DLQ after delivery retries." },
      { title: "SQS buffers work for Lambda", detail: "Limit consumer concurrency, retry failed messages and move persistent failures to a processing DLQ." },
      { title: "Lambda validates and claims the event", detail: "Use a conditional DynamoDB write to record ownership. Start or reconcile a durable Step Functions execution before acknowledging SQS." },
      { title: "Step Functions runs Glue or EMR", detail: "Batch files for distributed ETL and validation. The workflow owns downstream retries and recovery after the SQS acknowledgement." },
      { title: "Publish to Iceberg or Redshift", detail: "Commit data idempotently, mark the event complete and publish an SNS completion notification. Monitor backlog, job failures and latency in CloudWatch." },
    ],
  },
};

export function AwsMessagingFollowUpDiagram({ name }: { name: string }) {
  if (name === "fifo-groups") {
    return (
      <ArchitectureFigure caption="FIFO ordering within each message group">
        {['A', 'B', 'C'].map((account) => (
          <div key={account} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <p className="mb-2 text-sm font-bold text-white">Account {account}</p>
            <ol className="grid grid-cols-4 gap-2 text-center text-xs">
              {[1, 2, 3, 4].map((number) => (
                <li key={number} className="rounded border border-blue-400/35 bg-neutral-900 p-2">{account}{number}</li>
              ))}
            </ol>
          </div>
        ))}
        <p className="text-xs leading-5">Read each row from left to right. Separate accounts can process concurrently.</p>
      </ArchitectureFigure>
    );
  }

  if (name === "backlog") {
    const backlog = [0, 80_000, 60_000, 40_000, 20_000, 0];
    return (
      <ArchitectureFigure caption="Queue backlog during and after a traffic spike">
        <dl className="space-y-2 text-xs">
          {backlog.map((messages, index) => (
            <div key={index} className="grid grid-cols-[4rem_1fr_5rem] items-center gap-2">
              <dt>{index * 10} min</dt>
              <dd className="contents">
                <span aria-hidden="true" className="h-3 rounded bg-neutral-800">
                  <span className="block h-full rounded bg-blue-400" style={{ width: `${messages / 800}%` }} />
                </span>
                <span className="text-right tabular-nums">{messages.toLocaleString("en-US")}</span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-xs leading-5">The backlog peaks at 80,000 messages after 10 minutes and drains over the next 40 minutes at 2,000 messages per minute.</p>
      </ArchitectureFigure>
    );
  }

  if (!Object.hasOwn(messagingFollowUpFlows, name)) return null;
  return <ArchitectureFlow {...messagingFollowUpFlows[name as keyof typeof messagingFollowUpFlows]} />;
}

const storageAccessPatterns = [
  ["Relational transactions", "RDS or Aurora"],
  ["High-throughput key lookups and writes", "DynamoDB"],
  ["Analytical joins and aggregations", "Redshift"],
  ["Full-text search and log analytics", "OpenSearch"],
  ["Graph traversal", "Neptune"],
  ["In-memory caching", "ElastiCache"],
  ["Data lake files and history", "Amazon S3"],
  ["Instance block volumes", "Amazon EBS"],
  ["Shared POSIX files", "Amazon EFS"],
];

export function AwsStorageSelectionDiagram() {
  return (
    <ArchitectureFigure caption="Start with the primary access pattern">
      <dl className="grid gap-2 sm:grid-cols-2">
        {storageAccessPatterns.map(([pattern, service]) => (
          <div key={pattern} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <dt className="text-xs leading-5">{pattern}</dt>
            <dd className="text-sm font-bold text-white"><span aria-hidden="true">→ </span>{service}</dd>
          </div>
        ))}
      </dl>
    </ArchitectureFigure>
  );
}

const storagePlatformOutputs = [
  ["Amazon Redshift", "Warehouse queries and BI reporting"],
  ["Amazon DynamoDB", "Low-latency lookups and serving"],
  ["Amazon OpenSearch Service", "Search and log analytics"],
  ["Amazon Neptune", "Graph traversal and relationship analysis"],
  ["Amazon ElastiCache", "Frequently accessed application data"],
  ["DynamoDB, RDS and S3", "Pipeline state, idempotency records and durable checkpoints"],
];

export function AwsStoragePlatformDiagram() {
  return (
    <div className="space-y-2">
      <ArchitectureFlow caption="Enterprise data platform from transactions to curated data" steps={[
        { title: "Amazon RDS or Aurora", detail: "Record orders and payments in the operational source of truth." },
        { title: "AWS DMS captures changes", detail: "Deliver to S3 for batch ingestion or to MSK for streaming consumers." },
        { title: "Amazon S3 or Amazon MSK", detail: "Retain raw and historical files in S3. Use MSK topics for streaming consumption." },
        { title: "AWS Glue, Amazon EMR or Apache Flink", detail: "Transform and validate batch or streaming inputs. Write curated Parquet files or Iceberg tables to S3 and publish to serving stores as needed." },
      ]} />
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
      <ArchitectureFigure caption="Serving stores and pipeline state">
        <dl className="grid gap-2 sm:grid-cols-2">
          {storagePlatformOutputs.map(([service, purpose]) => (
            <div key={service} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
              <dt className="text-sm font-bold text-white">{service}</dt>
              <dd className="text-xs leading-5">{purpose}</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    </div>
  );
}

const storageFollowUpFlows = {
  proxy: { caption: "RDS Proxy pools database connections", steps: [
    { title: "Lambda and application clients", detail: "Concurrent clients connect to a proxy endpoint." },
    { title: "Amazon RDS Proxy", detail: "Reuse pooled database connections when session state allows. Pinned sessions keep their own backend connection." },
    { title: "RDS or Aurora", detail: "The proxy manages connections to the database and helps clients recover during failover." },
  ] },
  streams: { caption: "Capture item changes with DynamoDB Streams", steps: [
    { title: "DynamoDB table changes", detail: "An insert, modification or removal creates a change record when Streams is enabled." },
    { title: "DynamoDB Streams retains records for 24 hours", detail: "The configured view controls whether the record includes keys, old values or new values." },
    { title: "Lambda processes the change batch", detail: "An event source mapping reads the stream. Make consumers safe to retry." },
  ] },
  "hot-keys": { caption: "Distribute writes across logical partition keys", steps: [
    { title: "Before · one busy tenant key", detail: "A popular tenant can concentrate writes and throttle the partition that serves its key." },
    { title: "After · tenant plus a stable bucket", detail: "Distribute items across keys such as tenant#0, tenant#1 and tenant#2. DynamoDB hashes each key independently." },
    { title: "Read across buckets when needed", detail: "For a tenant-wide result, query the relevant buckets and merge the results." },
  ] },
  "cache-aside": { caption: "Cache-aside lookup with ElastiCache", steps: [
    { title: "Application checks ElastiCache", detail: "On a cache hit, return the cached result." },
    { title: "On a miss, read RDS or DynamoDB", detail: "Fetch the authoritative value from the backing store." },
    { title: "Populate the cache and return the result", detail: "Use a TTL or explicit invalidation to manage stale data." },
  ] },
  datasync: { caption: "Bulk or incremental storage transfer with DataSync", steps: [
    { title: "Source NFS or SMB storage", detail: "A DataSync agent accesses the on-premises files." },
    { title: "AWS DataSync task", detail: "Copy data on demand or on a schedule and verify integrity according to task settings." },
    { title: "Amazon S3 or Amazon EFS", detail: "Land the transferred data in the selected storage service." },
  ] },
  transfer: { caption: "Partner file delivery with AWS Transfer Family", steps: [
    { title: "Partner uploads over SFTP", detail: "The partner uses an existing file-transfer client." },
    { title: "AWS Transfer Family endpoint", detail: "Authenticate the client and map it to the allowed destination." },
    { title: "Amazon S3 landing prefix", detail: "Store incoming files where a downstream pipeline can consume them." },
  ] },
  appflow: { caption: "Connector-based SaaS ingestion with AppFlow", steps: [
    { title: "Salesforce or another supported SaaS source", detail: "Select the records and fields to extract." },
    { title: "Amazon AppFlow", detail: "Run a configured flow on a schedule or through another supported trigger." },
    { title: "Amazon S3 or Redshift", detail: "Write the extracted data to a supported destination for analysis." },
  ] },
  serving: { caption: "Storage paths for a transaction streaming pipeline", steps: [
    { title: "Amazon MSK or Kinesis Data Streams", detail: "Ingest and retain incoming transactions for streaming consumers." },
    { title: "Spark, Flink or Glue transforms events", detail: "Recover processing progress from a durable, engine-specific checkpoint and track batches separately." },
    { title: "Publish to stores by access pattern", detail: "Store history in S3 with Iceberg, publish BI datasets to Redshift, and serve current profiles from DynamoDB with optional ElastiCache." },
  ] },
};

export function AwsStorageFollowUpDiagram({ name }: { name: string }) {
  if (name === "replication") {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <ArchitectureFlow caption="Traditional RDS Multi-AZ instance" steps={[
          { title: "Primary in AZ 1", detail: "Serves application reads and writes." },
          { title: "Synchronous replication to standby in AZ 2", detail: "The standby supports automatic failover and serves no application reads." },
        ]} />
        <ArchitectureFlow caption="Conventional RDS read replica" steps={[
          { title: "Primary database", detail: "Accepts writes and the reads that still need to go to the writer." },
          { title: "Asynchronous replication to a readable replica", detail: "Route eligible extraction or reporting queries to the replica. Account for replication lag." },
        ]} />
      </div>
    );
  }

  if (name === "interfaces") {
    return (
      <ArchitectureFigure caption="Storage interfaces for objects, blocks and files">
        <dl className="grid gap-2 sm:grid-cols-3">
          {[
            ["Amazon S3", "Object API", "Clients read and write objects by bucket and key."],
            ["Amazon EBS", "Block device", "EC2 applications use an attached volume as a disk."],
            ["Amazon EFS", "Shared NFS mount", "Clients access the same files and directories."],
          ].map(([service, model, detail]) => (
            <div key={service} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
              <dt className="text-sm font-bold text-white">{service}</dt>
              <dd className="mt-1 text-xs leading-5"><strong>{model}</strong><br />{detail}</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }

  if (!Object.hasOwn(storageFollowUpFlows, name)) return null;
  return <ArchitectureFlow {...storageFollowUpFlows[name as keyof typeof storageFollowUpFlows]} />;
}

export function AwsEnterpriseSecurityDiagram() {
  return (
    <ArchitectureFigure caption="Defense in depth across the data lifecycle">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Identity and network controls</p>
        <p className="text-xs leading-5">Federated human access, temporary service credentials, private subnets, security groups and VPC endpoints.</p>
      </div>
      <ol className="grid gap-2 sm:grid-cols-2">
        {[
          ["Ingest", "Authenticate producers and require TLS for DMS, MSK and Kinesis connections."],
          ["Store", "Encrypt S3 and Redshift data and restrict access with resource and KMS key policies."],
          ["Process", "Give Glue, EMR and Lambda narrowly scoped execution roles. Encrypt scratch data and checkpoints."],
          ["Consume", "Apply Lake Formation permissions, row and column filters, and masking where needed."],
        ].map(([title, detail]) => (
          <li key={title} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <p className="text-sm font-bold text-white">{title}</p>
            <p className="text-xs leading-5">{detail}</p>
          </li>
        ))}
      </ol>
      <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-center">
        <p className="text-sm font-bold text-white">Monitoring and recovery span all stages</p>
        <p className="text-xs leading-5">Centralize audit logs and findings. Protect critical data with versioning, snapshots and tested recovery procedures.</p>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsGovernedAccessDiagram() {
  return (
    <ArchitectureFlow caption="Governed query access to data in S3" steps={[
      { title: "Analyst queries through Athena", detail: "The analyst assumes an authorized role and uses a controlled workgroup." },
      { title: "Lake Formation checks the query access", detail: "The role’s permissions on the catalog table determine which rows and columns it can read through the integration." },
      { title: "Athena reads the registered S3 location", detail: "Restrict direct S3 permissions separately so analysts cannot bypass the query controls." },
    ]} />
  );
}

export function AwsSecurityAccountsDiagram() {
  return (
    <ArchitectureFigure caption="Separate workload, security and audit responsibilities">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">AWS Organizations with Control Tower where appropriate</p>
        <p className="text-xs leading-5">Apply organization-wide guardrails and service control policies to member accounts.</p>
      </div>
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
      <dl className="grid gap-2 sm:grid-cols-2">
        {[
          ["Security or audit account", "Aggregate security findings and coordinate threat detection and incident response."],
          ["Log archive account", "Keep centralized audit logs with access restricted to authorized roles."],
          ["Production workload accounts", "Run production ingestion, processing, storage and analytics workloads."],
          ["Non-production workload accounts", "Isolate development and testing from production workloads and data."],
        ].map(([account, detail]) => (
          <div key={account} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <dt className="text-sm font-bold text-white">{account}</dt>
            <dd className="text-xs leading-5">{detail}</dd>
          </div>
        ))}
      </dl>
    </ArchitectureFigure>
  );
}

const securityFollowUpFlows = {
  "lf-authorization": { caption: "IAM and Lake Formation authorization for a governed query", steps: [
    { title: "IAM authorizes the service call", detail: "The user or role needs permission to invoke Athena or another supported engine and call the required APIs." },
    { title: "Glue resolves metadata and Lake Formation evaluates access", detail: "The catalog provides the schema and location. Lake Formation checks applicable grants, LF-Tag expressions and data filters." },
    { title: "The engine reads the registered S3 location", detail: "The supported integration uses scoped credentials. Configure KMS permissions for encrypted data and restrict direct S3 access separately." },
  ] },
  "pii-controls": { caption: "Apply privacy controls before serving sensitive data", steps: [
    { title: "Discover and classify sensitive fields", detail: "Use Macie or Glue detection where supported, then have data owners validate the classification." },
    { title: "Enforce tenant and role permissions", detail: "A tenant filter limits returned rows. Column grants or data filters limit which sensitive fields each role can see." },
    { title: "Mask or tokenize fields that consumers still need", detail: "Publish a transformed dataset or mask results at query time. Restrict the token mapping store to explicitly authorized roles." },
  ] },
  lineage: { caption: "Trace an orders dataset from source to dashboard", steps: [
    { title: "PostgreSQL orders → AWS DMS → S3 bronze", detail: "Record the source table, ingestion job and raw output dataset." },
    { title: "Glue or Spark ETL → Iceberg silver", detail: "Capture the job run, input and output tables, and supported column transformations." },
    { title: "Redshift revenue facts → BI dashboard", detail: "Record downstream dependencies so owners can assess which reports a schema change may affect." },
  ] },
  discovery: { caption: "DataZone discovery and subscription workflow", steps: [
    { title: "Catalog and publish the asset", detail: "Register technical metadata in Glue, then publish the asset with business terms and ownership in DataZone." },
    { title: "Consumer discovers the asset and requests access", detail: "The authorized owner reviews the request and use case." },
    { title: "Fulfill the approved subscription", detail: "Grant access through a supported integration or follow the designated fulfillment process." },
  ] },
  "lf-sharing": { caption: "Share a governed dataset across AWS accounts", steps: [
    { title: "Producer grants Lake Formation permissions", detail: "The producer retains the S3 data and grants access to the catalog resource for the authorized consumer." },
    { title: "AWS RAM makes the share available", detail: "Accept the invitation if required and create a resource link in the consumer catalog for the supported query engine." },
    { title: "Consumer role queries the shared data", detail: "Grant the query role the relevant permissions on the shared resource and link. Check applicable S3 and KMS permissions." },
  ] },
  "tenant-keys": { caption: "Use independent KMS policies for tenant data", steps: [
    { title: "Route each tenant to its authorized bucket", detail: "Tenant A writes to Bucket A, Tenant B to Bucket B, and Tenant C to Bucket C." },
    { title: "Encrypt each bucket with its assigned KMS key", detail: "Scope key policies and workload roles to the corresponding tenant. Audit key use separately." },
  ] },
  "erasure-flow": { caption: "Coordinate and verify an approved deletion request", steps: [
    { title: "Verify the request and locate copies", detail: "Confirm identity and scope, trace the relevant records through lineage, and check retention obligations and legal holds." },
    { title: "Remove active records and propagate the request", detail: "Delete or anonymize eligible records in lakehouse tables, warehouses and operational stores. Invalidate caches and update indexes and exports." },
    { title: "Resolve historical copies and prevent resurrection", detail: "Maintain snapshots and object versions according to policy. Apply deletion records when replaying data or restoring a backup." },
    { title: "Verify completion and document exceptions", detail: "Record systems checked, validation results and the expiry date of any retained copies." },
  ] },
  "iceberg-history": { caption: "Why deleted Iceberg rows can remain in historical snapshots", steps: [
    { title: "Snapshots 1 and 2 · C101 is present", detail: "Both snapshots reference data that includes C101." },
    { title: "Snapshot 3 · C101 no longer appears in current queries", detail: "The delete changed the logical table state. Retained snapshots may still expose the earlier records." },
    { title: "Rewrite, expire and clean up eligible files", detail: "Respect retained snapshots, tags, branches and concurrent writers. Verify applicable S3 versions and other copies separately." },
  ] },
  governance: { caption: "Enterprise data governance from policy to consumption", steps: [
    { title: "Define ownership, classification and lifecycle policies", detail: "Data owners and stewards set access, privacy, residency and retention requirements." },
    { title: "Discover, catalog and classify data", detail: "DataZone supports business discovery, Glue Data Catalog tracks schemas and locations, and Macie helps identify sensitive data in S3." },
    { title: "Apply access controls to tenant datasets", detail: "Register S3 locations with Lake Formation and apply appropriate grants and filters. Enforce tenant boundaries, KMS access and retention in storage." },
    { title: "Process and serve authorized data", detail: "Use Glue and EMR for processing, Athena for governed lake queries and Redshift for warehouse access. Apply engine-specific controls where needed." },
    { title: "Audit access, configuration and data quality", detail: "Track access and changes through CloudTrail, database audit logs and AWS Config. Monitor data quality and compliance during operation." },
  ] },
  "tenant-isolation": { caption: "Enforce tenant identity at every stage", steps: [
    { title: "Authenticate and validate at ingestion", detail: "Bind the tenant to the authenticated principal or trusted source. Reject records whose tenant does not match the authorized scope." },
    { title: "Scope processing and storage", detail: "Use tenant-tagged rows in pooled storage, per-tenant schemas or locations in a bridge model, or dedicated accounts and resources in a silo model." },
    { title: "Enforce access when serving data", detail: "Apply tenant filters or tenant-scoped resource policies. Also restrict query output, caches and exports. Test access using identities from different tenants." },
  ] },
  "governed-erasure": { caption: "Verify erasure across Iceberg and downstream copies", steps: [
    { title: "Identify data and check retention constraints", detail: "Trace the record through catalog and lineage information. Check for active holds before scheduling deletion." },
    { title: "Delete from the current table and maintain files", detail: "Rewrite affected files when required, expire eligible snapshots, and remove unreferenced files through supported Iceberg maintenance." },
    { title: "Reconcile copies and record the result", detail: "Check object versions, exports, backups and downstream stores. Record verification and any retention exceptions." },
  ] },
  envelope: { caption: "Envelope encryption with AWS KMS", steps: [
    { title: "Request a data key from KMS", detail: "GenerateDataKey returns a plaintext data key and a copy encrypted under the KMS key." },
    { title: "Encrypt the payload with the plaintext data key", detail: "Use the data key locally and discard its plaintext form after use." },
    { title: "Store the ciphertext and encrypted data key", detail: "On read, an authorized caller uses KMS to unwrap the stored key and decrypts the payload locally." },
  ] },
  "private-network": { caption: "Private network paths for data processing", steps: [
    { title: "Glue, EMR and Lambda use approved VPC connectivity", detail: "Place workloads or their network interfaces in private subnets where supported." },
    { title: "Limit traffic with routes and security groups", detail: "Allow only the required paths to database endpoints and AWS services." },
    { title: "Choose the endpoint by destination", detail: "Use gateway endpoints for S3 or DynamoDB, interface endpoints for KMS or Secrets Manager, and private database endpoints for RDS or Redshift." },
  ] },
  "cross-account": { caption: "Cross-account access through an assumed role", steps: [
    { title: "Account A Glue execution role", detail: "Its permissions allow sts:AssumeRole for the named Account B role." },
    { title: "STS issues an Account B role session", detail: "The target role’s trust policy allows the Account A principal to assume it." },
    { title: "Temporary session accesses S3 and KMS", detail: "Scope the Account B role to the required bucket prefix and KMS operations. Applicable bucket and key policies still apply." },
  ] },
  rotation: { caption: "Secrets Manager credential rotation", steps: [
    { title: "Create a pending secret version", detail: "Generate a new credential and store it as AWSPENDING." },
    { title: "Update the target system", detail: "Apply the pending credential to the database or other supported system." },
    { title: "Test the pending credential", detail: "Verify it can authenticate with the intended access." },
    { title: "Promote the pending version", detail: "Move AWSCURRENT to the tested version and refresh application caches on the appropriate schedule." },
  ] },
  alarm: { caption: "Turn an audit event into a CloudWatch alarm", steps: [
    { title: "CloudTrail delivers events to CloudWatch Logs", detail: "Configure delivery from the trail to a log group." },
    { title: "A metric filter counts matching events", detail: "For example, count changes to a protected bucket policy." },
    { title: "CloudWatch alarm publishes to SNS", detail: "Notify the security team when the metric crosses the threshold." },
  ] },
  findings: { caption: "Centralize findings and route security responses", steps: [
    { title: "Detection and compliance services produce signals", detail: "GuardDuty detects threats, Macie discovers sensitive S3 data, and Config evaluates resource configurations." },
    { title: "Security Hub consolidates supported findings", detail: "Use enabled integrations and posture controls to prioritize findings across accounts." },
    { title: "EventBridge routes selected findings", detail: "Send them to alerting, incident management or an approved remediation workflow." },
  ] },
  "data-lifecycle": { caption: "Protect sensitive data from raw ingestion to consumption", steps: [
    { title: "S3 bronze layer", detail: "Limit raw PII access and encrypt incoming objects with KMS." },
    { title: "Glue and EMR process data", detail: "Mask or tokenize sensitive values as needed and protect temporary data and checkpoints." },
    { title: "Publish validated datasets", detail: "Apply Lake Formation filters for supported S3 query paths and Redshift controls for warehouse access." },
    { title: "Authorize Athena and BI consumption", detail: "Restrict query access and encrypt query results. Monitor access and findings throughout the lifecycle." },
  ] },
  "incident-response": { caption: "Investigate and respond to unusual S3 access", steps: [
    { title: "Triage the finding and establish a timeline", detail: "Identify the principal, bucket and time range, then review enabled CloudTrail data events and related logs." },
    { title: "Contain access and preserve evidence", detail: "Coordinate session revocation or resource isolation with the response team. Protect logs, versions and snapshots." },
    { title: "Remove the cause and recover", detail: "Repair policies or rotate credentials, restore affected data if necessary, and verify integrity." },
    { title: "Review the incident", detail: "Record the root cause and strengthen logging, preventive controls and recovery tests." },
  ] },
};

export function AwsSecurityFollowUpDiagram({ name }: { name: string }) {
  if (name === "isolation-models") {
    return (
      <ArchitectureFigure caption="Tenant boundaries in pooled, bridge and silo models">
        <dl className="grid gap-2 sm:grid-cols-3">
          {[
            ["Pooled", "Tenants share tables. Row-level controls enforce the tenant boundary."],
            ["Bridge", "Tenants share infrastructure but have separate tables, schemas or buckets."],
            ["Silo", "Each tenant has dedicated account or workload resources, roles and keys."],
          ].map(([model, detail]) => (
            <div key={model} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
              <dt className="text-sm font-bold text-white">{model}</dt>
              <dd className="text-xs leading-5">{detail}</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }

  if (!Object.hasOwn(securityFollowUpFlows, name)) return null;
  return <ArchitectureFlow {...securityFollowUpFlows[name as keyof typeof securityFollowUpFlows]} />;
}

const monitoringFlows = {
  "metadata-ingestion": { caption: "Metadata-driven ingestion from source to bronze", steps: [
    { title: "Store source and load configuration", detail: "Record keys, cursors, schedules and connection limits in RDS or DynamoDB. Resolve credentials through Secrets Manager." },
    { title: "MWAA selects the load strategy", detail: "Generate DAGs that route full loads to DMS or JDBC, incrementals to bounded watermarks, and CDC to log-based capture." },
    { title: "Land and validate raw input", detail: "Write records, manifests and source positions to S3 bronze. Reconcile totals before advancing the published boundary." },
  ] },
  medallion: { caption: "Bronze, silver and gold lakehouse layers", steps: [
    { title: "Bronze preserves replayable source data", detail: "Keep raw records, CDC sequences and ingestion metadata with restricted access." },
    { title: "Silver validates and merges into Iceberg", detail: "Enforce schema and business keys, deduplicate changes and apply them transactionally." },
    { title: "Gold publishes consumer-ready results", detail: "Apply joins, aggregations and reconciliation before serving facts, dimensions and KPIs." },
  ] },
  backfill: { caption: "Run a batch backfill without overwriting newer CDC", steps: [
    { title: "Pin the date range and transformation version", detail: "Read replayable bronze inputs using an isolated resource pool." },
    { title: "Write and reconcile staged output", detail: "Compare record counts and business totals for the affected interval." },
    { title: "Publish through a coordinated transaction", detail: "Use a sequence-aware merge or a validated partition replacement that preserves concurrent changes." },
  ] },
  "enterprise-orchestration": { caption: "Orchestrate 500 pipelines and publish to their consumers", steps: [
    { title: "Configure priorities and dependencies centrally", detail: "Use shared templates for 200 Finance, 150 Customer and 150 Operations pipelines in this example." },
    { title: "MWAA schedules work within pool limits", detail: "Use deferrable operators to monitor Glue, EMR and Step Functions. Reserve separate capacity for backfills." },
    { title: "Publish only after validation", detail: "Notify downstream Redshift, Athena, Trino, API or ML consumers after the target data is ready." },
  ] },
  "tenant-design": { caption: "Match tenant isolation to the approved boundary", steps: [
    { title: "Pooled · shared tables", detail: "Bind trusted tenant identity to each record and enforce row-level access in the query path." },
    { title: "Bridge · separate tenant resources", detail: "Use tenant-specific buckets or schemas, scoped roles and key policies while sharing selected infrastructure." },
    { title: "Silo · dedicated account or data plane", detail: "Separate storage, compute and keys for regulated workloads and enforce approved Regions across copies and logs." },
  ] },
  "batch-scaling": { caption: "Scale batch workloads by removing bottlenecks", steps: [
    { title: "10 TB/day · standardize execution", detail: "Start with reusable metadata-driven pipelines and incremental loads." },
    { title: "30–60 TB/day · isolate contention", detail: "Separate critical compute pools and backfills. Tune partitioning, file sizes and ingestion parallelism." },
    { title: "100 TB/day · scale independently by domain", detail: "Distribute data planes where needed and measure cost per TB, source pressure and freshness before adding capacity." },
  ] },
  "cdc-transport": { caption: "Separate CDC capture from the streaming backbone", steps: [
    { title: "Applications publish events and databases emit changes", detail: "Use native producers for application events and DMS or Debezium to capture supported database transaction logs." },
    { title: "MSK retains records in partitioned topics", detail: "Size broker throughput, replicas and retention for producer traffic and consumer reads. Use Kinesis as an alternative where appropriate." },
    { title: "Consumers scale independently", detail: "Run Flink, raw S3 archival and serving applications as separate consumer groups." },
  ] },
  "stream-state": { caption: "Partition streams and protect processing state", steps: [
    { title: "Read Kafka partitions and validate events", detail: "Decode each record with a compatible schema and route failures for review." },
    { title: "Key by customer or another business identifier", detail: "Distribute records to subtasks with independent keyed state, windows and deduplication." },
    { title: "Checkpoint progress and emit validated results", detail: "Persist source offsets and state together. Send processed events to downstream topics or sinks." },
  ] },
  windows: { caption: "Event-time windows group records by timestamps", steps: [
    { title: "Tumbling windows do not overlap", detail: "A record at 12:03 belongs to the 12:00–12:05 window when buckets are five minutes long." },
    { title: "Sliding windows overlap", detail: "With five-minute windows starting every minute, the same record can contribute to multiple windows." },
    { title: "Session windows follow activity", detail: "Group related events until an inactivity gap closes the session. Use watermarks to track event-time progress." },
  ] },
  "late-events": { caption: "Route late events using the accepted lateness policy", steps: [
    { title: "Compare event time with the watermark and window policy", detail: "Determine whether the window can still accept a correction." },
    { title: "Within tolerance · update state and results", detail: "Emit an updated result when the sink supports it." },
    { title: "Beyond tolerance · retain for reconciliation", detail: "Route the record to a side output or archive and correct affected business results through a targeted replay." },
  ] },
  "multi-sink": { caption: "Decouple real-time serving from archive and replay", steps: [
    { title: "Raw Kafka topics feed Flink and the S3 archive", detail: "Archive raw data independently of enrichment so historical inputs remain available." },
    { title: "Publish validated events to processed topics", detail: "Consumers keep independent positions and can recover at their own pace." },
    { title: "Write to each sink according to its access pattern", detail: "Use DynamoDB for current state, Redshift for analytics, OpenSearch for indexed queries and Iceberg for lakehouse history." },
  ] },
  "historical-replay": { caption: "Replay and reconcile before updating production", steps: [
    { title: "Choose a bounded Kafka or S3 interval", detail: "Use a separate consumer identity, checkpoint and explicit start and end boundaries." },
    { title: "Write to an isolated staging target", detail: "Compare counts, keys, totals and sequence positions at equivalent boundaries." },
    { title: "Promote changes with sequence-aware writes", detail: "Prevent older replayed records from replacing newer values or resurrecting deletions." },
  ] },
  "streaming-recovery": { caption: "Recover a streaming platform in another Region", steps: [
    { title: "Replicate streams and archives asynchronously", detail: "Maintain standby compute and recoverable serving data in the approved Region." },
    { title: "Fence the old writers and establish a recovery position", detail: "Restore compatible state and validate translated offsets. Replay from the last verified boundary when necessary." },
    { title: "Reconcile and reopen serving", detail: "Test the actual recovery point and time, and ensure reprocessed events preserve committed business results." },
  ] },
  "batch-design": { caption: "Enterprise batch lakehouse from source to serving", steps: [
    { title: "Databases, APIs and files enter through source-specific connectors", detail: "Use DMS for full loads and CDC, Glue or Lambda for extraction, and DataSync or Transfer Family for file delivery." },
    { title: "S3 bronze retains replayable inputs", detail: "Keep source files and CDC events with ingestion metadata for backfills and reconciliation." },
    { title: "Glue or EMR Spark builds Iceberg silver tables", detail: "Validate schemas, deduplicate records and apply sequence-aware CDC changes." },
    { title: "Quality gates protect publication", detail: "Reconcile results before publishing gold facts, dimensions and aggregates to S3 or Redshift." },
    { title: "Serve through workload-specific systems", detail: "Use Athena or Trino for ad hoc queries, Redshift for BI, and separate projections for APIs and ML." },
  ] },
  "batch-orchestration": { caption: "Metadata-driven orchestration for batch and CDC", steps: [
    { title: "RDS or DynamoDB stores pipeline configuration", detail: "Record the source, target, load type, keys, cursor, schedule and freshness objective." },
    { title: "MWAA generates DAGs from reusable templates", detail: "Apply dependencies, pools and retries. Select full load, incremental load or CDC by dataset." },
    { title: "Shared jobs transform, validate and publish", detail: "Keep run state and audit results centrally. Use Step Functions for independent event-triggered jobs where appropriate." },
  ] },
  "streaming-design": { caption: "Real-time event and CDC platform", steps: [
    { title: "Applications and operational databases produce events", detail: "Application producers send business events. DMS or Debezium captures database changes from transaction logs." },
    { title: "MSK or Kinesis buffers events in partitions or shards", detail: "Choose keys for ordering and load distribution. Archive raw events independently to S3 through a supported delivery path." },
    { title: "Managed Service for Apache Flink processes streams", detail: "Validate schemas, deduplicate, enrich and aggregate with keyed state, event-time watermarks and durable checkpoints." },
    { title: "Processed streams feed independent sinks", detail: "Serve current state with DynamoDB, analytics through Redshift, search through OpenSearch and history through S3 and Iceberg. Quarantine invalid events." },
  ] },
  "streaming-correctness": { caption: "Preserve business results across streaming retries", steps: [
    { title: "Retain events and source positions", detail: "Capture stable event IDs, source change sequences and delete tombstones for replay." },
    { title: "Checkpoint offsets and processing state together", detail: "Restore the Flink state and resume from the consistent source position after a failure." },
    { title: "Commit with transactional or idempotent sinks", detail: "Use conditional writes or compatible transactional commits. Compare source sequences so a replay cannot overwrite newer data or resurrect a deletion." },
  ] },
  "billing-drivers": { caption: "Trace workload activity to its billing dimensions", steps: [
    { title: "Workload consumes resources", detail: "Runs allocate compute, retain data, scan objects, make requests and transfer bytes." },
    { title: "AWS meters usage by service and deployment mode", detail: "Glue meters DPU time, Athena can meter scanned bytes, and S3 meters storage, requests and applicable retrieval or transfer." },
    { title: "Attribute spend and optimize the dominant meter", detail: "Use billing data and workload telemetry together to choose between shorter runs, fewer scans, less retained data or reduced transfer." },
  ] },
  "compute-capacity": { caption: "Match compute capacity to workload demand", steps: [
    { title: "Fixed capacity stays allocated between peaks", detail: "Size it to meet peak demand and measure paid capacity during quieter periods." },
    { title: "Auto Scaling follows queued work and utilization", detail: "Set minimum and maximum capacity. Account for startup time and keep enough baseline capacity for the latency objective." },
    { title: "Compare equivalent runs", detail: "Measure runtime, instance-hours or compute units, and check throughput, failures and freshness before choosing the lower-cost configuration." },
  ] },
  "storage-lifecycle": { caption: "Choose storage classes using access and recovery needs", steps: [
    { title: "Frequently read data · S3 Standard", detail: "Keep active objects available for regular ingestion and analytics." },
    { title: "Infrequently read data · S3 Standard-IA", detail: "Consider retrieval and minimum-duration charges before transitioning eligible objects." },
    { title: "Archives · Glacier Flexible Retrieval or Deep Archive", detail: "Choose an archive class that meets restore deadlines. Apply Iceberg-aware maintenance separately to table-managed files." },
  ] },
  finops: { caption: "Turn AWS billing signals into verified improvements", steps: [
    { title: "Collect and attribute spend", detail: "Use Cost Explorer and billing exports with activated tags to group usage by pipeline, tenant, environment and owner." },
    { title: "Investigate budget and anomaly signals", detail: "Use AWS Budgets for thresholds and Cost Anomaly Detection for unexpected patterns. Confirm the usage driver before acting." },
    { title: "Make and verify the change", detail: "Right-size capacity, reduce scans or adjust retention. Compare unit cost, freshness, latency and successful delivery with the baseline." },
  ] },
  "cost-cycle": { caption: "Measure, optimize and verify platform cost", steps: [
    { title: "Measure and attribute spend", detail: "Use Cost Explorer, activated cost allocation tags and usage reports to find the highest-cost workloads and environments." },
    { title: "Identify and remove unnecessary work", detail: "Look for repeated full loads, idle compute, excessive retention and avoidable network transfers." },
    { title: "Optimize processing and capacity", detail: "Apply incremental ETL, compression and partition pruning. Right-size compute and scale it with demand." },
    { title: "Validate against the baseline", detail: "Compare cost per successful delivery, throughput, freshness, reliability and recovery with the original workload." },
    { title: "Set guardrails and repeat", detail: "Use AWS Budgets and Cost Anomaly Detection to flag unexpected spend. Review unit costs as workload volumes change." },
  ] },
  backoff: { caption: "Capped exponential backoff before jitter", steps: [
    { title: "Retries 1 and 2 · 2s and 4s", detail: "Start with a two-second base delay. The retry index starts at zero." },
    { title: "Retries 3–5 · 8s, 16s and 32s", detail: "Double the delay before applying the configured cap. With full jitter, wait for a random duration up to that retry's capped delay." },
    { title: "Stop at the retry budget", detail: "Send persistent failures for investigation or controlled replay once the attempt or time limit is reached." },
  ] },
  "partial-output": { caption: "A failed write leaves the last committed Iceberg snapshot active", steps: [
    { title: "Consumers read snapshot 1", detail: "The table points to a complete, committed set of files." },
    { title: "The writer stops after 60 of 100 files", detail: "A direct S3 reader could see partial output. The Iceberg writer has created files but has yet to commit a new snapshot." },
    { title: "Snapshot 1 remains visible", detail: "Retry the original input batch. Clean up abandoned files later with Iceberg-aware maintenance that respects active writers." },
  ] },
  "recovery-objectives": { caption: "Recovery timeline for a 15-minute RPO and 30-minute RTO", steps: [
    { title: "09:45 · minimum acceptable recovery point", detail: "Recover data through at least this point to limit loss to 15 minutes." },
    { title: "10:00 · outage begins", detail: "Measure the recovery window from service disruption." },
    { title: "10:30 · service restoration deadline", detail: "Restore usable service and validate it within the 30-minute RTO." },
  ] },
  "regional-recovery": { caption: "Recover the platform in a second AWS Region", steps: [
    { title: "Primary Region captures and publishes data", detail: "Track ingestion positions, table commits and warehouse recovery points." },
    { title: "Recovery Region receives replicas and backups", detail: "Keep recoverable data, metadata and pipeline state at a consistent boundary. Prepare standby compute and ingestion according to the recovery strategy." },
    { title: "Restore and fail over using the runbook", detail: "Deploy or activate infrastructure, fence the primary writer, restore the recorded boundary and reconcile data before enabling downstream use." },
  ] },
  "iac-environments": { caption: "Promote versioned infrastructure across isolated accounts", steps: [
    { title: "Git holds shared modules and environment configuration", detail: "Reuse the same Terraform modules, CloudFormation templates or CDK constructs." },
    { title: "CI validates and previews each change", detail: "Review the Terraform plan, CloudFormation change set or CDK diff for the target environment." },
    { title: "Deploy to development, staging and production", detail: "Use separate deployment roles and state boundaries. Test in development and staging before approving production." },
  ] },
  "delivery-pipeline": { caption: "Validate and promote a versioned deployment artifact", steps: [
    { title: "Review code, schema contracts and infrastructure", detail: "Run linting, unit tests, security scans and compatibility checks on the pull request." },
    { title: "Build and test the artifact in staging", detail: "Run integration, regression, recovery and performance tests against the versioned wheel, JAR or container." },
    { title: "Approve and promote the same artifact", detail: "Use a controlled rollout. Monitor freshness, lag, errors and reconciliation, and stop or roll back when validation fails." },
  ] },
  "streaming-cutover": { caption: "Blue-green streaming upgrade with a controlled cutover", steps: [
    { title: "Keep blue serving production", detail: "Kafka or Kinesis retains incoming events while blue continues publishing." },
    { title: "Run green with separate state and output", detail: "Use an independent checkpoint and consumer identity. Compare outputs and lag at a common source boundary." },
    { title: "Transfer production write ownership", detail: "Fence blue before promoting green at the verified boundary. Monitor offsets, latency and business results after cutover." },
  ] },
  "fault-tolerant-pipeline": { caption: "Durable ingestion, validated publication and recovery", steps: [
    { title: "Capture and buffer source changes", detail: "Ingest database changes, API data or application events through DMS, MSK, Kinesis or SQS as appropriate. Set retention and backpressure for each source." },
    { title: "Retain raw inputs and durable progress", detail: "Keep replayable inputs in S3. Store execution state in DynamoDB or RDS and use engine-specific durable checkpoints." },
    { title: "Process and validate", detail: "Glue, EMR or Flink transforms and deduplicates data. MWAA or Step Functions controls dependencies and retries." },
    { title: "Publish validated output or isolate failures", detail: "Commit valid output to Iceberg or Redshift. Quarantine invalid data or route repeatedly failed messages to a DLQ for controlled replay." },
    { title: "Monitor and operate the pipeline", detail: "Use CloudWatch and SNS for monitoring and alerts. Deploy infrastructure and pipeline changes through tested CI/CD." },
  ] },
  "commit-and-recover": { caption: "Commit output before advancing published progress", steps: [
    { title: "Register the run and identify its input", detail: "Record the run ID, stable batch ID and input offsets or watermark so a retry can identify the same data." },
    { title: "Transform, deduplicate and validate", detail: "Keep unvalidated output isolated from consumers." },
    { title: "Commit the target atomically", detail: "Use an Iceberg snapshot commit or a database transaction and associate the result with the batch ID." },
    { title: "Record progress and publish status", detail: "After confirming the commit, record the published watermark, audit metrics and downstream notification." },
    { title: "On failure, reconcile before replaying", detail: "If the target committed but progress did not advance, verify the commit and repair the audit state. Otherwise, replay the same input with an idempotent write." },
  ] },
  cloudwatch: { caption: "CloudWatch telemetry, alerts and investigation", steps: [
    { title: "AWS services and ETL applications emit telemetry", detail: "Send numerical samples to CloudWatch Metrics and structured run events to CloudWatch Logs." },
    { title: "CloudWatch evaluates and displays metrics", detail: "Dashboards summarize trends. Alarms evaluate thresholds, and metric filters can turn matching log events into metric samples." },
    { title: "Notify and investigate", detail: "Route alarm notifications to SNS or use state-change events for downstream automation. Query logs with Logs Insights for the affected pipeline and run." },
  ] },
  "dms-latency": { caption: "Localize DMS replication lag", steps: [
    { title: "Source database commits a change", detail: "CDCLatencySource shows how far the capture stage is behind the source." },
    { title: "DMS applies the change to the target", detail: "CDCLatencyTarget includes the upstream delay and the time spent waiting for target application." },
    { title: "Compare both signals and pending changes", detail: "Low source latency and rising target latency suggest a target-side backlog. Check apply throughput and target database pressure." },
  ] },
  centralized: { caption: "Central observability for hundreds of pipelines", steps: [
    { title: "Pipeline engines emit a shared event format", detail: "Glue, EMR, DMS, MSK, Lambda and Redshift contribute metrics, run events or quality results using common identifiers." },
    { title: "Route telemetry to the right store", detail: "Use CloudWatch for metrics and logs, DynamoDB for current execution state, and S3 or Iceberg for historical audit records." },
    { title: "Correlate and act on operational signals", detail: "Evaluate SLAs and route incidents by owner. Use run IDs and lineage for investigation, and Lambda or Step Functions for approved recovery." },
  ] },
  "root-cause": { caption: "Trace an alert to its root cause and validate recovery", steps: [
    { title: "Start with the alert and execution record", detail: "Look up the pipeline, run ID, affected interval and available external job IDs." },
    { title: "Follow upstream dependencies", detail: "Use the DAG and dataset lineage to locate the first failure. Compare service metrics, query logs and Spark stage evidence." },
    { title: "Recover and verify the published data", detail: "Retry or reprocess within approved limits. Check the watermark, quality rules and reconciliation before closing the incident." },
  ] },
  architecture: { caption: "Collect and act on pipeline telemetry", steps: [
    { title: "Ingestion, processing and serving emit signals", detail: "Capture telemetry from DMS, MSK, Kinesis, S3, Glue, EMR, Lambda, Flink and analytical stores." },
    { title: "Track infrastructure, runs and data quality", detail: "Measure resource utilization, job status and lag, and business indicators such as completeness and freshness." },
    { title: "Correlate logs, metrics and audit records", detail: "Use CloudWatch metrics and Logs Insights with a run audit store. Keep the run ID in logs and audit records to link evidence." },
    { title: "Visualize, alert and respond", detail: "Dashboards show trends, alarms and SNS notify owners, and EventBridge routes failure events to approved recovery workflows." },
  ] },
  alerting: { caption: "Escalate a failure and track recovery", steps: [
    { title: "Detect an anomaly or a pipeline failure", detail: "CloudWatch alarms evaluate metric thresholds. EventBridge rules match failure events." },
    { title: "Notify the responsible team", detail: "Route the signal through SNS or incident management. Include the pipeline, impact, severity and run context when available." },
    { title: "Recover with an approved workflow", detail: "Use Lambda or Step Functions for safe, idempotent actions. Escalate cases that require investigation or approval." },
    { title: "Record the outcome", detail: "Link the recovery and its validation to the incident and audit record." },
  ] },
};

const batchSizingInputs = [
  { label: "Daily ingestion (TB/day)", initial: 10, min: 1, max: 200, step: 1 },
  { label: "Peak traffic multiplier", initial: 3, min: 1, max: 10, step: 0.5 },
  { label: "Processing time (minutes)", initial: 15, min: 1, max: 60, step: 1 },
  { label: "Worker throughput (MB/s)", initial: 50, min: 5, max: 500, step: 5 },
];

const streamingBacklogInputs = [
  { label: "Incoming events per second", initial: 1_000_000, min: 100_000, max: 3_000_000, step: 50_000 },
  { label: "Current processing events per second", initial: 800_000, min: 0, max: 3_000_000, step: 50_000 },
  { label: "Degraded processing duration (minutes)", initial: 10, min: 1, max: 120, step: 1 },
  { label: "Scaled processing events per second", initial: 1_300_000, min: 0, max: 4_000_000, step: 50_000 },
];

function PipelineCapacityCalculator({ batch }: { batch: boolean }) {
  const inputs = batch ? batchSizingInputs : streamingBacklogInputs;
  const [values, setValues] = useState(() => inputs.map(({ initial }) => initial));
  const [first, second, third, fourth] = values;
  const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
  const peakBatchGb = first * 1000 * second / 48;
  const throughput = peakBatchGb * 1000 / (third * 60);
  const workers = Math.ceil(throughput / fourth);
  const growth = Math.max(0, first - second);
  const accumulated = growth * third * 60;
  const spareCapacity = fourth - first;
  const recovery = accumulated === 0 ? "0 min" : spareCapacity > 0 ? `${number.format(accumulated / spareCapacity / 60)} min` : "Capacity must exceed arrivals";
  const results = batch ? [
    ["Peak 30-minute batch", `${number.format(peakBatchGb)} GB`],
    ["Required throughput", `${number.format(throughput)} MB/s`],
    ["Minimum workers", number.format(workers)],
    ["Workers with 25% headroom", number.format(Math.ceil(workers * 1.25))],
  ] : [
    ["Backlog growth per second", number.format(growth)],
    ["Accumulated events", number.format(accumulated)],
    ["Backlog size at 1 KB/event", `${number.format(accumulated / 1_000_000)} GB`],
    ["Recovery time", recovery],
  ];

  return (
    <ArchitectureFigure caption={batch ? "Batch platform sizing calculator" : "Streaming backlog and recovery calculator"}>
      <div className="grid gap-3 sm:grid-cols-2">
        {inputs.map(({ label, min, max, step }, index) => (
          <label key={label} className="space-y-2 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs">
            <span className="flex justify-between gap-2"><span>{label}</span><span className="font-bold tabular-nums text-white">{number.format(values[index])}</span></span>
            <input type="range" min={min} max={max} step={step} value={values[index]} onChange={(event) => {
              const value = event.currentTarget.valueAsNumber;
              setValues((previous) => previous.map((current, position) => position === index ? value : current));
            }} className="w-full accent-blue-400" />
          </label>
        ))}
      </div>
      <dl className="grid gap-2 sm:grid-cols-2" aria-live="polite">
        {results.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs">
            <dt>{label}</dt>
            <dd className="mt-1 text-sm font-bold tabular-nums text-white">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">{batch ? "Assumes a uniform peak interval and roughly linear worker scaling." : "Assumes constant arrivals and processing capacity, sufficient source retention, and decimal storage units."}</p>
      <button type="button" className="rounded-md border border-neutral-600 px-3 py-2 text-xs font-semibold hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400" onClick={() => setValues(inputs.map(({ initial }) => initial))}>Reset assumptions</button>
    </ArchitectureFigure>
  );
}

export function AwsPipelineMonitoringDiagram({ name }: { name: string }) {
  if (name === "batch-sizing" || name === "streaming-backlog") {
    return <PipelineCapacityCalculator key={name} batch={name === "batch-sizing"} />;
  }

  if (name === "batch-budget" || name === "streaming-budget") {
    const batch = name === "batch-budget";
    const stages: [string, number][] = batch
      ? [["Ingestion and buffering", 5], ["Scheduling and startup", 3], ["Transformation", 15], ["Quality checks", 3], ["Publication", 2], ["Safety margin", 2]]
      : [["Event generation and CDC capture", 1], ["Broker ingestion and buffering", 1], ["Stream processing", 3], ["Validation and enrichment", 1], ["Target publication", 2], ["Safety margin", 2]];
    const unit = batch ? "min" : "s";
    const total = batch ? 30 : 10;
    return (
      <ArchitectureFigure caption={batch ? "30-minute batch freshness budget" : "10-second streaming latency budget"}>
        <dl className="space-y-2 text-xs">
          {stages.map(([stage, duration]) => (
            <div key={stage} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
              <dt>{stage}</dt>
              <dd className="text-right tabular-nums">{duration} {unit}</dd>
              <div aria-hidden="true" className="col-span-2 h-2 rounded bg-neutral-800">
                <div className="h-full rounded bg-blue-400" style={{ width: `${100 * duration / total}%` }} />
              </div>
            </div>
          ))}
        </dl>
        <p className="text-xs leading-5">Each bar shows the stage's share of the total {total} {unit} budget.</p>
      </ArchitectureFigure>
    );
  }

  if (name === "nat-paths") {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <ArchitectureFlow caption="S3 traffic through a NAT gateway" steps={[
          { title: "Glue or EMR in a private subnet", detail: "S3-bound traffic follows the subnet's NAT route when an eligible endpoint route is absent." },
          { title: "NAT gateway forwards requests to S3", detail: "Account for the gateway's hourly and per-GB processing charges and any other applicable transfer charges." },
        ]} />
        <ArchitectureFlow caption="S3 traffic through a gateway endpoint" steps={[
          { title: "Glue or EMR in a private subnet", detail: "Associate the endpoint with the workload's route table." },
          { title: "The route table directs S3 traffic to the endpoint", detail: "The S3 gateway endpoint has no additional hourly or data processing charge. Applicable S3 charges still apply." },
        ]} />
      </div>
    );
  }

  if (name === "monthly-cost") {
    const costs = [
      { service: "EMR", before: 6000, after: 3600 },
      { service: "Glue", before: 4000, after: 2800 },
      { service: "S3", before: 3000, after: 2400 },
      { service: "Redshift", before: 4000, after: 3200 },
      { service: "Athena", before: 2000, after: 800 },
      { service: "Other", before: 1000, after: 900 },
    ];
    const totals = costs.reduce((sum, { before, after }) => ({ before: sum.before + before, after: sum.after + after }), { before: 0, after: 0 });
    const savings = totals.before - totals.after;
    const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
    return (
      <ArchitectureFigure caption="Illustrative monthly AWS spend before and after optimization">
        <dl className="space-y-2 text-xs">
          {costs.map(({ service, before, after }) => (
            <div key={service} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-2">
              <dt className="font-bold text-white">{service}</dt>
              <dd className="grid grid-cols-2 gap-2 tabular-nums">
                <span>Before {currency.format(before)}</span>
                <span>After {currency.format(after)}</span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-sm font-bold text-white">Total falls from {currency.format(totals.before)} to {currency.format(totals.after)} per month.</p>
        <p className="text-xs leading-5">{currency.format(savings)} in monthly savings ({(100 * savings / totals.before).toFixed(1)}%), or {currency.format(savings * 12)} annually at constant usage.</p>
      </ArchitectureFigure>
    );
  }

  if (name === "incremental-cost") {
    const loads = [
      { label: "Before · full reload", volume: "10 TB/day", share: 100, detail: "Fixed compute scans historical inputs on every run." },
      { label: "After · incremental CDC", volume: "500 GB/day", share: 5, detail: "Scale compute with demand and apply changes to affected Iceberg data with MERGE." },
    ];

    return (
      <ArchitectureFigure caption="Daily source input before and after incremental processing">
        <dl className="space-y-3">
          {loads.map(({ label, volume, share, detail }) => (
            <div key={label} className="space-y-1 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
              <dt className="text-sm font-bold text-white">{label}</dt>
              <dd className="space-y-1 text-xs leading-5">
                <span className="block font-bold tabular-nums">{volume}</span>
                <span aria-hidden="true" className="block h-2.5 rounded bg-neutral-800">
                  <span className="block h-full rounded bg-blue-400" style={{ width: `${share}%` }} />
                </span>
                <span className="block">{detail}</span>
              </dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }

  if (name === "reliability") {
    return (
      <ArchitectureFigure caption="On-time delivery · measured result, target and commitment">
        <dl className="grid gap-2 sm:grid-cols-3">
          {[
            ["99.95%", "SLI · observed delivery rate"],
            ["99.9%", "SLO · internal target"],
            ["99.5%", "SLA · agreed commitment"],
          ].map(([value, label]) => (
            <div key={label} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
              <dt className="text-xs leading-5">{label}</dt>
              <dd className="text-lg font-bold tabular-nums text-white">{value}</dd>
            </div>
          ))}
        </dl>
      </ArchitectureFigure>
    );
  }

  if (name === "volume") {
    const volumes = [["Mon", 1010], ["Tue", 980], ["Wed", 1040], ["Thu", 990], ["Fri", 1060], ["Sat", 620], ["Sun", 960]] as const;
    return (
      <ArchitectureFigure caption="Illustrative daily transaction volume">
        <dl className="space-y-2 text-xs">
          {volumes.map(([day, thousands]) => {
            const outlier = thousands < 900 || thousands > 1100;
            return (
              <div key={day} className="grid grid-cols-[2rem_1fr_6rem] items-center gap-2">
                <dt>{day}</dt>
                <dd className="contents">
                  <span aria-hidden="true" className="h-3 rounded bg-neutral-800">
                    <span className={`block h-full rounded ${outlier ? "bg-amber-400" : "bg-blue-400"}`} style={{ width: `${thousands / 12}%` }} />
                  </span>
                  <span className="text-right tabular-nums">{thousands.toLocaleString("en-US")}K{outlier && " · low"}</span>
                </dd>
              </div>
            );
          })}
        </dl>
        <p className="text-xs leading-5">Bars start at zero and use the same scale. Saturday falls below the expected range of 900K–1.1M records.</p>
      </ArchitectureFigure>
    );
  }

  if (name === "quality-gate") {
    return (
      <ArchitectureFigure caption="Validate data before publication">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">Evaluate quality rules on the incoming dataset</p>
          <p className="text-xs leading-5">Check the schema, required fields, duplicates, business rules and source totals.</p>
        </div>
        <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
            <dt className="text-sm font-bold text-white">Pass · publish curated data</dt>
            <dd className="text-xs leading-5">Write to S3, Iceberg or Redshift and record the validation result in the run audit.</dd>
          </div>
          <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3">
            <dt className="text-sm font-bold text-white">Fail · quarantine or block</dt>
            <dd className="text-xs leading-5">Record rejection reasons. Publish only the validated remainder if the tolerance allows it. Block and alert on critical failures.</dd>
          </div>
        </dl>
      </ArchitectureFigure>
    );
  }

  if (!Object.hasOwn(monitoringFlows, name)) return null;
  return <ArchitectureFlow {...monitoringFlows[name as keyof typeof monitoringFlows]} />;
}

export function AwsAssumeRoleDiagram() {
  return (
    <ArchitectureFlow caption="STS role assumption and temporary access" steps={[
      { title: "Principal calls STS AssumeRole", detail: "STS checks authorization and the target role’s trust policy" },
      { title: "STS issues temporary credentials", detail: "The credentials identify a role session and expire at a specified time" },
      { title: "Role session calls AWS APIs", detail: "The session can perform actions within its effective permissions" },
    ]} />
  );
}

export function AwsCrossAccountDiagram() {
  return (
    <ArchitectureFlow caption="Cross-account access through an IAM role" steps={[
      { title: "Account A · EMR workload", detail: "The workload role is allowed to call sts:AssumeRole on the target role" },
      { title: "Account B · Data lake access role", detail: "The trust policy authorizes the Account A role and STS issues temporary credentials" },
      { title: "Account B · Data lake resources", detail: "The session accesses the allowed S3 data, Glue metadata and KMS keys" },
    ]} />
  );
}

export function AwsVpcNetworkingDiagram() {
  return (
    <ArchitectureFigure caption="VPC routes for public egress and private S3 access">
      <div className="space-y-3 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
        <p className="text-sm font-bold text-white">AWS VPC</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-amber-400/35 bg-neutral-900 p-3">
            <p className="text-sm font-bold text-white">Public subnet</p>
            <p className="mt-1 text-xs leading-5">Public NAT Gateway</p>
            <p className="mt-1 text-xs leading-5">Default route to the internet gateway</p>
          </div>
          <div className="rounded-lg border border-blue-400/35 bg-neutral-900 p-3">
            <p className="text-sm font-bold text-white">Private subnet</p>
            <p className="mt-1 text-xs leading-5">Processing workloads and private data sources</p>
            <p className="mt-1 text-xs leading-5">Default route to NAT if outbound internet access is needed</p>
          </div>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-neutral-900 p-3">
          <p className="text-sm font-bold text-white">S3 gateway endpoint</p>
          <p className="mt-1 text-xs leading-5">The private subnet route table sends S3 traffic to the endpoint.</p>
        </div>
      </div>
      <p className="text-center text-xs leading-5 text-neutral-300" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Amazon S3</p>
        <p className="mt-1 text-xs leading-5">Regional service reached privately through the gateway endpoint</p>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsGlueVpcDiagram() {
  return (
    <ArchitectureFigure caption="Private Glue connectivity to PostgreSQL and S3">
      <div className="space-y-3 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
        <p className="text-sm font-bold text-white">AWS VPC</p>
        <div className="rounded-lg border border-amber-400/35 bg-neutral-900 p-3 text-center">
          <p className="text-sm font-bold text-white">Glue job network interface</p>
          <p className="mt-1 text-xs leading-5">Created in the private subnet selected by the Glue connection</p>
        </div>
        <div className="grid grid-cols-2 gap-2 text-center">
          <div>
            <p className="mb-2 text-xs leading-5 text-neutral-300">Read over TCP 5432 <span aria-hidden="true">↓</span></p>
            <div className="rounded-lg border border-blue-400/35 bg-neutral-900 p-3">
              <p className="text-sm font-bold leading-5 text-white">Private RDS PostgreSQL</p>
              <p className="mt-1 text-xs leading-5">DB security group allows traffic from the Glue security group</p>
            </div>
          </div>
          <div>
            <p className="mb-2 text-xs leading-5 text-neutral-300">Write transformed data <span aria-hidden="true">↓</span></p>
            <div className="rounded-lg border border-emerald-400/35 bg-neutral-900 p-3">
              <p className="text-sm font-bold leading-5 text-white">S3 gateway endpoint</p>
              <p className="mt-1 text-xs leading-5">Private route to Amazon S3</p>
            </div>
          </div>
        </div>
      </div>
      <p className="text-center text-xs leading-5 text-neutral-300">The Glue execution role authorizes the required AWS API calls.</p>
    </ArchitectureFigure>
  );
}

export function AwsNetworkControlsDiagram() {
  return (
    <ArchitectureFigure caption="PostgreSQL request and return traffic">
      <div className="grid grid-cols-2 gap-2 text-center">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
          <p className="text-sm font-bold text-white">EMR client</p>
          <p className="text-xs leading-5">Ephemeral TCP port</p>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
          <p className="text-sm font-bold text-white">PostgreSQL</p>
          <p className="text-xs leading-5">TCP 5432</p>
        </div>
      </div>
      <p className="text-center text-xs leading-5">Request <span aria-hidden="true">→</span> PostgreSQL on TCP 5432</p>
      <p className="text-center text-xs leading-5">Response <span aria-hidden="true">←</span> PostgreSQL to the client’s ephemeral port</p>
      <dl className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs leading-5">
          <dt className="font-bold text-white">Stateful security groups</dt>
          <dd>Allow the connection. Response traffic for that connection is allowed automatically.</dd>
        </div>
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs leading-5">
          <dt className="font-bold text-white">Stateless subnet ACLs</dt>
          <dd>Allow the request on TCP 5432 and the response to the client’s ephemeral port.</dd>
        </div>
      </dl>
    </ArchitectureFigure>
  );
}

export function AwsS3EndpointDiagram() {
  return (
    <ArchitectureFlow caption="Private EMR-to-S3 traffic path" steps={[
      { title: "EMR in a private subnet", detail: "Makes an S3 request using its workload credentials" },
      { title: "Private subnet route table", detail: "Matches the regional S3 prefix list" },
      { title: "S3 gateway endpoint", detail: "Routes the request to S3 and applies the endpoint policy" },
      { title: "Amazon S3", detail: "Applicable AWS policies still determine whether the request is authorized" },
    ]} />
  );
}

const connectivityPatterns = [
  { title: "VPC Peering", path: "VPC A ↔ VPC B", detail: "A direct link between two VPCs with non-overlapping address ranges." },
  { title: "Transit Gateway", path: "VPC A ↔ Transit Gateway ↔ VPC B", detail: "A routing hub connects multiple VPCs and can also connect to on-premises networks." },
  { title: "AWS PrivateLink", path: "Consumer → Interface endpoint → Provider service", detail: "The consumer reaches the specific service exposed by the provider." },
];

export function AwsPrivateConnectivityDiagram() {
  return (
    <ArchitectureFigure caption="Peering, transit routing and service access">
      {connectivityPatterns.map(({ title, path, detail }) => (
        <div key={title} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
          <p className="text-sm font-bold text-white">{title}</p>
          <p className="mt-1 rounded-md bg-neutral-900 p-2 font-mono text-xs leading-5">{path}</p>
          <p className="mt-1 text-xs leading-5">{detail}</p>
        </div>
      ))}
    </ArchitectureFigure>
  );
}

const computeCandidates = [
  { workload: "Short, event-driven work", candidates: "AWS Lambda", rationale: "Validate files, extract metadata or trigger a pipeline." },
  { workload: "Distributed ETL and Spark", candidates: "AWS Glue or Amazon EMR", rationale: "Compare serverless for intermittent jobs and EMR on EC2 when customization or sustained utilization matters." },
  { workload: "Continuous, stateful streams", candidates: "Managed Service for Apache Flink", rationale: "Evaluate it for low-latency processing and stateful aggregations." },
  { workload: "Custom runtimes or independent batch jobs", candidates: "Amazon ECS, Amazon EKS, AWS Batch or Amazon EC2", rationale: "Compare container platforms, managed job scheduling and direct infrastructure control." },
];

export function AwsComputeSelectionDiagram() {
  return (
    <ArchitectureFigure caption="From workload requirements to a compute shortlist">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Characterize the workload</p>
        <p className="mt-1 text-xs leading-5">Identify the processing pattern, scale, runtime and SLA.</p>
      </div>
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
      <dl className="grid gap-2 sm:grid-cols-2">
        {computeCandidates.map(({ workload, candidates, rationale }) => (
          <div key={workload} className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3">
            <dt className="text-xs font-bold leading-5 text-neutral-200">{workload}</dt>
            <dd className="mt-1 text-sm font-bold leading-5 text-white">{candidates}</dd>
            <dd className="mt-1 text-xs leading-5">{rationale}</dd>
          </div>
        ))}
      </dl>
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Benchmark representative jobs</p>
        <p className="mt-1 text-xs leading-5">Compare throughput, recovery, operational effort and total cost for jobs that meet the SLA.</p>
      </div>
    </ArchitectureFigure>
  );
}

const instanceProfiles = [
  ["General purpose (M)", "Balanced", "Balanced", "Varies"],
  ["Compute optimized (C)", "Emphasis", "Varies", "Varies"],
  ["Memory optimized (R)", "Varies", "Emphasis", "Varies"],
  ["Storage optimized (I)", "Varies", "Varies", "Emphasis"],
];

export function AwsInstanceProfilesDiagram() {
  return (
    <ArchitectureFigure caption="Illustrative EC2 resource emphasis">
      <div className="grid gap-2 sm:grid-cols-2">
        {instanceProfiles.map(([family, cpu, memory, storage]) => (
          <div key={family} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <p className="text-sm font-bold text-white">{family}</p>
            <dl className="mt-2 space-y-1 text-xs leading-5">
              {[["CPU", cpu], ["Memory", memory], ["Local storage", storage]].map(([label, emphasis]) => (
                <div key={label} className="flex justify-between gap-2">
                  <dt>{label}</dt>
                  <dd className={emphasis === "Emphasis" ? "font-bold text-amber-200" : undefined}>{emphasis}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      <p className="text-xs leading-5">These are qualitative profiles. Compare actual instance specifications after measuring the workload bottleneck.</p>
    </ArchitectureFigure>
  );
}

export function AwsEmrCapacityDiagram() {
  return (
    <ArchitectureFigure caption="Example EMR cluster capacity mix">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">EMR on EC2</p>
        <p className="text-xs leading-5">Choose capacity by the role each node plays in the cluster.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <dl className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
          <dt className="text-sm font-bold text-white">Primary and core nodes · On-Demand</dt>
          <dd className="text-xs leading-5">Keep cluster coordination and core capacity stable.</dd>
        </div>
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3">
          <dt className="text-sm font-bold text-white">Task nodes · Spot</dt>
          <dd className="text-xs leading-5">Add discounted capacity for work that can tolerate interruptions and retries.</dd>
        </div>
      </dl>
      <p className="text-xs leading-5">For eligible, predictable baseline usage, evaluate a pricing commitment separately from the cluster capacity mix.</p>
    </ArchitectureFigure>
  );
}

const sizingFields = [
  { key: "volume", label: "Input data volume (TB)" },
  { key: "minutes", label: "Processing SLA (minutes)" },
  { key: "throughput", label: "Effective throughput per worker (MB/s)" },
  { key: "headroom", label: "Additional headroom (%)" },
] as const;

export function AwsComputeSizingCalculator() {
  const [inputs, setInputs] = useState({ volume: "2", minutes: "30", throughput: "50", headroom: "25" });
  const required = Number(inputs.volume) * 1_000_000 / (Number(inputs.minutes) * 60);
  const unroundedWorkers = required / Number(inputs.throughput);
  const withHeadroom = Math.ceil(unroundedWorkers * (1 + Number(inputs.headroom) / 100));
  const valid = sizingFields.every(({ key }) => inputs[key] !== "" && (key === "headroom" ? Number(inputs[key]) >= 0 : Number(inputs[key]) > 0))
    && Number.isSafeInteger(withHeadroom) && withHeadroom > 0;

  return (
    <ArchitectureFigure caption="Spark worker sizing from measured throughput">
      <div className="grid gap-3 sm:grid-cols-2">
        {sizingFields.map(({ key, label }) => (
          <label key={key} className="flex min-w-0 flex-col gap-1 text-xs leading-5 text-neutral-200">
            {label}
            <input
              type="number"
              min={0}
              step="any"
              value={inputs[key]}
              onChange={(event) => setInputs({ ...inputs, [key]: event.target.value })}
              className="min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
            />
          </label>
        ))}
      </div>
      <div aria-live="polite" className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
        {valid ? (
          <dl className="space-y-1">
            <div className="flex justify-between gap-2"><dt>Required throughput</dt><dd className="font-bold text-white">{required.toLocaleString("en-US", { maximumFractionDigits: 1 })} MB/s</dd></div>
            <div className="flex justify-between gap-2"><dt>Minimum estimated workers</dt><dd className="font-bold text-white">{Math.ceil(unroundedWorkers).toLocaleString("en-US")}</dd></div>
            <div className="flex justify-between gap-2"><dt>Estimated workers with headroom</dt><dd className="font-bold text-white">{withHeadroom.toLocaleString("en-US")}</dd></div>
          </dl>
        ) : <p>Enter a positive volume, processing time and throughput, and zero or more percent headroom.</p>}
      </div>
    </ArchitectureFigure>
  );
}

const benchmarkCosts = [[10, 15], [20, 10], [40, 13.33], [60, 17.5]];

export function AwsComputeCostChart() {
  return (
    <ArchitectureFigure caption="Worker compute cost per run">
      <dl className="space-y-2 text-xs leading-5">
        {benchmarkCosts.map(([nodes, cost]) => (
          <div key={nodes} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2">
            <dt>{nodes} nodes</dt>
            <dd className="grid grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-2">
              <span className="rounded bg-neutral-800" aria-hidden="true"><span className="block h-2 rounded bg-blue-400" style={{ width: `${cost / 20 * 100}%` }} /></span>
              <span className="text-right font-mono text-white">${cost.toFixed(2)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </ArchitectureFigure>
  );
}

export function AwsS3ObjectDiagram() {
  return (
    <ArchitectureFigure caption="How an S3 bucket identifies an object">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
        <p className="text-sm font-bold text-white">Bucket</p>
        <p className="break-all font-mono text-xs leading-5">enterprise-data-lake</p>
        <div className="mt-3 rounded-lg border border-amber-400/35 bg-neutral-900 p-3">
          <p className="text-sm font-bold text-white">Object key</p>
          <p className="break-all font-mono text-xs leading-5"><span className="font-bold text-amber-200">silver/orders/year=2026/</span>orders.parquet</p>
          <p className="mt-2 text-xs leading-5">The highlighted prefix groups related keys. The full key identifies the object, which contains Parquet data and associated metadata.</p>
        </div>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsS3SharedStorageDiagram() {
  return (
    <ArchitectureFigure caption="Independent compute engines share S3 storage">
      <div className="grid grid-cols-2 gap-2 text-center">
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3">
          <p className="text-sm font-bold text-white">EMR Spark</p>
          <p className="text-xs leading-5">Reads inputs and writes transformed datasets</p>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
          <p className="text-sm font-bold text-white">Athena</p>
          <p className="text-xs leading-5">Queries the persisted results independently</p>
        </div>
        <p className="text-neutral-400" aria-hidden="true">↕</p>
        <p className="text-neutral-400" aria-hidden="true">↑</p>
      </div>
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Amazon S3</p>
        <p className="text-xs leading-5">Input and output datasets persist after the EMR cluster shuts down.</p>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsS3MedallionDiagram() {
  return (
    <ArchitectureFlow caption="E-commerce data flow through Bronze, Silver and Gold" steps={[
      { title: "Source systems", detail: "PostgreSQL, Kafka and REST APIs feed ingestion jobs using DMS, Glue or Firehose." },
      { title: "Bronze · Raw data in S3", detail: "Keep the original records and events for auditing and reprocessing." },
      { title: "Silver · Curated Iceberg tables on S3", detail: "EMR Spark transforms raw records into cleaned, deduplicated datasets." },
      { title: "Gold · Business-ready Iceberg tables on S3", detail: "Apply business transformations to produce metrics and reporting datasets." },
      { title: "Analytics and reporting", detail: "Athena, Redshift and BI tools consume the curated results." },
    ]} />
  );
}

const storageModels = [
  { title: "Amazon S3", model: "Bucket → object key → object", detail: "Applications use the S3 API to read and write durable objects." },
  { title: "Amazon EBS", model: "Instance → attached volume → disk blocks", detail: "The operating system or database reads and updates blocks on the volume." },
  { title: "Amazon EFS", model: "Clients → shared mount → directories and files", detail: "Applications share a filesystem through NFS." },
];

export function AwsStorageTypesDiagram() {
  return (
    <ArchitectureFigure caption="How applications access object, block and file storage">
      {storageModels.map(({ title, model, detail }) => (
        <div key={title} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
          <p className="text-sm font-bold text-white">{title}</p>
          <p className="mt-1 font-mono text-xs leading-5 text-amber-200">{model}</p>
          <p className="mt-1 text-xs leading-5">{detail}</p>
        </div>
      ))}
    </ArchitectureFigure>
  );
}

export function AwsS3ConcurrentWritesDiagram() {
  return (
    <ArchitectureFlow caption="How an ETag condition prevents a lost update" steps={[
      { title: "Both writers read the same version", detail: "Each remembers the object's current ETag." },
      { title: "The first write succeeds", detail: "Its If-Match condition passes because the ETag still matches. The replacement changes the current ETag." },
      { title: "The other writer's condition fails", detail: "Its expected ETag is stale. The writer can re-read the new object and decide how to reconcile the update." },
    ]} />
  );
}

export function AwsS3MultipartDiagram() {
  return (
    <ArchitectureFlow caption="Multipart upload from separate parts to one object" steps={[
      { title: "CreateMultipartUpload", detail: "Start an upload for the destination key and obtain an upload ID." },
      { title: "Upload parts in parallel", detail: "Upload numbered parts with the same upload ID and retry individual parts as needed." },
      { title: "CompleteMultipartUpload", detail: "Submit the ordered part numbers and ETags. S3 assembles the parts into one object." },
    ]} />
  );
}

export function AwsS3DistributedReadsDiagram() {
  return (
    <ArchitectureFlow caption="Spark reads selected Parquet data in parallel" steps={[
      { title: "Plan input partitions", detail: "Spark uses table metadata or file listings to find the files and organize the scan." },
      { title: "Executors read concurrently", detail: "Tasks read different input partitions. Parquet readers can use byte ranges to fetch the metadata and data they need." },
      { title: "Process the selected data", detail: "Partition pruning, column pruning and predicate pushdown can reduce the scan before downstream processing." },
    ]} />
  );
}

export function AwsS3ThrottlingDiagram() {
  return (
    <ArchitectureFlow caption="What happens when S3 request traffic spikes" steps={[
      { title: "A workload suddenly sends more requests", detail: "For example, many Spark executors start reading from the same prefix at once." },
      { title: "S3 scales request capacity gradually", detail: "Some requests can receive 503 Slow Down while the service adapts." },
      { title: "The client smooths the request load", detail: "Use backoff with jitter for retries, control concurrency and ramp up traffic gradually." },
    ]} />
  );
}

export function AwsS3AnalyticsCdcDiagram() {
  return (
    <ArchitectureFlow caption="Operational writes and historical analytics" steps={[
      { title: "Aurora or RDS · Operational transactions", detail: "The database updates account balances and serves indexed lookups." },
      { title: "CDC pipeline · Change records", detail: "Changes flow from the operational database into the historical data lake." },
      { title: "Amazon S3 · Historical storage", detail: "Athena or Spark reads the persisted history for reporting, risk metrics and model training." },
    ]} />
  );
}

export function AwsLakeIncrementalDiagram() {
  return (
    <ArchitectureFlow caption="Incremental transaction processing" steps={[
      { title: "Capture source changes", detail: "CDC captures new and changed transaction records. Bronze retains the raw events for replay." },
      { title: "Validate and deduplicate the batch", detail: "Spark cleans the new records and uses checkpoints to track processing progress." },
      { title: "Merge into the Silver Iceberg table", detail: "Match on the transaction key and make the write idempotent so a retry produces the same result." },
    ]} />
  );
}

export function AwsLakeQueryPruningDiagram() {
  return (
    <ArchitectureFlow caption="How the date-filtered query reduces its scan" steps={[
      { title: "Prune date partitions", detail: "The query filters on 2026-11-26. With a compatible date partitioning scheme, the engine can skip other dates." },
      { title: "Project the needed columns", detail: "Read customer_id and amount for the aggregation, plus any columns the engine still needs to evaluate filters." },
      { title: "Use available statistics", detail: "Where metadata can rule out files or row groups, skip them and read the remaining data in parallel." },
    ]} />
  );
}

export function AwsLakeDesignDiagram() {
  return (
    <ArchitectureFlow caption="Enterprise transaction lake from sources to analytics" steps={[
      { title: "PostgreSQL and Kafka", detail: "AWS DMS captures PostgreSQL changes. A consumer lands Amazon MSK events in S3." },
      { title: "Bronze · Original records in S3", detail: "Keep the raw data for auditing and backfills." },
      { title: "Silver · Validated Iceberg tables", detail: "EMR Spark merges incremental changes into tables backed by compressed Parquet." },
      { title: "Gold · Business datasets", detail: "Publish reporting data and aggregates for Athena and Trino." },
    ]} />
  );
}

export function AwsLakeLayersDiagram() {
  return (
    <ArchitectureFlow caption="From source records to business datasets" steps={[
      { title: "Bronze · Raw", detail: "Preserve source files, application logs and CDC events with minimal changes. Retain them for audit and replay." },
      { title: "Silver · Validated", detail: "Enforce schemas and quality checks, deduplicate, enrich and merge source changes into reusable datasets." },
      { title: "Gold · Business-ready", detail: "Apply business logic and publish facts, dimensions, aggregates and KPIs for reporting." },
    ]} />
  );
}

const partitionSizes = [
  ["Daily", "1 partition per day", "240 GB per partition"],
  ["Hourly", "24 partitions per day", "10 GB per partition"],
  ["Per minute", "1,440 partitions per day", "About 167 MB per partition"],
];

export function AwsLakeGranularityDiagram() {
  return (
    <ArchitectureFigure caption="Partitioning 240 GB per day">
      <dl className="grid gap-2 sm:grid-cols-3">
        {partitionSizes.map(([interval, count, size]) => (
          <div key={interval} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
            <dt className="text-sm font-bold text-white">{interval}</dt>
            <dd>{count}</dd>
            <dd>{size}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">This assumes uniform arrivals. Choose the granularity that lets common queries skip data while keeping partitions large enough for efficient reads.</p>
    </ArchitectureFigure>
  );
}

const rowStorage = ["101 · A · 500", "102 · B · 800", "103 · C · 300"];
const columnStorage = [
  ["Order ID", "101 · 102 · 103"],
  ["Customer", "A · B · C"],
  ["Amount", "500 · 800 · 300"],
];

export function AwsLakeColumnarDiagram() {
  return (
    <ArchitectureFigure caption="The same orders stored by row or by column">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
          <p className="text-sm font-bold text-white">Avro · Records</p>
          <p className="text-xs leading-5">Order ID, customer and amount</p>
          <ul className="mt-2 space-y-1 font-mono text-xs leading-5">
            {rowStorage.map((row) => <li key={row} className="rounded bg-neutral-900 px-2 py-1">{row}</li>)}
          </ul>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
          <p className="text-sm font-bold text-white">Parquet / ORC · Columns</p>
          <dl className="mt-2 space-y-1 text-xs leading-5">
            {columnStorage.map(([column, values]) => (
              <div key={column} className={`rounded px-2 py-1 ${column === "Amount" ? "bg-amber-400/15 text-amber-100" : "bg-neutral-900"}`}>
                <dt className="font-bold">{column}</dt>
                <dd className="font-mono">{values}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <p className="text-xs leading-5">A sum of amounts can read the highlighted column and skip Order ID and Customer.</p>
    </ArchitectureFigure>
  );
}

const dataFileSizes = [1, 10, 128, 256, 512];

export function AwsLakeFileCountChart() {
  return (
    <ArchitectureFigure caption="File count for a 1 TB dataset">
      <dl className="space-y-2 text-xs leading-5">
        {dataFileSizes.map((size) => {
          const count = Math.ceil(1_000_000 / size);
          return (
            <div key={size} className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-2">
              <dt>{size} MB</dt>
              <dd className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-2">
                <span className="rounded bg-neutral-800" aria-hidden="true"><span className="block h-2 rounded bg-blue-400" style={{ width: `${Math.log10(count) / 6 * 100}%` }} /></span>
                <span className="text-right font-mono text-white">{count.toLocaleString("en-US")} files</span>
              </dd>
            </div>
          );
        })}
      </dl>
      <p className="text-xs leading-5">Counts use decimal units and round up. The bars use a logarithmic scale.</p>
    </ArchitectureFigure>
  );
}

export function AwsLakeDataSkippingDiagram() {
  return (
    <ArchitectureFlow caption="Three ways the transaction query skips data" steps={[
      { title: "Partition pruning", detail: "Read the November 26 partition. Skip November 24, 25 and 27." },
      { title: "Column pruning", detail: "Read customer_id and amount. Skip product_name and payment_type." },
      { title: "Statistics-based row-group pruning", detail: "For amount > 10,000, skip groups with ranges 100–5,000 and 5,001–9,999. Read the candidate group with range 10,001–50,000." },
    ]} />
  );
}

export function AwsTenantLakeDiagram() {
  return (
    <ArchitectureFlow caption="Tenant-aware ingestion, processing and serving" steps={[
      { title: "Tenant sources enter Bronze", detail: "Use the approved account, bucket or prefix boundary for each tenant's raw files and change events." },
      { title: "A shared framework loads tenant configuration", detail: "Select the source, keys, target table, validation rules and processing window. Run CDC or a parameterized backfill with the appropriate execution identity." },
      { title: "Commit validated changes to Silver", detail: "Merge ordered events using tenant and record keys. Use dedicated tables or approved shared Iceberg tables." },
      { title: "Serve governed Gold datasets", detail: "Refresh the affected aggregates and enforce tenant permissions through supported integrations. Limit direct S3 access to authorized identities." },
    ]} />
  );
}

export function AwsTenantLateDataDiagram() {
  return (
    <ArchitectureFlow caption="Late data uses both ingestion time and event time" steps={[
      { title: "Bronze · Received November 26", detail: "Retain the original event and record when it arrived." },
      { title: "Silver · Correct the November 24 record", detail: "Use event time to locate the affected date and CDC ordering to protect newer state." },
      { title: "Gold · Refresh the affected aggregate", detail: "Recompute the relevant tenant and date rather than rebuilding historical results for every tenant." },
    ]} />
  );
}

const s3AccessPatterns = [
  { label: "Hot", storageClass: "S3 Standard", detail: "Keep frequently queried datasets online. Consider Express One Zone for latency-sensitive workloads that can use a single-AZ directory bucket." },
  { label: "Warm", storageClass: "S3 Standard-IA", detail: "Keep infrequently read data immediately available when retrieval charges fit the access pattern." },
  { label: "Cold", storageClass: "Glacier Instant or Flexible Retrieval", detail: "Choose Instant Retrieval for immediate reads and Flexible Retrieval when a restore can wait." },
  { label: "Archive", storageClass: "Glacier Deep Archive", detail: "Retain rarely retrieved history when the recovery SLA allows restores that take hours." },
];

export function AwsS3TierSelectionDiagram() {
  return (
    <ArchitectureFigure caption="Storage class selection by access pattern">
      <dl className="grid gap-2 sm:grid-cols-2">
        {s3AccessPatterns.map(({ label, storageClass, detail }) => (
          <div key={label} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
            <dt className="font-bold text-amber-200">{label}</dt>
            <dd className="mt-1 text-sm font-bold text-white">{storageClass}</dd>
            <dd className="mt-1">{detail}</dd>
          </div>
        ))}
      </dl>
      <p className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
        <strong className="text-white">Unpredictable access.</strong> S3 Intelligent-Tiering moves eligible objects between tiers as access patterns change.
      </p>
    </ArchitectureFigure>
  );
}

export function AwsS3LifecycleDiagram() {
  return (
    <ArchitectureFlow caption="Example seven-year lifecycle for historical raw data" steps={[
      { title: "Days 0–89 · S3 Standard", detail: "Keep recent transactions ready for frequent processing." },
      { title: "Day 90 · S3 Standard-IA", detail: "Transition to infrequent access while preserving immediate reads for occasional analysis." },
      { title: "Day 180 · Glacier Flexible Retrieval", detail: "Archive data that is now used mainly for rare historical recovery. Restore it before reading." },
      { title: "Day 365 · Glacier Deep Archive", detail: "Continue long-term retention where the recovery SLA allows a longer restore." },
      { title: "After seven years · Expiration", detail: "Expire eligible raw objects once retention obligations permit deletion." },
    ]} />
  );
}

const relativeS3Prices = [
  ["Standard", 100], ["Standard-IA", 54], ["One Zone-IA", 43],
  ["Glacier Instant Retrieval", 17], ["Glacier Flexible Retrieval", 16], ["Glacier Deep Archive", 4.3],
] as const;

export function AwsS3RelativePriceChart() {
  return (
    <ArchitectureFigure caption="Illustrative per-GB storage prices relative to S3 Standard">
      <dl className="space-y-2 text-xs leading-5">
        {relativeS3Prices.map(([label, price]) => (
          <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
            <dt>{label}</dt>
            <dd className="grid grid-cols-[minmax(0,1fr)_3rem] items-center gap-2">
              <span className="rounded bg-neutral-800" aria-hidden="true"><span className="block h-2 rounded bg-blue-400" style={{ width: `${price}%` }} /></span>
              <span className="text-right font-mono text-white">{price}%</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">The example compares storage charges. Requests and retrievals contribute separately to the total cost.</p>
    </ArchitectureFigure>
  );
}

export function AwsS3IntelligentTieringDiagram() {
  return (
    <ArchitectureFigure caption="Automatic access tiers and optional archives">
      <ol className="space-y-2 text-xs leading-5">
        <li className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><strong className="text-white">Frequent Access.</strong> Eligible objects start here.</li>
        <li className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><strong className="text-white">Infrequent Access.</strong> Automatic after 30 consecutive days without access.</li>
        <li className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><strong className="text-white">Archive Instant Access.</strong> Automatic after 90 consecutive days without access, under the default tiering path.</li>
      </ol>
      <p className="text-xs leading-5">Objects in these tiers are available in milliseconds. A qualifying access moves an object back to Frequent Access.</p>
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-xs leading-5">
        <p className="font-bold text-white">Optional asynchronous archive tiers</p>
        <ul className="mt-1 list-disc pl-4">
          <li>Archive Access after at least 90 days without access. A 90-day setting bypasses Archive Instant Access.</li>
          <li>Deep Archive Access after at least 180 days without access.</li>
        </ul>
        <p className="mt-2">Restore the object before reading from either optional archive tier.</p>
      </div>
    </ArchitectureFigure>
  );
}

const objectVersions = [1, 2, 3, 4, 5];

export function AwsS3VersioningCostDiagram() {
  return (
    <ArchitectureFigure caption="Retained storage after four overwrites">
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {objectVersions.map((version) => (
          <li key={version} className={`rounded-lg border p-2 text-center text-xs leading-5 ${version === 5 ? "border-emerald-400/35 bg-emerald-400/5" : "border-neutral-700 bg-neutral-900"}`}>
            <p className="font-bold text-white">Version {version}</p>
            <p>100 GB</p>
            <p>{version === 5 ? "Current" : "Noncurrent"}</p>
          </li>
        ))}
      </ol>
      <p className="text-xs leading-5">The current object is 100 GB. Retaining all five full versions consumes 500 GB of storage.</p>
    </ArchitectureFigure>
  );
}

export function AwsS3InventoryWorkflowDiagram() {
  return (
    <ArchitectureFlow caption="Measure, investigate, apply and verify storage savings" steps={[
      { title: "Find high-impact buckets with Storage Lens", detail: "Review object counts, noncurrent version bytes and storage growth across the lake." },
      { title: "Analyze S3 Inventory reports in Athena", detail: "Identify the objects behind those metrics. Use access metrics or logs separately when deciding how often the data is read." },
      { title: "Apply a dataset-specific change", detail: "Choose a transition or retention rule, schedule compaction, or run table-aware cleanup according to the finding." },
      { title: "Verify savings and recovery requirements", detail: "Use billing and storage metrics to check the effect and validate retention, retrieval and processing SLAs." },
    ]} />
  );
}

const petabyteMix = [
  ["Frequently accessed", 250], ["Occasionally accessed", 300], ["Historical archives", 350],
  ["Noncurrent versions", 70], ["Temporary data and abandoned uploads", 30],
] as const;

export function AwsS3PetabyteMixChart() {
  return (
    <ArchitectureFigure caption="Illustrative breakdown of 1 PB of stored data">
      <dl className="space-y-2 text-xs leading-5">
        {petabyteMix.map(([category, size]) => (
          <div key={category} className="rounded-lg border border-neutral-700 bg-neutral-900 p-2">
            <dt>{category}</dt>
            <dd className="grid grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-2">
              <span className="rounded bg-neutral-800" aria-hidden="true"><span className="block h-2 rounded bg-blue-400" style={{ width: `${size / 10}%` }} /></span>
              <span className="text-right font-mono text-white">{size} TB</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">Each bar shows the category’s share of the full petabyte, using decimal units.</p>
    </ArchitectureFigure>
  );
}

export function AwsIcebergIncrementalDiagram() {
  return (
    <ArchitectureFlow caption="From database changes to committed Iceberg snapshots" steps={[
      { title: "Capture changes", detail: "AWS DMS or Debezium reads database changes. Amazon MSK can carry events for streaming pipelines." },
      { title: "Land raw events in S3 Bronze", detail: "Retain source events and their sequence information so processing can replay a batch." },
      { title: "Validate and merge with Spark", detail: "EMR or AWS Glue processes the changed records and writes Iceberg data and metadata files to S3." },
      { title: "Publish the new table snapshot", detail: "Glue Data Catalog tracks the current metadata location. Athena and other compatible readers query committed snapshots." },
    ]} />
  );
}

export function AwsIcebergCommitDiagram() {
  return (
    <ArchitectureFlow caption="How Iceberg publishes an atomic table commit" steps={[
      { title: "Read the current table metadata", detail: "The writer plans its update against the current snapshot. Existing readers keep using the snapshot they loaded." },
      { title: "Stage immutable data and metadata files", detail: "The writer puts the new files in S3. The catalog still points to the previous metadata." },
      { title: "Validate and atomically update the catalog pointer", detail: "If validation succeeds, readers loading the new metadata can see the committed snapshot. If the update conflicts with a concurrent write, the writer must revalidate before retrying or fail the commit." },
    ]} />
  );
}

export function AwsIcebergReplayDiagram() {
  return (
    <ArchitectureFlow caption="Recovering after a commit succeeds and checkpointing fails" steps={[
      { title: "The Iceberg commit succeeds", detail: "The table contains the new changes, while the external checkpoint still records the previous position." },
      { title: "Restart and replay the same events", detail: "Use business keys and durable sequence tracking to ignore changes already applied and prevent stale updates, including changes to deleted records." },
      { title: "Advance the checkpoint after the target is safe", detail: "Record progress once the target reflects the batch. Repeated delivery produces the same business result." },
    ]} />
  );
}

function SourceExtractionChart({ fullGb, incrementalGb }: { fullGb: number; incrementalGb: number }) {
  const volumes = [["Full extraction", fullGb], ["Incremental extraction", incrementalGb]] as const;
  const reduction = (1 - incrementalGb / fullGb).toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 });
  return (
    <ArchitectureFigure caption="Illustrative daily source extraction volume">
      <dl className="space-y-3 text-xs leading-5">
        {volumes.map(([label, volume]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-2">
              <span className="rounded bg-neutral-800" aria-hidden="true"><span className="block h-2 rounded bg-blue-400" style={{ width: `${volume / fullGb * 100}%` }} /></span>
              <span className="text-right font-mono text-white">{volume.toLocaleString("en-US")} GB</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5"><strong className="text-white">{reduction} less data extracted from the source.</strong> Target scans and file rewrites still contribute to processing cost.</p>
    </ArchitectureFigure>
  );
}

export function AwsIcebergExtractionChart() {
  return <SourceExtractionChart fullGb={5000} incrementalGb={20} />;
}

export function AwsGlueExtractionChart() {
  return <SourceExtractionChart fullGb={1000} incrementalGb={10} />;
}

export function AwsGlueIncrementalDiagram() {
  return (
    <ArchitectureFlow caption="Incremental Glue pipeline from source changes to saved progress" steps={[
      { title: "Capture new source changes", detail: "AWS DMS streams PostgreSQL changes into raw S3 Bronze files that can be replayed." },
      { title: "Read eligible files with Glue Spark", detail: "The job loads its bookmark and uses a supported S3 source to find new or modified files. It validates and orders the change events." },
      { title: "Commit the changes to Iceberg", detail: "An idempotent MERGE applies inserts, updates and deletes to the Silver table." },
      { title: "Save processing progress", detail: "After the target commit succeeds, job.commit() persists the Glue bookmark for the next run." },
    ]} />
  );
}

export function AwsGlueBookmarkRetryDiagram() {
  return (
    <ArchitectureFlow caption="Retry after a target commit and a failed bookmark save" steps={[
      { title: "The target write succeeds", detail: "The table contains the changes, but the job stops before saving its source bookmark." },
      { title: "Glue reads from the previous bookmark", detail: "The next run may pick up the same source records again." },
      { title: "Reapply changes safely and save progress", detail: "Use business keys and durable event sequencing to reject duplicates and stale changes. Save the bookmark once the target reflects the batch." },
    ]} />
  );
}

export function AwsGlueBookmarkFilesDiagram() {
  return (
    <ArchitectureFlow caption="How an S3 bookmark changes the next run" steps={[
      { title: "First run reads files A, B and C", detail: "Glue processes the original input files and saves the bookmark after the target write succeeds." },
      { title: "Files D and E arrive", detail: "The next run uses S3 object modification timestamps and its saved state to identify eligible files." },
      { title: "Next run reads D and E", detail: "Unchanged files A, B and C are skipped. If an older file was modified and became eligible, Glue would read that file again." },
    ]} />
  );
}

export function AwsGlueBookmarkStateDiagram() {
  return (
    <ArchitectureFlow caption="Load, identify and save bookmark state" steps={[
      { title: "job.init() loads the previous state", detail: "Glue retrieves the saved bookmark for the current job." },
      { title: "transformation_ctx selects the source state", detail: "Use a stable, distinct context for each bookmark-aware source so the orders and customers sources can track progress independently." },
      { title: "Complete the required target writes", detail: "Validate the data and commit the target using its own write or transaction mechanism." },
      { title: "job.commit() saves the updated state", detail: "The next execution can skip the source data that was already processed." },
    ]} />
  );
}

export function AwsGlueBookmarkFailureDiagram() {
  return (
    <ArchitectureFlow caption="What Glue replays when the bookmark stays unchanged" steps={[
      { title: "First run saves progress through file C", detail: "Files A, B and C have already been processed." },
      { title: "Second run writes files D and E to the target", detail: "The job fails before job.commit(), so saved progress still reflects the first run." },
      { title: "Retry reads D and E again", detail: "The target must handle the repeated records safely, since their output may already exist." },
    ]} />
  );
}

export function AwsGlueBookmarkBatchDiagram() {
  return (
    <ArchitectureFlow caption="Bookmark-based batch processing for incoming files" steps={[
      { title: "New files arrive in S3", detail: "The job reads only eligible files using the saved bookmark." },
      { title: "Glue applies transformations", detail: "Validate and transform the source records." },
      { title: "Publish to the data lake", detail: "Complete the target write and then save the bookmark for the next run." },
    ]} />
  );
}

export function AwsGlueBookmarkCombinedDiagram() {
  return (
    <ArchitectureFlow caption="How CDC, bookmarks and custom state work together" steps={[
      { title: "PostgreSQL → AWS DMS CDC → S3 Bronze", detail: "CDC captures database changes, and Bronze retains those records for replay." },
      { title: "Glue bookmarks → Spark deduplication and sequencing", detail: "Bookmarks find eligible files. Spark identifies duplicate or stale events using record keys and source order." },
      { title: "Iceberg MERGE → Silver", detail: "Commit accepted inserts, updates and deletes as a table transaction." },
      { title: "Custom incremental state → Gold", detail: "Track downstream progress independently and refresh the business datasets affected by Silver changes." },
    ]} />
  );
}

export function AwsGlueTroubleshootingDiagram() {
  return (
    <ArchitectureFlow caption="Production Glue troubleshooting workflow" steps={[
      { title: "Identify the symptom", detail: "Start with the job failure, missed SLA or unexpected cost increase." },
      { title: "Inspect logs and metrics", detail: "Correlate CloudWatch and Glue metrics with the failing or slow Spark stage." },
      { title: "Find the bottleneck", detail: "Check for CPU saturation, memory pressure, spill, skew or slow source I/O." },
      { title: "Make a targeted change", detail: "Adjust code, data layout or worker configuration based on the evidence." },
      { title: "Benchmark and validate", detail: "Compare run time, DPU-hours and output correctness on representative data." },
      { title: "Monitor subsequent runs", detail: "Track the same metrics in production to detect regressions." },
    ]} />
  );
}

const glueCostScenarios = [
  { title: "Original job", dpus: 20, duration: "2 hours", hours: 2 },
  { title: "More workers", dpus: 40, duration: "1 hour", hours: 1 },
  { title: "Optimized code and data layout", dpus: 20, duration: "30 minutes", hours: 0.5 },
];

export function AwsGlueOptimizationCostDiagram() {
  const hourlyRate = 0.44;
  const baselineDpuHours = glueCostScenarios[0].dpus * glueCostScenarios[0].hours;

  return (
    <ArchitectureFigure caption="Glue execution cost comparison">
      <p className="text-xs leading-5">Illustrative fixed-capacity runs at $0.44 per DPU-hour.</p>
      <dl className="space-y-2 text-xs leading-5">
        {glueCostScenarios.map(({ title, dpus, duration, hours }) => {
          const dpuHours = dpus * hours;
          return (
            <div key={title} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
              <dt className="text-sm font-bold text-white">{title}</dt>
              <dd>{dpus} DPUs × {duration} · {dpuHours} DPU-hours</dd>
              <dd className="mt-1 grid grid-cols-[minmax(0,1fr)_4rem] items-center gap-2">
                <span className="rounded bg-neutral-800" aria-hidden="true"><span className="block h-2 rounded bg-blue-400" style={{ width: `${dpuHours / baselineDpuHours * 100}%` }} /></span>
                <span className="text-right font-mono font-bold text-white">${(dpuHours * hourlyRate).toFixed(2)}</span>
              </dd>
            </div>
          );
        })}
      </dl>
      <p className="text-xs leading-5">In this example, optimizing the code and data layout reduced execution time and compute cost by <strong className="text-white">75%</strong> from the baseline.</p>
    </ArchitectureFigure>
  );
}

function SparkTaskDurationChart({ taskMinutes }: { taskMinutes: readonly number[] }) {
  const longest = Math.max(...taskMinutes);
  return (
    <ArchitectureFigure caption="Illustrative Spark task durations">
      <dl className="space-y-2 text-xs leading-5">
        {taskMinutes.map((minutes, index) => (
          <div key={index} className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2">
            <dt>Task {index + 1}</dt>
            <dd className="grid grid-cols-[minmax(0,1fr)_4rem] items-center gap-2">
              <span className="rounded bg-neutral-800" aria-hidden="true"><span className={`block h-2 rounded ${minutes === longest ? "bg-amber-400" : "bg-blue-400"}`} style={{ width: `${minutes / longest * 100}%` }} /></span>
              <span className="text-right font-mono text-white">{minutes} min</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">Task {taskMinutes.indexOf(longest) + 1} took {longest} minutes. Compare its input size, shuffle records, spill and key distribution with the other tasks before choosing a fix.</p>
    </ArchitectureFigure>
  );
}

export function AwsGlueTaskSkewChart() {
  return <SparkTaskDurationChart taskMinutes={[1.5, 2, 1.8, 45, 2, 1.7]} />;
}

export function AwsEmrTaskSkewChart() {
  return <SparkTaskDurationChart taskMinutes={[2, 3, 2, 40, 3, 2]} />;
}

export function AwsEmrTroubleshootingDiagram() {
  return (
    <ArchitectureFlow caption="Diagnose, recover and validate an EMR Spark run" steps={[
      { title: "Identify the symptom and affected layer", detail: "Start with the failure, slowdown or missed SLA. Determine whether the issue is in the application, Spark, YARN, infrastructure or an external dependency." },
      { title: "Correlate logs and metrics", detail: "Use the EMR step ID and YARN application ID to connect Spark stages, container logs and CloudWatch metrics on the same timeline." },
      { title: "Fix the bottleneck or failure", detail: "Use evidence about memory, CPU, skew, shuffle, storage or the network to choose a targeted change." },
      { title: "Recover and reconcile", detail: "Check completed writes and saved progress, retry the affected work and verify output correctness." },
      { title: "Monitor subsequent runs", detail: "Compare against the baseline and add alerts or automated recovery for recurring conditions." },
    ]} />
  );
}

export function AwsEmrShuffleFailureDiagram() {
  return (
    <ArchitectureFlow caption="Trace a shuffle fetch failure to the earlier event" steps={[
      { title: "An executor or its host is lost", detail: "The earlier event may be a container memory failure, a disk problem or a Spot interruption." },
      { title: "A downstream task cannot fetch a shuffle block", detail: "Spark may report FetchFailedException after the original failure has already occurred." },
      { title: "Check the executor timeline first", detail: "Correlate YARN container diagnostics with EMR node events and disk metrics. Address the earlier failure before tuning shuffle retries." },
    ]} />
  );
}

export function AwsEmrSafeRecoveryDiagram() {
  return (
    <ArchitectureFlow caption="Verify target state before retrying" steps={[
      { title: "Determine what committed", detail: "Inspect the target snapshot or completed output and compare it with the saved checkpoint or watermark." },
      { title: "Replay the affected window safely", detail: "Resume from durable state where possible. Use idempotent writes or a transactional merge so repeated input produces the same result." },
      { title: "Reconcile and resume normal processing", detail: "Check counts, business keys and coverage of the processing window before advancing state or releasing the output." },
    ]} />
  );
}

export function AwsEmrSkewEvidenceDiagram() {
  return (
    <ArchitectureFlow caption="Trace the failed Spark stage back to a skewed partition" steps={[
      { title: "Spark UI · Find the failed stage", detail: "The stage reports FetchFailedException when a task cannot read a shuffle block." },
      { title: "YARN logs · Find the earlier container failure", detail: "Container diagnostics show that an executor exceeded its memory limit." },
      { title: "Executor logs and task metrics · Compare partitions", detail: "One task handled far more shuffle data than its peers. Compare its input, spill and key distribution before choosing a skew or memory fix." },
    ]} />
  );
}

export function AwsEmrRunnableTasksDiagram() {
  return (
    <ArchitectureFigure caption="Runnable tasks constrain executor utilization">
      <dl className="grid grid-cols-2 gap-2 text-xs leading-5">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><dt>Available executor cores</dt><dd className="text-lg font-bold text-white">100</dd></div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3"><dt>Runnable one-core tasks</dt><dd className="text-lg font-bold text-white">20</dd></div>
      </dl>
      <div className="h-2 rounded bg-neutral-700" aria-hidden="true"><div className="h-2 w-1/5 rounded bg-emerald-400" /></div>
      <p className="text-xs leading-5"><strong className="text-white">20% busy · 80% idle.</strong> With only 20 runnable tasks, more cores cannot increase concurrency for this stage.</p>
    </ArchitectureFigure>
  );
}

const emrSkewScalingCases = [
  { label: "20 workers", normal: 10, slowest: 40 },
  { label: "40 workers", normal: 5, slowest: 40 },
  { label: "20 workers after skew optimization", normal: 10, slowest: 12 },
] as const;

export function AwsEmrSkewScaleDiagram() {
  return (
    <ArchitectureFigure caption="Why adding nodes can leave the slowest task unchanged">
      <dl className="grid gap-2 text-xs leading-5">
        {emrSkewScalingCases.map(({ label, normal, slowest }) => (
          <div key={label} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <dt className="font-bold text-white">{label}</dt>
            <dd>Normal work · {normal} min</dd>
            <dd className="text-amber-200">Slowest task · {slowest} min</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">In this example, adding workers speeds up the ordinary work. Fixing skew is what shortens the long-running task that holds up the stage.</p>
    </ArchitectureFigure>
  );
}

const emrResourceUtilization = [["CPU", 25], ["Memory", 55], ["Disk capacity", 92], ["Disk throughput", 96], ["Network", 30]] as const;

export function AwsEmrStorageSaturationDiagram() {
  return (
    <ArchitectureFigure caption="An EMR workload with likely storage saturation">
      <dl className="space-y-2 text-xs leading-5">
        {emrResourceUtilization.map(([resource, utilization]) => (
          <div key={resource} className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-2">
            <dt>{resource}</dt>
            <dd className="grid grid-cols-[minmax(0,1fr)_2rem] items-center gap-2">
              <span className="rounded bg-neutral-800" aria-hidden="true"><span className={`block h-2 rounded ${utilization >= 90 ? "bg-amber-400" : "bg-blue-400"}`} style={{ width: `${utilization}%` }} /></span>
              <span className="text-right font-mono text-white">{utilization}%</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">Disk throughput is at 96% while CPU is at 25%. Check shuffle files, spill, EBS latency and disk queues before allocating more CPU or memory.</p>
    </ArchitectureFigure>
  );
}

export function AwsEmrStreamingRecoveryDiagram() {
  return (
    <ArchitectureFlow caption="Resume a streaming query after replacing an EMR cluster" steps={[
      { title: "Keep the checkpoint in S3", detail: "The checkpoint records source offsets, commit progress and any state required to recover the query." },
      { title: "Start a compatible query on replacement compute", detail: "Use the same checkpoint location and confirm the source still retains the data needed for recovery." },
      { title: "Recover state and validate the sink", detail: "Spark resumes from saved progress. The sink’s commit and retry behavior determines whether repeated processing can duplicate output." },
    ]} />
  );
}

export function AwsRedshiftClusterDiagram() {
  return (
    <ArchitectureFigure caption="Provisioned Redshift cluster with managed storage">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Leader node</p>
        <p className="text-xs leading-5">Accepts SQL, optimizes the plan and coordinates results.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↕</p>
      <ul className="grid grid-cols-2 gap-2 text-center text-xs leading-5">
        {[1, 2].map((node) => (
          <li key={node} className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3">
            <p className="font-bold text-white">Compute node {node}</p>
            <p className="mt-1 rounded bg-neutral-900 p-2">Slices scan, join and aggregate partitions in parallel.</p>
          </li>
        ))}
      </ul>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↕</p>
      <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Redshift managed storage</p>
        <p className="text-xs leading-5">Persists compressed columnar blocks. Compute nodes can cache frequently accessed blocks locally.</p>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsRedshiftQueryDiagram() {
  return (
    <ArchitectureFlow caption="From SQL submission to the final result" steps={[
      { title: "Client submits SQL", detail: "A BI tool or another client sends a query through a supported interface." },
      { title: "Leader node builds the execution plan", detail: "The optimizer uses statistics, data distribution and sort order to choose how to execute the query." },
      { title: "Compute slices run the plan in parallel", detail: "Slices scan and filter blocks, join and aggregate rows, and exchange intermediate data as required." },
      { title: "Redshift combines and returns results", detail: "Distributed operations consolidate intermediate results. The leader coordinates any final processing and returns the result to the client." },
    ]} />
  );
}

export function AwsRedshiftAggregationDiagram() {
  return (
    <ArchitectureFigure caption="Parallel aggregation across four compute nodes">
      <ul className="grid grid-cols-2 gap-2 text-center text-xs leading-5">
        {[1, 2, 3, 4].map((node) => (
          <li key={node} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <p className="font-bold text-white">Node {node}</p>
            <p>250 million rows</p>
            <p>Partial sums by customer</p>
          </li>
        ))}
      </ul>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Combine partial sums</p>
        <p>Exchange intermediate results where needed, then produce one total per customer.</p>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsRedshiftPipelineDiagram() {
  return (
    <ArchitectureFlow caption="Redshift as the analytical serving layer" steps={[
      { title: "Ingest source data", detail: "Capture PostgreSQL or Oracle changes with DMS, consume Kafka events from MSK, and collect API data through a connector." },
      { title: "Land and transform in S3", detail: "AWS Glue or EMR cleans and transforms the shared data." },
      { title: "Serve analytics through Redshift", detail: "Load curated data into the warehouse or query supported S3 datasets externally." },
      { title: "Deliver results to BI tools", detail: "QuickSight, Tableau or Power BI queries the analytical datasets." },
    ]} />
  );
}

export function AwsRedshiftColumnarDiagram() {
  return (
    <ArchitectureFigure caption="What a query reading only amount needs to scan">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
          <p className="font-bold text-white">Row-oriented pages</p>
          <p className="mt-1 font-mono">[id, date, amount] [id, date, amount]</p>
          <p className="mt-2">Each row stores its values together, so a full scan reads pages containing the other fields too.</p>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
          <p className="font-bold text-white">Redshift column blocks</p>
          <p className="mt-1 font-mono">[ids] [dates] <strong className="text-amber-200">[amounts]</strong></p>
          <p className="mt-2">For SUM(amount), the engine can scan the amount blocks and skip the unused columns.</p>
        </div>
      </div>
    </ArchitectureFigure>
  );
}

const zoneMapRanges = ["Jan 01–31", "Feb 01–28", "Mar 01–31", "Apr 01–30", "May 01–31"];

export function AwsRedshiftZoneMapsDiagram() {
  return (
    <ArchitectureFigure caption="Zone maps prune blocks for a March date filter">
      <ol className="grid grid-cols-2 gap-2 text-xs leading-5 sm:grid-cols-3">
        {zoneMapRanges.map((range, index) => (
          <li key={range} className={`rounded-lg border p-2 ${index === 2 ? "border-emerald-400/35 bg-emerald-400/5" : "border-neutral-700 bg-neutral-900"}`}>
            <p className="font-bold text-white">Block {index + 1}</p>
            <p>{range}</p>
            <p className={index === 2 ? "font-bold text-emerald-200" : undefined}>{index === 2 ? "Scan" : "Skip"}</p>
          </li>
        ))}
      </ol>
      <p className="text-xs leading-5">Only block 3 has a recorded date range that overlaps March 1–31. The other four blocks can be skipped in this example.</p>
    </ArchitectureFigure>
  );
}

const redshiftDistributionExamples = [
  { label: "EVEN", placement: "Rows 1, 3 → slice A · Rows 2, 4 → slice B", detail: "Round-robin placement spreads rows across slices independently of key values." },
  { label: "KEY", placement: "Customer 101 → slice A · Customer 102 → slice B", detail: "The key hash places matching values on the same slice. Colocating two tables on their shared join key can reduce redistribution." },
  { label: "ALL", placement: "Complete copy → node A · Complete copy → node B", detail: "Each compute node gets a copy, which can help joins to a small lookup table at the cost of additional storage and loading work." },
] as const;

export function AwsRedshiftDistributionDiagram() {
  return (
    <ArchitectureFigure caption="How EVEN, KEY and ALL place Redshift rows">
      <dl className="grid gap-2 text-xs leading-5">
        {redshiftDistributionExamples.map(({ label, placement, detail }) => (
          <div key={label} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <dt className="font-bold text-white">{label}</dt>
            <dd className="mt-1 rounded bg-neutral-900 p-2 font-mono text-amber-200">{placement}</dd>
            <dd className="mt-1">{detail}</dd>
          </div>
        ))}
      </dl>
    </ArchitectureFigure>
  );
}

export function AwsRedshiftServerlessDiagram() {
  return (
    <ArchitectureFlow caption="Compute and data in a Redshift Serverless deployment" steps={[
      { title: "Workgroup · Compute and access", detail: "Configure RPU settings, networking and security groups. The workgroup serves SQL and scales compute within configured limits." },
      { title: "Namespace · Database objects and security", detail: "The associated namespace contains databases, schemas, users, roles and storage-related settings." },
      { title: "Redshift Managed Storage · Persistent data", detail: "Managed storage retains warehouse data independently of workgroup compute. Storage charges continue when compute is inactive." },
    ]} />
  );
}

export function AwsRedshiftAccessPatternsDiagram() {
  return (
    <ArchitectureFigure caption="Indexed OLTP lookup and distributed OLAP aggregation">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
          <p className="font-bold text-white">PostgreSQL</p>
          <p className="mt-1 font-mono">order_id = 123456 → index → matching row</p>
          <p className="mt-2">An index can locate the one record the application needs.</p>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
          <p className="font-bold text-white">Redshift</p>
          <p className="mt-1 font-mono">Date filter → column scans → grouped revenue</p>
          <p className="mt-2">Slices scan and aggregate the required columns across many qualifying orders.</p>
        </div>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsRedshiftWarehouseLayersDiagram() {
  return (
    <ArchitectureFlow caption="From source systems to Redshift data marts" steps={[
      { title: "Ingest source records", detail: "DMS captures database changes. MSK consumers and API connectors land their records in S3." },
      { title: "Prepare files and load staging", detail: "Glue or EMR can transform source data into Parquet. A parallel COPY loads prepared files into Redshift staging tables." },
      { title: "Validate and publish to the warehouse", detail: "Deduplicate records, apply business rules and use transactional writes to maintain fact and dimension tables." },
      { title: "Serve data marts and BI", detail: "Materialized views and aggregates serve business KPIs to tools such as QuickSight, Power BI and Tableau." },
    ]} />
  );
}

export function AwsRedshiftIncrementalLoadDiagram() {
  return (
    <ArchitectureFlow caption="Publish incremental changes before saving progress" steps={[
      { title: "Read the next set of changes", detail: "Use a CDC position, watermark or source manifest to identify the input window." },
      { title: "Stage, validate and deduplicate", detail: "Prepare the source rows and apply business transformations before modifying the warehouse." },
      { title: "Commit the target changes", detail: "Use an idempotent transaction, such as a MERGE for applicable inserts and updates. Handle deletes according to the source-change logic." },
      { title: "Persist the completed processing boundary", detail: "Save the new state after the commit. If the job retries, use the same input boundary and idempotent writes to avoid duplicate results." },
    ]} />
  );
}

export function AwsRedshiftCopyDiagram() {
  return (
    <ArchitectureFigure caption="One COPY command loads S3 files across compute slices">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">S3 source prefix</p>
        <p>Multiple suitably sized Parquet files are available to load.</p>
      </div>
      <p className="text-center text-neutral-400" aria-hidden="true">↓</p>
      <ul className="grid grid-cols-3 gap-2 text-center text-xs leading-5">
        {[1, 2, 3].map((slice) => (
          <li key={slice} className="rounded-lg border border-amber-400/35 bg-neutral-900 p-2">
            <p className="font-bold text-white">Slice {slice}</p>
            <p>Load assigned input</p>
          </li>
        ))}
      </ul>
      <p className="text-center text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-center font-mono text-xs leading-5 text-white">staging.orders_raw</div>
      <p className="text-xs leading-5">Redshift distributes eligible input across slices. Suitable file sizes help keep the load balanced.</p>
    </ArchitectureFigure>
  );
}

const salesDimensions = [
  { table: "dim_customer", join: "customer_key", attributes: "Customer details and segments" },
  { table: "dim_product", join: "product_key", attributes: "Product names and categories" },
  { table: "dim_date", join: "sale_date → date", attributes: "Calendar periods and reporting dates" },
];

export function AwsRedshiftStarSchemaDiagram() {
  return (
    <ArchitectureFigure caption="Sales fact grain and dimension joins">
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center text-xs leading-5">
        <p className="font-mono font-bold text-white">fact_sales</p>
        <p className="font-semibold">One row per sales transaction line</p>
        <p>Measures include quantity and sales_amount.</p>
      </div>
      <p className="text-center text-neutral-400" aria-hidden="true">↓</p>
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-3">
        {salesDimensions.map(({ table, join, attributes }) => (
          <div key={table} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <dt className="break-words font-mono font-bold text-white">{table}</dt>
            <dd className="break-words font-mono text-amber-200">{join}</dd>
            <dd>{attributes}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">Join facts to dimensions to group sales by customer, product or date while keeping every measure at the same grain.</p>
    </ArchitectureFigure>
  );
}

export function AwsRedshiftStreamingDiagram() {
  return (
    <ArchitectureFlow caption="From a stream to a Redshift materialized view" steps={[
      { title: "Amazon MSK or Kinesis supplies events", detail: "A Redshift external schema provides access to the supported streaming source." },
      { title: "Refresh the streaming materialized view", detail: "Redshift ingests new stream records during refresh. This path can load events directly from the stream." },
      { title: "Validate and serve the data", detail: "Downstream SQL can deduplicate events, apply business rules and publish near-real-time warehouse results." },
    ]} />
  );
}

export function AwsRedshiftZeroEtlDiagram() {
  return (
    <ArchitectureFlow caption="Managed replication and downstream transformations" steps={[
      { title: "Connect a supported operational database", detail: "Configure an eligible zero-ETL integration." },
      { title: "Replicate into a Redshift database", detail: "AWS manages initial synchronization and ongoing replication of supported changes." },
      { title: "Build analytical datasets", detail: "Validate and transform the replicated data into dimensions, facts and data marts." },
    ]} />
  );
}

export function AwsRedshiftBatchReplayDiagram() {
  return (
    <ArchitectureFlow caption="Recovering a committed batch after an external state update fails" steps={[
      { title: "Commit batch B101", detail: "The warehouse has already applied 10,000 incremental records." },
      { title: "The pipeline stops before updating external progress", detail: "B101 can become eligible again because the external state still points to the previous boundary." },
      { title: "Check the warehouse audit and apply retry controls", detail: "An audit record written in the same transaction can identify the committed batch. Sequence-aware writes protect the target if records are replayed." },
    ]} />
  );
}

export function AwsRedshiftScdHistoryDiagram() {
  return (
    <ArchitectureFlow caption="Resolve each sale to the customer version valid on its date" steps={[
      { title: "Before June 1, 2026 · Customer key 1001", detail: "The Delhi version is valid from January 1, 2025 up to, but excluding, June 1, 2026." },
      { title: "On and after June 1, 2026 · Customer key 1002", detail: "Expire the old version and insert the Mumbai version with a new surrogate key." },
      { title: "Join facts using the event timestamp", detail: "A June 1 sale uses 1002. A May sale arriving later still uses 1001." },
    ]} />
  );
}

export function AwsRedshiftLateFactsDiagram() {
  return (
    <ArchitectureFlow caption="Late transactions need both an event date and an ingest boundary" steps={[
      { title: "Event date · November 20", detail: "The transaction belongs in the November 20 reporting period." },
      { title: "Ingestion date · November 26", detail: "CDC or a reliable ingestion watermark detects the new arrival." },
      { title: "Correct the affected reporting period", detail: "Deduplicate, resolve the historical dimension version and refresh the November 20 aggregates." },
    ]} />
  );
}

export function AwsRedshiftQualityPipelineDiagram() {
  return (
    <ArchitectureFlow caption="Validate source data before publishing warehouse results" steps={[
      { title: "Capture and stage batch files or CDC events", detail: "Keep incoming data isolated while validating schema, required columns and business keys." },
      { title: "Resolve dimensions and prepare facts", detail: "Apply SCD rules, choose surrogate keys and check historical dimension references." },
      { title: "Load the warehouse transactionally", detail: "Use the appropriate MERGE, INSERT, UPDATE or DELETE statements." },
      { title: "Reconcile and publish", detail: "Check row counts, financial totals and referential integrity before exposing the updated data marts." },
    ]} />
  );
}

export function AwsRedshiftBulkParallelismDiagram() {
  return (
    <ArchitectureFigure caption="How file layout affects COPY read parallelism">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-xs leading-5">
          <p className="font-bold text-white">One non-splittable file</p>
          <p className="mt-1 rounded bg-neutral-900 p-2 font-mono">orders.csv.gz → one input reader</p>
          <p className="mt-1">The single compressed input limits the read phase.</p>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
          <p className="font-bold text-white">Multiple similarly sized files</p>
          <p className="mt-1 rounded bg-neutral-900 p-2 font-mono">part 1 → slice 1 · part 2 → slice 2 · part 3 → slice 3</p>
          <p className="mt-1">A single COPY can read several pieces concurrently before distributing rows for the target table.</p>
        </div>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsRedshiftDimensionalLayoutsDiagram() {
  return (
    <ArchitectureFigure caption="Direct dimension joins and normalized dimension joins">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
          <p className="font-bold text-white">Star schema</p>
          <p className="mt-1 rounded bg-neutral-900 p-2 font-mono">fact_sales → dim_product</p>
          <p className="mt-1">The product dimension includes category attributes. Customer and date dimensions also join directly to the fact.</p>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
          <p className="font-bold text-white">Snowflake schema</p>
          <p className="mt-1 rounded bg-neutral-900 p-2 font-mono">fact_sales → dim_product → dim_category</p>
          <p className="mt-1">A separate category table centralizes shared attributes and adds a join to category reports.</p>
        </div>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsRedshiftTroubleshootingDiagram() {
  return (
    <ArchitectureFlow caption="Find the cause of a slow Redshift query" steps={[
      { title: "Find the query and separate wait from execution", detail: "Use the query ID and SYS_QUERY_HISTORY to distinguish queue time from execution time." },
      { title: "Inspect the plan and actual execution", detail: "Use EXPLAIN to see planned joins and redistribution. Use SYS_QUERY_DETAIL to inspect actual scanning, skew and spill." },
      { title: "Match the fix to the evidence", detail: "Reduce unnecessary reads and network movement through SQL and table design. Investigate WLM, locks or concurrency when waits dominate." },
      { title: "Benchmark and monitor", detail: "Compare duration, cost and output correctness on representative data and concurrency. Control for result caching and watch for regressions." },
    ]} />
  );
}

export function AwsRedshiftJoinLocalityDiagram() {
  return (
    <ArchitectureFigure caption="Network redistribution versus a colocated join">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-xs leading-5">
          <p className="font-bold text-white">Before · Join rows on different slices</p>
          <p className="mt-1 rounded bg-neutral-900 p-2 font-mono">orders 101 · slice A ↔ network ↔ customers 101 · slice B</p>
          <p className="mt-1">Redshift must move matching rows to a common location before joining them. DS_DIST_BOTH indicates redistribution of both inputs.</p>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
          <p className="font-bold text-white">After · Compatible customer_id distribution keys</p>
          <p className="mt-1 rounded bg-neutral-900 p-2 font-mono">slice A · orders 101 + customers 101</p>
          <p className="mt-1">Matching rows can join locally. DS_DIST_NONE indicates that this join step needs no redistribution.</p>
        </div>
      </div>
      <p className="text-xs leading-5">Check key skew as well as network movement. A colocated join can still be slow if one slice holds a disproportionate share of the data.</p>
    </ArchitectureFigure>
  );
}

type ScanBlock = { range: string; reads: boolean };

function RedshiftBlockComparison({ caption, before, after, explanation }: { caption: string; before: ScanBlock[]; after: ScanBlock[]; explanation: string }) {
  const layouts = [{ label: "Before sorting", blocks: before }, { label: "After sorting", blocks: after }];
  return (
    <ArchitectureFigure caption={caption}>
      <div className="grid gap-2 sm:grid-cols-2">
        {layouts.map(({ label, blocks }) => (
          <div key={label} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs leading-5">
            <p className="font-bold text-white">{label}</p>
            <ol className="mt-2 space-y-1">
              {blocks.map(({ range, reads }, index) => (
                <li key={index} className={`flex flex-wrap justify-between gap-x-2 rounded px-2 py-1 ${reads ? "bg-amber-400/15 text-amber-100" : "bg-neutral-800"}`}>
                  <span>Block {index + 1} · {range}</span><span>{reads ? "Scan" : "Skip"}</span>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
      <p className="text-xs leading-5">{explanation}</p>
    </ArchitectureFigure>
  );
}

export function AwsRedshiftSortPruningDiagram() {
  return <RedshiftBlockComparison
    caption="How a leading date sort key improves March filtering"
    before={Array.from({ length: 5 }, () => ({ range: "Jan–May", reads: true }))}
    after={["January", "February", "March", "April", "May"].map((range) => ({ range, reads: range === "March" }))}
    explanation="Before sorting, all five block ranges overlap March. Organizing rows by date lets zone maps rule out four blocks in this example."
  />;
}

export function AwsRedshiftVacuumSortDiagram() {
  return <RedshiftBlockComparison
    caption="How restoring sort order improves a January filter"
    before={[{ range: "Jan–Dec", reads: true }, { range: "Feb–Oct", reads: false }, { range: "Mar–Nov", reads: false }, { range: "Jan–Sep", reads: true }]}
    after={[{ range: "Jan–Mar", reads: true }, { range: "Apr–Jun", reads: false }, { range: "Jul–Sep", reads: false }, { range: "Oct–Dec", reads: false }]}
    explanation="Only blocks whose minimum and maximum dates overlap January need scanning. In this example, restoring sort order reduces the scan from two blocks to one."
  />;
}

const redshiftQueuePriorities = [["Production dashboards", "Highest"], ["Business reporting", "High"], ["Scheduled ETL", "Normal"], ["Historical backfills", "Low"]] as const;

export function AwsRedshiftWlmDiagram() {
  return (
    <ArchitectureFigure caption="Example priorities for provisioned Automatic WLM">
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        {redshiftQueuePriorities.map(([label, priority]) => (
          <div key={label} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <dt className="font-bold text-white">{label}</dt><dd>{priority} priority</dd>
          </div>
        ))}
      </dl>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <p className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">Redshift WLM schedules competing queries and manages memory and concurrency while respecting configured priorities.</p>
    </ArchitectureFigure>
  );
}

const redshiftSliceLoads = [{ label: "Skewed distribution", rows: [100, 100, 100, 700] }, { label: "Balanced distribution", rows: [250, 250, 250, 250] }];

export function AwsRedshiftSliceSkewDiagram() {
  return (
    <ArchitectureFigure caption="One billion rows distributed across four slices">
      <div className="grid gap-2 sm:grid-cols-2">
        {redshiftSliceLoads.map(({ label, rows }) => (
          <div key={label} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <p className="text-xs font-bold text-white">{label}</p>
            <dl className="mt-2 space-y-1 text-xs leading-5">
              {rows.map((count, index) => (
                <div key={index} className="flex flex-wrap justify-between gap-x-2"><dt>Slice {index + 1}</dt><dd className={count === 700 ? "font-bold text-amber-200" : undefined}>{count}M rows</dd></div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      <p className="text-xs leading-5">A single slice holding 700 million rows can hold up an otherwise parallel step even when the total row count is unchanged.</p>
    </ArchitectureFigure>
  );
}

export function AwsRedshiftDiskSpillDiagram() {
  return (
    <ArchitectureFlow caption="Why intermediate results spill to storage" steps={[
      { title: "A join, sort or aggregation produces intermediate data", detail: "The operation tries to retain its working data in allocated query memory." },
      { title: "The working set exceeds memory", detail: "The engine can write temporary data to local storage and may spill to remote storage where needed." },
      { title: "Extra writes and reads extend execution time", detail: "Use execution-step spill metrics to locate the operation, then reduce its intermediate data or address resource contention." },
    ]} />
  );
}

export function AwsRedshiftQueueTimeDiagram() {
  return (
    <ArchitectureFigure caption="A 120-second query dominated by queue time">
      <div className="flex h-3 overflow-hidden rounded" aria-hidden="true"><span className="w-5/6 bg-amber-400" /><span className="w-1/6 bg-blue-400" /></div>
      <dl className="grid grid-cols-2 gap-2 text-xs leading-5">
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3"><dt className="font-bold text-white">Queue time</dt><dd>100 seconds · 83.3%</dd></div>
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><dt className="font-bold text-white">Execution</dt><dd>20 seconds · 16.7%</dd></div>
      </dl>
      <p className="text-xs leading-5">Investigate workload concurrency and available resources first. A faster execution plan can only shorten the 20-second execution portion in this example.</p>
    </ArchitectureFigure>
  );
}

const redshiftJoinTimings = [["Original query", 40], ["Optimized distribution", 25], ["Filter and column pruning", 15], ["Pre-aggregation", 8], ["Statistics and resource tuning", 5]] as const;

export function AwsRedshiftJoinBenchmarkDiagram() {
  return (
    <ArchitectureFigure caption="Illustrative optimization of a large Redshift join">
      <dl className="space-y-2 text-xs leading-5">
        {redshiftJoinTimings.map(([label, minutes]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="grid grid-cols-[minmax(0,1fr)_3rem] items-center gap-2">
              <span className="rounded bg-neutral-800" aria-hidden="true"><span className="block h-2 rounded bg-blue-400" style={{ width: `${minutes / 40 * 100}%` }} /></span>
              <span className="text-right font-mono text-white">{minutes} min</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">The hypothetical run falls from 40 to 5 minutes, an 87.5% reduction and an 8× speedup.</p>
    </ArchitectureFigure>
  );
}

export function AwsAthenaQueryFlowDiagram() {
  return (
    <ArchitectureFlow caption="How Athena turns SQL into a distributed S3 scan" steps={[
      { title: "Submit SQL to an Athena workgroup", detail: "The workgroup groups requests and can apply query settings and usage controls." },
      { title: "Resolve tables through Glue Data Catalog", detail: "Athena reads definitions such as schemas, partition metadata and S3 locations. S3 retains the underlying records." },
      { title: "Plan and execute the query", detail: "Managed compute workers scan the relevant data, then filter, join or aggregate it in parallel." },
      { title: "Return and store the result", detail: "Athena combines partial results and uses the configured S3 output or supported managed query result storage." },
    ]} />
  );
}

export function AwsAthenaPartitionQueryDiagram() {
  return (
    <ArchitectureFlow caption="Read November transactions and skip October" steps={[
      { title: "Read the external table definition", detail: "The catalog tells Athena where the transactions dataset lives, which format it uses and how year and month are partitioned." },
      { title: "Prune S3 partitions", detail: "The year and month filters select year=2026/month=11. Athena can skip files from month=10." },
      { title: "Project the Parquet columns", detail: "Scan customer_id and amount from the matching files, then sum amounts by customer." },
    ]} />
  );
}

export function AwsAthenaRedshiftWorkloadsDiagram() {
  return (
    <ArchitectureFigure caption="One transaction lake supports two analytics patterns">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Amazon S3 data lake</p>
        <p className="text-xs leading-5">100 TB of historical transaction data</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
          <dt className="font-bold text-white">Athena · Occasional queries</dt>
          <dd>Query historical data in S3 for exploration, ad hoc analysis and data quality checks.</dd>
        </div>
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3">
          <dt className="font-bold text-white">Redshift · Recurring analytics</dt>
          <dd>Serve curated datasets for revenue dashboards, financial reporting, complex KPIs and concurrent BI users.</dd>
        </div>
      </dl>
      <p className="text-xs leading-5">The choice depends on how often each workload runs, how much it scans and what latency or concurrency it must support.</p>
    </ArchitectureFigure>
  );
}

const calendarMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function AwsAthenaMonthPruningDiagram() {
  return (
    <ArchitectureFigure caption="Athena reads March and skips the other months">
      <ul className="grid grid-cols-3 gap-2 text-center text-xs leading-5 sm:grid-cols-4">
        {calendarMonths.map((month) => (
          <li key={month} className={`rounded-lg border p-2 ${month === "Mar" ? "border-emerald-400/35 bg-emerald-400/5" : "border-neutral-700 bg-neutral-900"}`}>
            <p className="font-bold text-white">{month}</p>
            <p>{month === "Mar" ? "Read" : "Skip"}</p>
          </li>
        ))}
      </ul>
      <p className="text-xs leading-5">The year and month predicates select only the March 2026 partition. Choose partition keys that match common query filters.</p>
    </ArchitectureFigure>
  );
}

const athenaScanStages = [
  { label: "Unpartitioned CSV", scanned: "12 TB", cost: 60 },
  { label: "Monthly partition pruning", scanned: "1 TB", cost: 5 },
  { label: "Compressed Parquet", scanned: "250 GB", cost: 1.25 },
  { label: "Column pruning", scanned: "50 GB", cost: 0.25 },
] as const;

export function AwsAthenaScanCostDiagram() {
  return (
    <ArchitectureFigure caption="Illustrative Athena cost as the scan gets smaller">
      <p className="text-xs leading-5">Assumes $5 per TB scanned, uniform monthly data and the stated compression and column sizes.</p>
      <dl className="space-y-2 text-xs leading-5">
        {athenaScanStages.map(({ label, scanned, cost }) => (
          <div key={label} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <dt className="font-bold text-white">{label}</dt>
            <dd className="flex flex-wrap justify-between gap-x-2"><span>{scanned} scanned</span><span className="font-mono text-emerald-200">{currency.format(cost)}</span></dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">Under these assumptions, the scan charge falls from $60.00 to $0.25, a 99.58% reduction.</p>
    </ArchitectureFigure>
  );
}

export function AwsAthenaFederationDiagram() {
  return (
    <ArchitectureFigure caption="One Athena query can read several sources">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Athena SQL engine</p><p>Plan the distributed join and combine results.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↕</p>
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-3">
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3"><dt className="font-bold text-white">Amazon S3</dt><dd>Native access through the data catalog</dd></div>
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3"><dt className="font-bold text-white">PostgreSQL</dt><dd>Access through a configured connector</dd></div>
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3"><dt className="font-bold text-white">DynamoDB</dt><dd>Access through a configured connector</dd></div>
      </dl>
      <p className="text-xs leading-5">In the example, Athena joins orders from S3 to customer records fetched from PostgreSQL.</p>
    </ArchitectureFigure>
  );
}

export function AwsAthenaIcebergUpdateDiagram() {
  return (
    <ArchitectureFlow caption="How Athena updates order 101 using Merge-on-Read" steps={[
      { title: "Keep the original data file", detail: "The file holds order 101 as PENDING and order 102 as COMPLETED." },
      { title: "Write a position delete and a new row", detail: "The delete records the original file path and row position for order 101. A new data file holds order 101 as COMPLETED." },
      { title: "Commit the new Iceberg snapshot", detail: "Readers apply the position delete and return the replacement row. Older retained snapshots can still serve the previous state." },
    ]} />
  );
}

export function AwsAthenaPlanningTimeDiagram() {
  return (
    <ArchitectureFigure caption="A query that spends 75 of 100 seconds planning">
      <p className="text-xs leading-5">Illustrative query scan · 25 GB</p>
      <div className="flex h-3 overflow-hidden rounded" aria-hidden="true"><span className="w-[10%] bg-blue-400" /><span className="w-3/4 bg-amber-400" /><span className="w-[15%] bg-emerald-400" /></div>
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-3">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-2"><dt className="font-bold text-white">Queue</dt><dd>10 seconds</dd></div>
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-2"><dt className="font-bold text-white">Planning</dt><dd>75 seconds</dd></div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-2"><dt className="font-bold text-white">Other time</dt><dd>15 seconds</dd></div>
      </dl>
      <p className="text-xs leading-5">Planning includes metadata work and is part of engine execution time. Check partition metadata and file discovery when it dominates the run.</p>
    </ArchitectureFigure>
  );
}

export function AwsAthenaEngineEcosystemDiagram() {
  return (
    <ArchitectureFigure caption="A shared S3 lake supports processing and multiple SQL engines">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Databases, Kafka, APIs and logs</p><p>EMR Spark handles batch ETL, CDC processing, streaming and data quality.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Amazon S3 data lake</p><p>Parquet and Iceberg datasets registered in Glue Data Catalog</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-3">
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3"><dt className="font-bold text-white">Athena</dt><dd>Ad hoc SQL and validation</dd></div>
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3"><dt className="font-bold text-white">Trino</dt><dd>Customizable distributed SQL</dd></div>
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3"><dt className="font-bold text-white">Redshift</dt><dd>Query externally through Spectrum or use COPY to load curated data for BI.</dd></div>
      </dl>
    </ArchitectureFigure>
  );
}

const kinesisShardExamples = [[1, 4, 7, 10, 13], [2, 5, 8, 11, 14], [3, 6, 9, 12, 15]];

export function AwsKinesisShardsDiagram() {
  return (
    <ArchitectureFigure caption="Kinesis routes producer records to shards">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Applications, IoT devices and CDC producers</p>
        <p>Publish records with a payload and a partition key.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-xs leading-5">
        <p className="text-center font-bold text-white">Kinesis Data Streams</p>
        <p className="text-center">Kinesis maps the partition-key hash to a shard.</p>
        <ul className="mt-2 grid grid-cols-3 gap-2 text-center">
          {kinesisShardExamples.map((events, index) => (
            <li key={index} className="rounded-lg border border-neutral-700 bg-neutral-900 p-2">
              <p className="font-bold text-white">Shard {index + 1}</p>
              <p className="mt-1 break-words font-mono">{events.map((event) => `E${event}`).join(" · ")}</p>
            </li>
          ))}
        </ul>
        <p className="mt-2">Example event IDs show each shard’s own record sequence. Records stay available during retention, so consumers can read and replay independently.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="grid gap-2 text-xs leading-5 sm:grid-cols-3">
        <p className="rounded-lg border border-neutral-700 bg-neutral-900 p-3"><strong className="block text-white">Flink or Spark</strong> Stream processing</p>
        <p className="rounded-lg border border-neutral-700 bg-neutral-900 p-3"><strong className="block text-white">Data Firehose</strong> Managed delivery</p>
        <p className="rounded-lg border border-neutral-700 bg-neutral-900 p-3"><strong className="block text-white">AWS Lambda</strong> Event processing</p>
      </div>
    </ArchitectureFigure>
  );
}

const kinesisProcessingPaths = [
  { title: "Historical data path", steps: ["Data Firehose delivers raw events to S3 Bronze.", "Glue or EMR validates and transforms data in batch.", "Silver and Gold datasets use Parquet or Iceberg for historical analytics."] },
  { title: "Real-time data path", steps: ["Managed Service for Apache Flink consumes the stream.", "Apply event-time logic, deduplication and aggregations.", "Serve results through OpenSearch or DynamoDB for dashboards, alerts and APIs."] },
];

export function AwsKinesisPipelineDiagram() {
  return (
    <ArchitectureFigure caption="One Kinesis stream feeds real-time and historical processing">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Source systems → streaming producers → Kinesis Data Streams</p>
        <p>Applications and CDC connectors publish events. The stream retains them for independent processing and replay.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        {kinesisProcessingPaths.map(({ title, steps }) => (
          <div key={title} className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
            <p className="font-bold text-white">{title}</p>
            <ol className="mt-1 list-decimal space-y-1 pl-4">
              {steps.map((step) => <li key={step}>{step}</li>)}
            </ol>
          </div>
        ))}
      </div>
      <p className="text-xs leading-5"><strong className="text-white">Across both paths.</strong> Use IAM and KMS for access and encryption, CloudWatch for monitoring, and schema validation and quality checks for correctness.</p>
    </ArchitectureFigure>
  );
}

export function AwsDmsCdcDiagram() {
  return (
    <ArchitectureFigure caption="How AWS DMS captures and delivers database changes">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Source database and transaction logs</p>
        <p>DMS reads changes from the source engine’s logs, such as PostgreSQL WAL, MySQL binary logs, Oracle redo logs or SQL Server transaction logs.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-xs leading-5">
        <p className="text-center font-bold text-white">AWS DMS replication instance or DMS Serverless</p>
        <dl className="mt-2 grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-2"><dt className="font-bold text-white">Source endpoint</dt><dd>Connects to the database with the permissions needed to read the selected data and changes.</dd></div>
          <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-2"><dt className="font-bold text-white">Replication task</dt><dd>Runs the selected migration mode, applies table mappings and tracks recovery progress.</dd></div>
          <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-2"><dt className="font-bold text-white">Target endpoint</dt><dd>Connects to the destination and controls its output or apply settings.</dd></div>
        </dl>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <p className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-center text-xs leading-5"><strong className="block text-white">Supported destination</strong> Amazon S3, Amazon Redshift, Kafka or Amazon MSK, or another database.</p>
      <p className="text-xs leading-5">Use VPC connectivity, TLS, IAM, KMS and Secrets Manager to secure replication. Track task health and lag in CloudWatch.</p>
    </ArchitectureFigure>
  );
}

export function AwsDmsFollowUpDiagram({ name }: { name: string }) {
  if (name === "dms-full-load") return <ArchitectureFlow caption="Full load, cached changes, then continuous CDC" steps={[
    { title: "Establish endpoints and CDC progress", detail: "Connect to the supported source and destination and establish the appropriate change-capture starting position." },
    { title: "Copy existing tables while capturing changes", detail: "Full load copies the baseline while changes occurring during the load are captured and buffered." },
    { title: "Apply cached changes", detail: "Apply the captured backlog after the corresponding table's full load completes." },
    { title: "Continue CDC and retain recovery progress", detail: "Deliver new changes continuously and maintain checkpoints for task resumption." },
  ]} />;
  if (name === "dms-log-capture") return <ArchitectureFlow caption="From source transaction logs to incremental target changes" steps={[
    { title: "Database transaction logs record changes", detail: "Log format, database permissions, and CDC prerequisites depend on the source engine." },
    { title: "DMS reads the supported log source", detail: "Capture committed inserts, updates, and deletes using the source-specific mechanism." },
    { title: "Track and deliver incremental changes", detail: "Maintain replication progress and apply changes through the configured target endpoint." },
    { title: "Retain logs for recovery", detail: "The required source history must remain available for the intended resumption position." },
  ]} />;
  if (name === "dms-deployment-modes") return <ArchitectureFigure caption="Three CDC deployment choices with different operating responsibilities">
    <dl className="grid gap-3 sm:grid-cols-3">{[
      ["DMS Standard", "Choose and size replication instances for supported migration and CDC tasks."],
      ["DMS Serverless", "AWS manages capacity within configured limits; verify the supported endpoints and features."],
      ["Debezium", "Run source connectors in Kafka Connect or another supported runtime; manage the deployment and downstream event pipeline."],
    ].map(([title, detail]) => <div key={title} className="min-w-0 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><dt className="text-sm font-bold text-white">{title}</dt><dd className="mt-2 text-xs leading-5">{detail}</dd></div>)}</dl>
    <p className="text-xs leading-5">These are alternative architectures, not consecutive processing stages. Compare source/target compatibility and operational requirements.</p>
  </ArchitectureFigure>;
  if (name === "dms-redshift-apply") return <ArchitectureFlow caption="Example custom staged CDC apply into Redshift" steps={[
    { title: "Stage and deduplicate incoming changes", detail: "Preserve source keys, operation types, and change positions for the batch." },
    { title: "Filter stale changes", detail: "Avoid applying an older source version over a newer target record." },
    { title: "Apply valid deletes", detail: "Use an appropriate DELETE USING step for the validated delete set." },
    { title: "Merge inserts and updates", detail: "Apply the remaining accepted changes with the supported Redshift MERGE syntax." },
    { title: "Commit target changes and batch audit together", detail: "Coordinate publication and replay protection within the intended transaction boundary." },
  ]} />;
  if (name === "dms-latency-comparison") return <ArchitectureFigure caption="Compare source capture delay with end-to-end target delay">
    <dl className="space-y-3">{[
      ["CDCLatencySource", "Observe how far source capture is behind the source changes."],
      ["CDCLatencyTarget", "Observe delay through delivery to the target, including time spent upstream."],
    ].map(([title, detail]) => <div key={title} className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3"><dt className="text-sm font-bold text-white">{title}</dt><dd className="mt-2 text-xs leading-5">{detail}</dd></div>)}</dl>
    <p className="text-xs leading-5">Low source latency with rising target latency suggests investigating target application and buffered work. Do not add the two metrics as independent stage durations; correlate their trends with throughput and resource metrics.</p>
  </ArchitectureFigure>;
  return null;
}

export function AwsDmsIcebergPipelineDiagram() {
  return (
    <ArchitectureFlow caption="From PostgreSQL changes to curated Iceberg tables" steps={[
      { title: "PostgreSQL writes committed changes to WAL", detail: "Configure logical replication and retain enough WAL to cover the load and expected downtime." },
      { title: "AWS DMS runs full load and CDC", detail: "Load the existing rows, capture changes made during the load, then deliver the backlog and new changes." },
      { title: "Amazon S3 Bronze stores raw records", detail: "Keep baseline files and incremental changes identifiable and preserve the keys, operation types and ordering metadata needed for replay." },
      { title: "Glue or EMR Spark prepares the changes", detail: "Validate data, deduplicate repeated events and sequence changes per source key." },
      { title: "Apache Iceberg Silver applies changes", detail: "Commit inserts, updates and deletes transactionally. Use the last applied change position to keep retries from overwriting newer state." },
      { title: "Gold datasets serve analytics", detail: "Build reporting datasets from the curated tables for compatible engines such as Athena, Redshift and Trino." },
    ]} />
  );
}

export function AwsDmsCheckpointRecoveryDiagram() {
  return (
    <ArchitectureFigure caption="How the availability of source logs determines recovery">
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Replication stops</p>
        <p>Find the task’s last recovery checkpoint and check that the source can still supply changes from that position.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3"><dt className="font-bold text-white">Required logs are retained</dt><dd>Resume from saved progress and monitor lag while DMS catches up. Apply repeated changes safely downstream.</dd></div>
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><dt className="font-bold text-white">Required logs are unavailable</dt><dd>Replay a complete archive that covers the gap, then resume from a matching retained position. Otherwise, reload the affected tables to rebuild current state, capture changes during the reload and reconcile the result.</dd></div>
      </dl>
    </ArchitectureFigure>
  );
}

export function AwsStreamingReliabilityDiagram() {
  return (
    <ArchitectureFigure caption="Independent processing and archival paths for an AWS event stream">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Source systems</p>
        <p>Applications, database change capture, IoT and clickstream producers publish events with stable IDs and business keys.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Amazon MSK or Kinesis Data Streams</p>
        <p>Partition the events and retain them so each consumer can resume or replay independently.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
          <p className="font-bold text-white">Real-time processing</p>
          <ol className="mt-1 list-decimal space-y-1 pl-4">
            <li>Flink, Spark, Glue Streaming or Lambda reads the stream, depending on the workload.</li>
            <li>Validate, deduplicate, enrich and aggregate events as needed. Quarantine invalid records for investigation.</li>
            <li>Write results to Iceberg, Redshift, DynamoDB or OpenSearch using a sink that can handle retries safely.</li>
          </ol>
        </div>
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
          <p className="font-bold text-white">Raw event archive</p>
          <ol className="mt-1 list-decimal space-y-1 pl-4">
            <li>Data Firehose or a supported sink connector consumes the stream separately from the processing job.</li>
            <li>Preserve raw events and their ordering metadata in Amazon S3 for audit, reconciliation and longer-term replay.</li>
          </ol>
        </div>
      </div>
      <p className="text-xs leading-5">Persist processing progress with the engine’s checkpoint mechanism. Use Glue Schema Registry for schema compatibility, IAM and KMS for access and encryption, and CloudWatch to monitor the two paths.</p>
    </ArchitectureFigure>
  );
}

export function AwsStreamingWindowTypesDiagram() {
  return (
    <ArchitectureFigure caption="How each window type groups events">
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-3">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
          <dt className="font-bold text-white">Tumbling</dt>
          <dd>Calculate revenue in consecutive five-minute windows, such as 10:00–10:05 and 10:05–10:10.</dd>
        </div>
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3">
          <dt className="font-bold text-white">Sliding</dt>
          <dd>Calculate ten-minute revenue every five minutes. An event at 10:07 belongs to both 10:00–10:10 and 10:05–10:15.</dd>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
          <dt className="font-bold text-white">Session</dt>
          <dd>Group activity for each customer. With a five-minute inactivity gap, clicks at 10:00 and 10:02 share a session. A click at 10:10 starts another.</dd>
        </div>
      </dl>
    </ArchitectureFigure>
  );
}

export function AwsStreamingWatermarkDiagram() {
  return (
    <ArchitectureFigure caption="A ten-minute delay puts the example watermark at 10:20">
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-3">
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
          <dt className="font-bold text-white">10:18 · Late event</dt>
          <dd>An event with this timestamp is behind the watermark and may require reconciliation.</dd>
        </div>
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3">
          <dt className="font-bold text-white">10:20 · Watermark</dt>
          <dd>Stateful operators can finalize eligible results and clean up old state.</dd>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
          <dt className="font-bold text-white">10:30 · Latest event time</dt>
          <dd>Subtract the ten-minute delay from the maximum observed event time in this simplified Spark example.</dd>
        </div>
      </dl>
    </ArchitectureFigure>
  );
}

export function AwsStreamingCheckpointRecoveryDiagram() {
  return (
    <ArchitectureFlow caption="Recovering from a completed streaming checkpoint" steps={[
      { title: "Complete a checkpoint", detail: "An example checkpoint saves state through offset 100 and records 101 as the next offset to read." },
      { title: "Fail while processing later offsets", detail: "The engine restarts with the latest completed checkpoint, which restores the source position and corresponding state together." },
      { title: "Resume at offset 101", detail: "Read retained events from the saved position. A previously attempted output may be replayed, so coordinate sink commits or make writes idempotent." },
    ]} />
  );
}

export function AwsStreamingAtMostOnceDiagram() {
  return (
    <ArchitectureFlow caption="Committing an offset before processing can lose the event" steps={[
      { title: "Read EVT-101 and commit progress", detail: "The consumer marks EVT-101 as consumed before performing the business operation." },
      { title: "Crash before the destination write", detail: "The business effect never reaches the destination, but the offset commit survives." },
      { title: "Restart after EVT-101", detail: "The consumer skips the committed event. This failure sequence produces no business effect for EVT-101." },
    ]} />
  );
}

export function AwsStreamingExactlyOnceDiagram() {
  return (
    <ArchitectureFlow caption="How a pipeline achieves effectively exactly-once business outcomes" steps={[
      { title: "Publish events with stable IDs", detail: "Use producer retries and supported idempotence. Retain events in Kafka or Kinesis so the processor can replay them." },
      { title: "Process events with recoverable state", detail: "Flink or Spark tracks source position and processing state. Stateful deduplication uses the event ID within its retention window." },
      { title: "Protect the destination from retries", detail: "Use a coordinated transaction, conditional write or sequence-aware MERGE. A repeated event has the same observable effect as one write." },
      { title: "Record completed progress", detail: "Coordinate source progress with the sink transaction where supported. With an idempotent sink, advance completed progress after success so a retry can safely repeat the write." },
    ]} />
  );
}

export function AwsStreamingBackpressureDiagram() {
  return (
    <ArchitectureFigure caption="A sustained throughput gap grows the backlog">
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-3">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><dt>Incoming rate</dt><dd className="font-bold text-white">100,000 events/s</dd></div>
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3"><dt>Processing capacity</dt><dd className="font-bold text-white">80,000 events/s</dd></div>
        <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3"><dt>Backlog growth</dt><dd className="font-bold text-white">20,000 events/s</dd></div>
      </dl>
      <p className="text-xs leading-5">At these constant rates, the stream accumulates 12 million pending events in ten minutes.</p>
    </ArchitectureFigure>
  );
}

export function AwsStreamingBoundedJoinDiagram() {
  return (
    <ArchitectureFigure caption="Match orders and payments by key and event time">
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><dt className="font-bold text-white">Orders stream</dt><dd>Order 101 at 10:00. Order 102 at 10:02.</dd></div>
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><dt className="font-bold text-white">Payments stream</dt><dd>Payment 101 at 10:03. Payment 102 at 10:06.</dd></div>
      </dl>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Stateful join on order_id</p>
        <p>Match payments at or after the order time and at most ten minutes later. Watermarks let Spark discard records that can no longer match.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <p className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">Both orders match their payments, after three minutes for order 101 and four minutes for order 102.</p>
    </ArchitectureFigure>
  );
}

const streamingLatencyStages = [
  ["Source and producer", 0.5],
  ["Kafka or Kinesis ingestion", 0.3],
  ["Consumer queue waiting", 0.7],
  ["Stream processing", 1.5],
  ["Destination commit", 1],
  ["Safety margin", 1],
] as const;

export function AwsStreamingLatencyBudgetDiagram() {
  const total = streamingLatencyStages.reduce((sum, [, seconds]) => sum + seconds, 0);

  return (
    <ArchitectureFigure caption={`Illustrative ${total}-second end-to-end latency budget`}>
      <dl className="space-y-2 text-xs leading-5">
        {streamingLatencyStages.map(([stage, seconds]) => (
          <div key={stage}>
            <div className="flex justify-between gap-2"><dt>{stage}</dt><dd>{seconds} s</dd></div>
            <div className="h-2 rounded bg-neutral-800" aria-hidden="true">
              <div className="h-full rounded bg-blue-400" style={{ width: `${seconds / total * 100}%` }} />
            </div>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">This budget is for delivering an individual event’s result. A final event-time window result may wait longer for the watermark to advance.</p>
    </ArchitectureFigure>
  );
}

export function AwsMskClusterDiagram() {
  return (
    <ArchitectureFigure caption="MSK partition leaders and followers across three Availability Zones">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Kafka producers</p>
        <p>Applications, CDC connectors, IoT devices and log sources publish to partition leaders.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-xs leading-5">
        <p className="text-center font-bold text-white">Private VPC · Amazon MSK cluster</p>
        <ul className="mt-2 grid gap-2 sm:grid-cols-3">
          {[1, 2, 3].map((broker) => (
            <li key={broker} className="rounded-lg border border-neutral-700 bg-neutral-900 p-2">
              <p className="font-bold text-white">AZ {broker} · Broker {broker}</p>
              <p className="text-amber-200">Leader for partition {broker}</p>
              <p>Follower for partitions {[1, 2, 3].filter((partition) => partition !== broker).join(" and ")}</p>
            </li>
          ))}
        </ul>
        <p className="mt-2">This example uses three partitions and replication factor 3. Each partition has one leader and two follower replicas.</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <p className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5"><strong className="text-white">Independent consumers.</strong> Spark, Flink, MSK Connect and applications read retained events with their own processing progress.</p>
    </ArchitectureFigure>
  );
}

const mskProductionPaths = [
  { title: "Historical archive", detail: "An MSK Connect sink or Data Firehose delivers raw events to Amazon S3 for replay and retention." },
  { title: "Curated data lake", detail: "Spark Structured Streaming processes events and writes curated Iceberg tables." },
  { title: "Real-time serving", detail: "Apache Flink processes streaming updates and writes serving data to DynamoDB or OpenSearch." },
];

export function AwsMskProductionPipelineDiagram() {
  return (
    <ArchitectureFigure caption="Production MSK platform for CDC and application events">
      <div className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><p className="font-bold text-white">Source databases</p><p>MSK Connect can run supported Debezium connectors for PostgreSQL, MySQL or SQL Server.</p></div>
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><p className="font-bold text-white">Source applications</p><p>Kafka producers publish payment, clickstream and application events.</p></div>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <div className="rounded-lg border border-amber-400/35 bg-amber-400/5 p-3 text-center text-xs leading-5">
        <p className="font-bold text-white">Multi-AZ Amazon MSK</p>
        <p className="font-mono">cdc.orders · cdc.customers · events.payments · events.clickstream</p>
      </div>
      <p className="text-center leading-none text-neutral-400" aria-hidden="true">↓</p>
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-3">
        {mskProductionPaths.map(({ title, detail }) => (
          <div key={title} className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3"><dt className="font-bold text-white">{title}</dt><dd>{detail}</dd></div>
        ))}
      </dl>
      <p className="text-xs leading-5">Use Glue Schema Registry for event compatibility, IAM and TLS for access and transport security, KMS for encryption at rest, and CloudWatch or supported Prometheus monitoring for health and lag.</p>
    </ArchitectureFigure>
  );
}

export function AwsMskDeploymentModesDiagram() {
  return (
    <ArchitectureFigure caption="Who controls broker capacity in each MSK deployment mode?">
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
          <dt className="font-bold text-white">MSK Provisioned</dt>
          <dd>You choose the broker type, size and count. AWS runs the cluster and manages underlying infrastructure. Express brokers also manage storage capacity for you.</dd>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
          <dt className="font-bold text-white">MSK Serverless</dt>
          <dd>Your clients use Kafka APIs. AWS provisions and scales compute and storage within service quotas, while you configure topics, clients and IAM access.</dd>
        </div>
      </dl>
    </ArchitectureFigure>
  );
}

const mskCapacityFields = [
  ["events", "Events per second", 1, 1],
  ["size", "Average event size (KB)", 0.001, "any"],
  ["replicas", "Replication factor", 1, 1],
  ["brokers", "Broker count", 1, 1],
  ["days", "Retention period (days)", 0.01, "any"],
  ["groups", "Independent consumer groups", 0, 1],
  ["compression", "Compression ratio (raw to stored)", 1, "any"],
] as const;

export function AwsMskCapacityEstimator() {
  const [inputs, setInputs] = useState({ events: "100000", size: "1", replicas: "3", brokers: "9", days: "7", groups: "3", compression: "1" });
  const rawIngestion = Number(inputs.events) * Number(inputs.size) / 1000;
  const storedIngestion = rawIngestion / Number(inputs.compression);
  const replicas = Number(inputs.replicas);
  const brokers = Number(inputs.brokers);
  const diskWrites = storedIngestion * replicas;
  const retained = diskWrites * 86400 * Number(inputs.days) / 1_000_000;
  const egress = storedIngestion * (replicas - 1 + Number(inputs.groups));
  const perBroker = retained * 1.3 / brokers;
  const valid = mskCapacityFields.every(([key, , minimum, step]) => {
    const value = Number(inputs[key]);
    return inputs[key] !== "" && value >= minimum && Number.isFinite(value) && (step === "any" || Number.isSafeInteger(value));
  }) && replicas <= brokers && [rawIngestion, retained, diskWrites, egress, perBroker].every(Number.isFinite);

  return (
    <ArchitectureFigure caption="Interactive Kafka capacity estimator">
      <div className="grid gap-3 sm:grid-cols-2">
        {mskCapacityFields.map(([key, label, minimum, step]) => (
          <label key={key} className="flex min-w-0 flex-col gap-1 text-xs leading-5">
            {label}
            <input type="number" min={minimum} step={step} value={inputs[key]} onChange={(event) => setInputs({ ...inputs, [key]: event.target.value })} className="min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400" />
          </label>
        ))}
      </div>
      <div aria-live="polite" className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
        {valid ? (
          <dl className="space-y-1">
            <div><dt>Estimated storage per broker with 30% extra capacity</dt><dd className="break-all text-lg font-bold text-white">{perBroker.toFixed(2)} TB</dd></div>
            <div className="flex justify-between gap-2"><dt>Raw ingestion</dt><dd>{rawIngestion.toFixed(1)} MB/s</dd></div>
            <div className="flex justify-between gap-2"><dt>Replicated storage</dt><dd>{retained.toFixed(2)} TB</dd></div>
            <div className="flex justify-between gap-2"><dt>Aggregate disk writes</dt><dd>{diskWrites.toFixed(1)} MB/s</dd></div>
            <div className="flex justify-between gap-2"><dt>Aggregate broker network egress</dt><dd>{egress.toFixed(1)} MB/s</dd></div>
          </dl>
        ) : <p>Enter valid values for each field. Broker count must be at least the replication factor. Use a compression ratio of 1 for uncompressed data.</p>}
      </div>
      <p className="text-xs leading-5">Uses decimal units, balanced traffic, delete-based retention and consumer groups reading the full stream. Compressed batches determine estimated storage, writes and egress. The estimate excludes protocol overhead, indexes, compaction and failure headroom.</p>
    </ArchitectureFigure>
  );
}

export function AwsMskReplicaAvailabilityDiagram() {
  return (
    <ArchitectureFigure caption="Kafka write availability with acks=all and a minimum ISR of 2">
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-3">
        {[3, 2, 1].map((replicas) => (
          <div key={replicas} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <dt className="font-bold text-white">{replicas} in-sync {replicas === 1 ? "replica" : "replicas"}</dt>
            <dd className={replicas >= 2 ? "text-emerald-200" : "text-amber-200"}>{replicas >= 2 ? "Writes accepted" : "Writes rejected"}</dd>
            <dd>{replicas === 1 ? "The remaining replica is below the minimum ISR." : "All current in-sync replicas acknowledge the write."}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">Assumes an eligible leader is available. A leader failure can briefly interrupt writes while Kafka elects a replacement.</p>
    </ArchitectureFigure>
  );
}

export function AwsMskSchemaRegistryDiagram() {
  return (
    <ArchitectureFlow caption="How Kafka clients use AWS Glue Schema Registry" steps={[
      { title: "A producer serializes the event", detail: "The serializer resolves the schema with Glue Schema Registry. When a new schema version is registered, the registry checks its compatibility." },
      { title: "MSK stores the serialized Kafka record", detail: "The record carries a schema version identifier. Kafka uses the topic and partition to store and deliver it." },
      { title: "A consumer deserializes the event", detail: "The deserializer resolves the version identifier using its cache or the registry, then interprets the payload with that schema." },
    ]} />
  );
}

export function AwsMskDebeziumCdcDiagram() {
  return (
    <ArchitectureFlow caption="PostgreSQL change data capture with Debezium and MSK Connect" steps={[
      { title: "PostgreSQL records source changes", detail: "Inserts, updates and deletes are recorded in the write-ahead log. Logical replication exposes the changes through a replication slot and publication." },
      { title: "Debezium runs on MSK Connect", detail: "The connector takes an initial snapshot when configured, then reads changes from the log and tracks its source offsets." },
      { title: "Amazon MSK retains table change events", detail: "Debezium publishes to topics such as cdc.public.orders and cdc.public.customers. Keying by the source row helps keep related changes together." },
      { title: "Spark or Flink applies the changes", detail: "A streaming consumer handles duplicates, ordering and deletes before applying incremental updates to Iceberg tables or Redshift." },
    ]} />
  );
}

export function AwsMskConsumerLagChart() {
  return (
    <ArchitectureFigure caption="Consumer offset lag by partition">
      <dl className="space-y-2 text-xs leading-5">
        {[1000, 5000, 20000].map((lag, partition) => (
          <div key={partition}>
            <div className="flex justify-between gap-2"><dt>Partition {partition}</dt><dd>{lag.toLocaleString("en-US")}</dd></div>
            <div className="h-2 rounded bg-neutral-800" aria-hidden="true">
              <div className="h-full rounded bg-amber-400" style={{ width: `${lag / 200}%` }} />
            </div>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">Partition 2 accounts for 20,000 of the 26,000 offsets of lag. Check its key distribution, assigned consumer and downstream write latency.</p>
    </ArchitectureFigure>
  );
}

export function AwsMskConsumerRebalanceDiagram() {
  return (
    <ArchitectureFlow caption="How a Kafka consumer group reassigns partitions after a failure" steps={[
      { title: "Three consumers share six partitions", detail: "Consumer 1 owns P0 and P1. Consumer 2 owns P2 and P3. Consumer 3 owns P4 and P5." },
      { title: "Consumer 2 stops participating", detail: "The group detects the failure and rebalances. The surviving consumers take over P2 and P3." },
      { title: "Two consumers resume processing", detail: "In this assignment, consumer 1 owns P0–P2 and consumer 3 owns P3–P5. Each reassigned partition resumes from its committed offset, so uncommitted work can replay." },
    ]} />
  );
}

export function AwsKinesisKeyRoutingDiagram() {
  return (
    <ArchitectureFlow caption="Partition-key hashing and shard record order" steps={[
      { title: "Producers send customer events", detail: "Use a stable customer partition key when events for that customer must stay together." },
      { title: "Kinesis hashes each key", detail: "The MD5 hash is matched to an active shard’s hash-key range. Different keys can map to the same shard." },
      { title: "Shards retain their own ordered records", detail: "For example, shard 1 stores A1–A4, shard 2 stores B1–B4 and shard 3 stores C1–C4. Consumers track progress separately for each shard." },
    ]} />
  );
}

export function AwsKinesisKclDiagram() {
  return (
    <ArchitectureFlow caption="How KCL coordinates six shards across three workers" steps={[
      { title: "Discover shards and acquire leases", detail: "For example, worker 1 holds S1 and S2, worker 2 holds S3 and S4, and worker 3 holds S5 and S6." },
      { title: "Persist leases, checkpoints and coordination metadata", detail: "Workers in the same KCL application coordinate through DynamoDB. Independent applications keep separate state." },
      { title: "Reassign a failed worker’s leases", detail: "Another worker can acquire the affected shards and resume from their last persisted checkpoints." },
    ]} />
  );
}

export function AwsKinesisDuplicateReplayDiagram() {
  return (
    <ArchitectureFlow caption="A consumer retry can process EVT-101 twice" steps={[
      { title: "The first consumer writes EVT-101", detail: "The destination has committed the event, but the consumer stops before updating its checkpoint." },
      { title: "A replacement resumes from saved progress", detail: "EVT-101 is still after the last checkpoint, so it can be read again." },
      { title: "The destination handles the repeated event safely", detail: "Use the business event ID or a sequence-aware idempotent write to keep the final business state correct." },
    ]} />
  );
}

export function AwsKinesisArchiveReplayDiagram() {
  return (
    <ArchitectureFlow caption="Replay events after the stream retention window" steps={[
      { title: "Archive raw events with Data Firehose", detail: "Persist the stream records in S3 along with their event IDs, timestamps and available ordering metadata." },
      { title: "Select the required historical window", detail: "Use Glue, EMR Spark or a replay producer to read the relevant archived events." },
      { title: "Rebuild affected downstream data", detail: "Validate schemas and apply the same idempotency rules used by live processing." },
    ]} />
  );
}

export function AwsFirehoseDeliveryDiagram() {
  return (
    <ArchitectureFlow caption="Managed Firehose delivery from input to destination" steps={[
      { title: "Receive events", detail: "Accept Direct PUT, Kinesis Data Streams or supported MSK sources." },
      { title: "Process and buffer", detail: "Apply source- and destination-specific stages such as deaggregation, Lambda transformation, dynamic partitioning and format conversion." },
      { title: "Deliver batches", detail: "Send data to a configured destination such as S3, Redshift, OpenSearch or Iceberg. Use applicable S3 error or backup locations for failed records." },
    ]} />
  );
}

export function AwsFirehosePartitionsDiagram() {
  return (
    <ArchitectureFlow caption="Dynamic partitioning uses a separate buffer per active key" steps={[
      { title: "Receive mixed-country records", detail: "The example contains three India events, two USA events and two UK events." },
      { title: "Extract the country field", detail: "Use supported inline parsing or a Lambda transformation to group records by country." },
      { title: "Buffer and deliver each group separately", detail: "Deliver objects to country=India/, country=USA/ and country=UK/ according to each partition’s buffering behavior." },
    ]} />
  );
}

export function AwsFirehoseRedshiftDiagram() {
  return (
    <ArchitectureFlow caption="Firehose stages data in S3 before loading Redshift" steps={[
      { title: "Receive and buffer streaming events", detail: "Firehose groups input records for delivery." },
      { title: "Write delivery files to the S3 staging bucket", detail: "The staged files provide the input for the warehouse load." },
      { title: "Run Redshift COPY", detail: "Load the target table from the staged files using Redshift’s parallel bulk-loading path." },
    ]} />
  );
}

const kinesisCapacityFields = [["records", "Incoming records per second"], ["size", "Average record size (KB)"], ["consumers", "Number of consumers"], ["headroom", "Additional capacity headroom (%)"]] as const;

export function AwsKinesisCapacityCalculator() {
  const [inputs, setInputs] = useState({ records: "20000", size: "2", consumers: "3", headroom: "25" });
  const [dedicated, setDedicated] = useState(false);
  const records = Number(inputs.records);
  const consumers = Number(inputs.consumers);
  const incoming = records * Number(inputs.size) / 1000;
  const write = Math.ceil(Math.max(incoming, records / 1000));
  const read = Math.ceil(incoming * (dedicated ? Math.min(consumers, 1) : consumers) / 2);
  const minimum = Math.max(write, read);
  const recommended = Math.ceil(minimum * (1 + Number(inputs.headroom) / 100));
  const valid = kinesisCapacityFields.every(([key]) => inputs[key] !== "" && Number(inputs[key]) >= 0)
    && records > 0 && Number(inputs.size) > 0 && Number.isSafeInteger(records) && Number.isSafeInteger(consumers)
    && Number.isSafeInteger(recommended);

  return (
    <ArchitectureFigure caption="Interactive provisioned shard capacity estimator">
      <div className="grid gap-3 sm:grid-cols-2">
        {kinesisCapacityFields.map(([key, label]) => (
          <label key={key} className="flex min-w-0 flex-col gap-1 text-xs leading-5">
            {label}
            <input type="number" min={0} step={key === "records" || key === "consumers" ? 1 : "any"} value={inputs[key]} onChange={(event) => setInputs({ ...inputs, [key]: event.target.value })} className="min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400" />
          </label>
        ))}
        <label className="flex min-w-0 flex-col gap-1 text-xs leading-5">
          Consumer throughput mode
          <select value={dedicated ? "enhanced" : "shared"} onChange={(event) => setDedicated(event.target.value === "enhanced")} className="min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400">
            <option value="shared">Shared throughput</option>
            <option value="enhanced">Enhanced fan-out</option>
          </select>
        </label>
      </div>
      <div aria-live="polite" className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
        {valid ? <dl className="space-y-1">
          <div><dt>Recommended initial capacity</dt><dd className="text-lg font-bold text-white">{recommended.toLocaleString("en-US")} shards</dd></div>
          <div className="flex justify-between gap-2"><dt>Write requirement</dt><dd>{write.toLocaleString("en-US")}</dd></div>
          <div className="flex justify-between gap-2"><dt>Read requirement</dt><dd>{read.toLocaleString("en-US")}</dd></div>
          <div className="flex justify-between gap-2"><dt>Minimum shard count</dt><dd>{minimum.toLocaleString("en-US")}</dd></div>
          <div className="flex justify-between gap-2"><dt>Incoming throughput</dt><dd>{incoming.toLocaleString("en-US", { maximumFractionDigits: 3 })} MB/s</dd></div>
        </dl> : <p>Enter a positive record rate and size, a whole number of consumers and nonnegative headroom.</p>}
      </div>
      <p className="text-xs leading-5">Assumes decimal units, balanced partition keys, sustained input and consumers reading the full stream. Replay bursts and API quotas can change the required capacity.</p>
    </ArchitectureFigure>
  );
}

export function AwsKinesisHotShardDiagram() {
  return (
    <ArchitectureFigure caption="Shard 3 exceeds its sustained write capacity">
      <dl className="grid grid-cols-2 gap-2 text-xs leading-5">
        {[0.3, 0.4, 1.8, 0.2].map((rate, index) => (
          <div key={index} className={`rounded-lg border p-3 ${rate > 1 ? "border-amber-400/35 bg-amber-400/5" : "border-neutral-700 bg-neutral-900"}`}>
            <dt className="font-bold text-white">Shard {index + 1}</dt><dd>{rate.toFixed(1)} MB/s</dd>
            <dd>{rate > 1 ? "Above 1 MB/s" : "Below 1 MB/s"}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">Aggregate traffic can fit the stream while a single shard throttles writes. Check for a dominant key before adding capacity.</p>
    </ArchitectureFigure>
  );
}

export function AwsKinesisConsumerModesDiagram() {
  return (
    <ArchitectureFigure caption="Three consumers reading the same Kinesis shard">
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3"><dt className="font-bold text-white">Shared throughput</dt><dd>Consumers 1, 2 and 3 poll through GetRecords and share a total of 2 MB/s.</dd></div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3"><dt className="font-bold text-white">Enhanced fan-out</dt><dd>Each registered consumer uses SubscribeToShard and gets up to 2 MB/s of dedicated read throughput.</dd></div>
      </dl>
      <p className="text-xs leading-5">Actual throughput varies with demand. Both options read the same retained records and keep independent consumer progress.</p>
    </ArchitectureFigure>
  );
}

const firehoseBufferFields = [["throughput", "Incoming throughput (MB/s)"], ["size", "Buffer size (MB)"], ["seconds", "Buffer interval (seconds)"]] as const;

export function AwsFirehoseBufferCalculator() {
  const [inputs, setInputs] = useState({ throughput: "2", size: "64", seconds: "60" });
  const throughput = Number(inputs.throughput);
  const sizeTime = Number(inputs.size) / throughput;
  const interval = Number(inputs.seconds);
  const trigger = Math.min(sizeTime, interval);
  const buffered = throughput * trigger;
  const valid = firehoseBufferFields.every(([key]) => inputs[key] !== "" && Number(inputs[key]) > 0) && trigger > 0 && Number.isFinite(buffered);

  return (
    <ArchitectureFigure caption="Interactive Firehose buffering estimator">
      <div className="grid gap-3 sm:grid-cols-2">
        {firehoseBufferFields.map(([key, label]) => (
          <label key={key} className="flex min-w-0 flex-col gap-1 text-xs leading-5">
            {label}
            <input type="number" min={0} step="any" value={inputs[key]} onChange={(event) => setInputs({ ...inputs, [key]: event.target.value })} className="min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400" />
          </label>
        ))}
      </div>
      <div aria-live="polite" className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
        {valid ? <dl className="space-y-1">
          <div className="flex justify-between gap-2"><dt>Estimated trigger time</dt><dd className="font-bold text-white">{trigger.toFixed(1)} sec</dd></div>
          <div className="flex justify-between gap-2"><dt>Estimated buffered data</dt><dd>{buffered.toFixed(1)} MB</dd></div>
          <div className="flex justify-between gap-2"><dt>Triggered by</dt><dd>{sizeTime === interval ? "Both hints" : sizeTime < interval ? "Buffer size" : "Buffer interval"}</dd></div>
        </dl> : <p>Enter positive values for throughput, size and interval.</p>}
      </div>
      <p className="text-xs leading-5">This estimate assumes constant throughput. Actual delivery depends on the destination, supported settings, transformation and internal buffering.</p>
    </ArchitectureFigure>
  );
}

export function AwsGlueJdbcPerformanceDiagram() {
  return (
    <ArchitectureFlow caption="Controlled JDBC extraction into Glue" steps={[
      { title: "Filter and project in the database", detail: "Use an explicit incremental predicate and select the columns needed downstream." },
      { title: "Split the remaining read", detail: "Use a well-distributed partition key. Cap concurrent connections according to database headroom." },
      { title: "Measure end-to-end throughput", detail: "Compare Glue input throughput with source CPU, I/O, active connections and replica lag. Raise parallelism only when the source can sustain it." },
    ]} />
  );
}

const skewDistributions = [
  { label: "Before optimization", values: [70, 10, 10, 10] },
  { label: "After optimization", values: [25, 25, 25, 25] },
];

export function AwsGlueSkewDistributionDiagram() {
  return (
    <ArchitectureFigure caption="Illustrative distribution of 100 GB across four partitions">
      <div className="grid gap-2 sm:grid-cols-2">
        {skewDistributions.map(({ label, values }) => (
          <div key={label} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <p className="text-sm font-bold text-white">{label}</p>
            <ol className="mt-2 space-y-1 text-xs leading-5">
              {values.map((size, index) => (
                <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                  <span className="rounded bg-neutral-800" aria-hidden="true"><span className={`block h-2 rounded ${size === 70 ? "bg-amber-400" : "bg-blue-400"}`} style={{ width: `${size / 70 * 100}%` }} /></span>
                  <span>Partition {index + 1} · {size} GB</span>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
      <p className="text-xs leading-5">Balancing the data reduces the amount of work assigned to the largest partition so it is less likely to hold up the stage.</p>
    </ArchitectureFigure>
  );
}

export function AwsGlueQualityRoutingDiagram() {
  return (
    <ArchitectureFlow caption="Validate Glue output before publication" steps={[
      { title: "Evaluate the configured quality rules", detail: "Check required fields, valid values and duplicates at the appropriate pipeline stage." },
      { title: "Route outcomes by severity", detail: "Block publication for critical violations. Quarantine affected records where safe, notify owners and record lower-severity issues." },
      { title: "Publish and record the result", detail: "Publish validated output only when the quality gates pass. Save metrics and reconciliation results for review." },
    ]} />
  );
}

const glueCostFields = [
  ["originalDpu", "Original DPUs"], ["originalHours", "Original duration (hours)"],
  ["optimizedDpu", "Optimized DPUs"], ["optimizedHours", "Optimized duration (hours)"],
  ["rate", "Price per DPU-hour (USD)"],
] as const;

export function AwsEmrClusterDiagram() {
  return (
    <ArchitectureFigure caption="EMR on EC2 cluster roles and storage">
      <div className="space-y-3 rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
        <div className="rounded-lg border border-blue-400/35 bg-neutral-900 p-3 text-center">
          <p className="text-sm font-bold text-white">Primary node</p>
          <p className="text-xs leading-5">Coordinates the cluster. In this setup it hosts YARN ResourceManager and the HDFS NameNode.</p>
        </div>
        <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↓</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-emerald-400/35 bg-neutral-900 p-3">
            <p className="text-sm font-bold text-white">Core nodes</p>
            <p className="text-xs leading-5">Run distributed tasks and store HDFS blocks through DataNodes.</p>
          </div>
          <div className="rounded-lg border border-amber-400/35 bg-neutral-900 p-3">
            <p className="text-sm font-bold text-white">Optional task nodes</p>
            <p className="text-xs leading-5">Add compute capacity while HDFS blocks stay on the core nodes.</p>
          </div>
        </div>
      </div>
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↕</p>
      <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Amazon S3 · Persistent storage</p>
        <p className="text-xs leading-5">Workers can read and write datasets that persist independently of the cluster.</p>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsEmrYarnExecutionDiagram() {
  return (
    <ArchitectureFlow caption="From Spark submission to distributed execution on YARN" steps={[
      { title: "Submit a Spark application", detail: "Use an EMR step, spark-submit or an orchestrator. Spark requests resources for the application." },
      { title: "YARN allocates containers", detail: "The ResourceManager coordinates allocation. NodeManagers on eligible workers launch and manage containers." },
      { title: "The driver schedules tasks", detail: "The Spark driver plans work in stages and schedules tasks on executors. Executors read, transform and write data in parallel." },
      { title: "Complete the run", detail: "Persist the results in the configured target. Keep the cluster for subsequent workloads or terminate it according to its lifecycle." },
    ]} />
  );
}

export function AwsEmrTransactionPipelineDiagram() {
  return (
    <ArchitectureFlow caption="Example EMR pipeline for 2 TB of daily transaction data" steps={[
      { title: "Ingest source data into S3 Bronze", detail: "Capture PostgreSQL changes with DMS, consume Kafka events from MSK, and ingest API records through a separate connector." },
      { title: "Transform with Spark on EMR", detail: "YARN allocates resources while Spark deduplicates records, joins datasets and computes aggregates." },
      { title: "Merge incremental changes into Iceberg", detail: "Persist Silver and Gold datasets on S3 and use Glue Data Catalog for table metadata." },
      { title: "Serve analytics", detail: "Athena, Redshift or Trino reads compatible datasets independently of the processing cluster." },
    ]} />
  );
}

export function AwsEmrClusterLifecycleDiagram() {
  return (
    <ArchitectureFlow caption="When releases, bootstrap actions, configuration and steps apply" steps={[
      { title: "Select the release and provision instances", detail: "The release determines the bundled framework versions. EMR starts the configured EC2 nodes." },
      { title: "Run bootstrap actions", detail: "Install custom dependencies and prepare the nodes before EMR installs the selected applications." },
      { title: "Install and configure applications", detail: "EMR installs Spark, Hadoop and the selected applications, applying configuration classifications." },
      { title: "Run EMR steps", detail: "Submit processing workloads after startup. Retain or terminate the cluster according to its lifecycle." },
    ]} />
  );
}

export function AwsEmrS3AccessDiagram() {
  return (
    <ArchitectureFlow caption="How Spark reaches S3 from EMR" steps={[
      { title: "Spark plans a read", detail: "Use table metadata or file discovery to identify the input files." },
      { title: "Executors call the configured S3 connector", detail: "S3A, or EMRFS on applicable releases or configurations, translates filesystem requests into S3 API operations." },
      { title: "Amazon S3 serves and stores the objects", detail: "Reads run in parallel. Writes use compatible commit mechanisms. Iceberg can also access S3 directly through S3FileIO." },
    ]} />
  );
}

export function AwsEmrHighAvailabilityDiagram() {
  return (
    <ArchitectureFlow caption="EMR recovery for primary-node loss and AZ loss" steps={[
      { title: "Three primary nodes in one AZ", detail: "Supported management services can fail over to a surviving primary node, and EMR can replace the failed node." },
      { title: "Persist recovery state outside the cluster", detail: "Keep critical data, metadata, job artifacts and checkpoints in durable external services." },
      { title: "Recover in another AZ if needed", detail: "Provision a replacement cluster and resume from saved state after an AZ outage. Application recovery depends on the job and failure mode." },
    ]} />
  );
}

export function AwsEmrYarnModesDiagram() {
  return (
    <ArchitectureFigure caption="Spark driver placement in YARN client and cluster modes">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
          <p className="text-sm font-bold text-white">Client mode</p>
          <p className="mt-1 rounded bg-neutral-900 p-2 text-xs leading-5">Submitting machine · spark-submit and driver</p>
          <p className="py-1 text-center text-neutral-400" aria-hidden="true">↓</p>
          <p className="rounded bg-neutral-900 p-2 text-xs leading-5">YARN cluster · separate ApplicationMaster and executor containers</p>
        </div>
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3">
          <p className="text-sm font-bold text-white">Cluster mode</p>
          <p className="mt-1 rounded bg-neutral-900 p-2 text-xs leading-5">Submitting machine · spark-submit</p>
          <p className="py-1 text-center text-neutral-400" aria-hidden="true">↓</p>
          <p className="rounded bg-neutral-900 p-2 text-xs leading-5">YARN cluster · driver inside the ApplicationMaster, executors in separate containers</p>
        </div>
      </div>
      <p className="text-xs leading-5">YARN allocates executor resources in both modes. The driver schedules Spark tasks from wherever it runs.</p>
    </ArchitectureFigure>
  );
}

const sparkDeploymentModels = [
  { name: "EMR on EC2", scheduler: "YARN resource management", compute: "Primary, core and task nodes on a configured EC2 cluster", control: "Very high", overhead: "High" },
  { name: "EMR Serverless", scheduler: "EMR Serverless application", compute: "Dynamically allocated driver and executor workers", control: "Moderate", overhead: "Low" },
  { name: "EMR on EKS", scheduler: "Kubernetes scheduler", compute: "Driver and executor pods on supported EKS capacity", control: "Very high", overhead: "High" },
  { name: "AWS Glue", scheduler: "Glue job management", compute: "DPU-based Spark workers on AWS-managed infrastructure", control: "Lower", overhead: "Low" },
] as const;

export function AwsEmrDeploymentModelsDiagram() {
  return (
    <ArchitectureFigure caption="Four Spark execution models with shared storage and metadata">
      <ul className="grid gap-2 sm:grid-cols-2">
        {sparkDeploymentModels.map(({ name, scheduler, compute }) => (
          <li key={name} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-center">
            <p className="text-sm font-bold text-white">{name}</p>
            <p className="mt-1 rounded bg-neutral-900 p-2 text-xs leading-5">{scheduler}</p>
            <p className="text-neutral-400" aria-hidden="true">↓</p>
            <p className="rounded bg-neutral-900 p-2 text-xs leading-5">{compute}</p>
          </li>
        ))}
      </ul>
      <p className="text-center text-lg leading-none text-neutral-400" aria-hidden="true">↕</p>
      <div className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-center">
        <p className="text-sm font-bold text-white">Shared data lake</p>
        <p className="text-xs leading-5">Amazon S3 stores the data. Supported integrations use Glue Data Catalog and Iceberg to share table definitions and state.</p>
      </div>
    </ArchitectureFigure>
  );
}

export function AwsEmrControlOverheadDiagram() {
  return (
    <ArchitectureFigure caption="Relative infrastructure control and operating effort">
      <div className="grid gap-2 sm:grid-cols-2">
        {sparkDeploymentModels.map(({ name, control, overhead }) => (
          <div key={name} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <p className="text-sm font-bold text-white">{name}</p>
            <dl className="mt-1 space-y-1 text-xs leading-5">
              <div className="flex flex-wrap justify-between gap-x-2"><dt>Infrastructure control</dt><dd className="font-bold text-amber-200">{control}</dd></div>
              <div className="flex flex-wrap justify-between gap-x-2"><dt>Operational overhead</dt><dd className="font-bold text-blue-200">{overhead}</dd></div>
            </dl>
          </div>
        ))}
      </div>
      <p className="text-xs leading-5">The effort to run EC2 or EKS workloads depends on the infrastructure and expertise your team already has.</p>
    </ArchitectureFigure>
  );
}

export function AwsEmrWarmCapacityDiagram() {
  return (
    <ArchitectureFlow caption="EMR Serverless capacity before, during and after a job" steps={[
      { title: "Before submission · 1 driver and 3 executors ready", detail: "Pre-initialized capacity stays ready while the application is started and can incur idle charges." },
      { title: "During the run · 1 driver and 7 executors", detail: "The job uses warm workers and adds four executors as demand increases, within application limits." },
      { title: "After completion · Back to initial capacity", detail: "Additional workers are released. Pre-initialized workers remain available until the application stops." },
    ]} />
  );
}

export function AwsEmrUtilizationDiagram() {
  return (
    <ArchitectureFigure caption="Daily utilization for twelve 15-minute jobs">
      <dl className="space-y-3 text-xs leading-5">
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
          <dt className="font-bold text-white">Dedicated persistent cluster</dt>
          <dd>24 hours running · 3 hours active · 21 hours idle</dd>
          <dd className="mt-2 h-2 rounded bg-neutral-700" aria-hidden="true"><span className="block h-2 w-[12.5%] rounded bg-blue-400" /></dd>
        </div>
        <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
          <dt className="font-bold text-white">On-demand serverless execution</dt>
          <dd>3 hours of active processing</dd>
          <dd className="mt-2 h-2" aria-hidden="true"><span className="block h-2 w-[12.5%] rounded bg-blue-400" /></dd>
        </div>
      </dl>
      <p className="text-xs leading-5">The example compares active processing with a 24-hour day. Provisioning, shutdown and any warm capacity are outside the illustration.</p>
    </ArchitectureFigure>
  );
}

const migrationChanges = [
  { label: "Usually reusable", detail: "Spark DataFrames, Spark SQL, transformations, joins, aggregates, S3 datasets and compatible Iceberg tables." },
  { label: "Adapt for the target service", detail: "Job submission, resource allocation, runtime settings, dependency packaging, IAM roles, networking and monitoring." },
  { label: "Plan the transition carefully", detail: "Glue DynamicFrames and bookmarks, HDFS dependencies, streaming checkpoints, custom connectors and infrastructure-specific code." },
] as const;

export function AwsEmrMigrationChangesDiagram() {
  return (
    <ArchitectureFigure caption="What to carry forward in a Spark migration">
      <dl className="grid gap-2 text-xs leading-5">
        {migrationChanges.map(({ label, detail }) => (
          <div key={label} className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
            <dt className="font-bold text-white">{label}</dt>
            <dd>{detail}</dd>
          </div>
        ))}
      </dl>
    </ArchitectureFigure>
  );
}

export function AwsEmrMigrationDiagram() {
  return (
    <ArchitectureFlow caption="Validate a Spark workload before switching services" steps={[
      { title: "1. Assess the workload", detail: "Inventory the runtime, dependencies and infrastructure-specific features." },
      { title: "2. Configure the target service", detail: "Set compute capacity, IAM, networking and catalog access." },
      { title: "3. Adapt the application", detail: "Update submission, dependency packaging and processing-state handling." },
      { title: "4. Validate in parallel", detail: "Write to isolated targets and compare counts, checksums and business metrics." },
      { title: "5. Benchmark the new workload", detail: "Compare run time, resource consumption, cost and SLA compliance." },
      { title: "6. Cut over at a defined processing boundary", detail: "Preserve offsets or watermarks and prevent duplicate writes." },
      { title: "7. Monitor before retiring the old infrastructure", detail: "Keep a rollback path until correctness, reliability and cost are validated." },
    ]} />
  );
}

export function AwsEmrScalingLayersDiagram() {
  return (
    <ArchitectureFlow caption="How Spark and EMR scale at different levels" steps={[
      { title: "Spark Dynamic Allocation adjusts executors", detail: "When tasks queue up, Spark can request more executors within its configured limits. It can release idle executors as demand falls." },
      { title: "YARN allocates cluster resources", detail: "YARN places executor containers on eligible workers, subject to available CPU, memory and application queue limits." },
      { title: "EMR Managed Scaling adjusts EC2 capacity", detail: "EMR can add or remove eligible core and task capacity within the cluster policy. This changes the resources available to YARN." },
    ]} />
  );
}

export function AwsEmrExecutorPackingDiagram() {
  return (
    <ArchitectureFigure caption="Theoretical executor allocation on one r6i.4xlarge worker">
      <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3 text-xs leading-5">
        <p className="text-sm font-bold text-white">Worker · 16 vCPUs and 128 GiB</p>
        <p>Reserve 2 vCPUs and 16 GiB for the OS and services, leaving 14 vCPUs and 112 GiB in this example.</p>
        <ol className="mt-2 grid gap-2 sm:grid-cols-3">
          {[1, 2, 3].map((executor) => (
            <li key={executor} className="rounded-lg border border-emerald-400/35 bg-neutral-900 p-2">
              <p className="font-bold text-white">Executor {executor}</p>
              <p>4 cores · 28 GiB heap + 4 GiB overhead</p>
            </li>
          ))}
        </ol>
      </div>
      <p className="text-xs leading-5">Three executors use 12 cores and 96 GiB of the available worker capacity. Validate the actual YARN limits and account for the driver and ApplicationMaster before committing to this layout.</p>
    </ArchitectureFigure>
  );
}

export function AwsEmrSpotInterruptionDiagram() {
  return (
    <ArchitectureFlow caption="Spot interruption from notice to recovery" steps={[
      { title: "EC2 sends an interruption notice", detail: "The usual two-minute window leaves limited time to drain the worker." },
      { title: "Decommission the node where supported", detail: "Stop assigning new work to the affected node. Running work can finish if time permits." },
      { title: "Spark retries unfinished tasks", detail: "Recompute lost partitions or shuffle data as needed. EMR can request replacement capacity, subject to the fleet configuration and availability." },
    ]} />
  );
}

export function AwsEmrWorkingStorageDiagram() {
  return (
    <ArchitectureFlow caption="Estimate working storage from peak retained data" steps={[
      { title: "Measure peak simultaneous use", detail: "15 TB of retained shuffle plus 3 TB of additional spill and temporary data gives an 18 TB peak." },
      { title: "Distribute across 35 workers", detail: "An even split is about 514 GB per worker. Measure the busiest nodes because skew can concentrate disk usage." },
      { title: "Add headroom and benchmark", detail: "Adding 50% gives approximately 771 GB per worker. Start by evaluating about 1 TB of working space per worker, then test disk throughput and headroom." },
    ]} />
  );
}

const emrQueueShares = [
  { name: "Critical production ETL", share: 50, color: "bg-blue-400" },
  { name: "Standard batch ETL", share: 30, color: "bg-emerald-400" },
  { name: "Historical backfills", share: 15, color: "bg-amber-400" },
  { name: "Ad hoc workloads", share: 5, color: "bg-purple-400" },
];

export function AwsEmrQueueAllocationDiagram() {
  return (
    <ArchitectureFigure caption="Illustrative YARN queue allocation across 400 vCores">
      <div className="flex h-3 overflow-hidden rounded" aria-hidden="true">
        {emrQueueShares.map(({ name, share, color }) => <span key={name} className={color} style={{ width: `${share}%` }} />)}
      </div>
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        {emrQueueShares.map(({ name, share, color }) => (
          <div key={name} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <dt className="font-bold text-white"><span aria-hidden="true" className={`mr-2 inline-block h-2 w-2 rounded-full ${color}`} />{name}</dt>
            <dd>{share}% · {share * 4} vCores</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">The shares illustrate a queue policy. Actual access also depends on configured resource limits, memory and borrowing.</p>
    </ArchitectureFigure>
  );
}

const emrSlaScenarios = [
  { label: "Underprovisioned cluster", workers: 20, hours: 5 },
  { label: "Baseline cluster", workers: 50, hours: 2 },
  { label: "Overprovisioned cluster", workers: 100, hours: 1.5 },
  { label: "Optimized cluster", workers: 35, hours: 1.5 },
];

export function AwsEmrSlaCostDiagram() {
  return (
    <ArchitectureFigure caption="Worker instance-hours for a two-hour SLA">
      <dl className="space-y-2 text-xs leading-5">
        {emrSlaScenarios.map(({ label, workers, hours }) => (
          <div key={label} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <dt className="text-sm font-bold text-white">{label}</dt>
            <dd>{workers} workers × {hours} hours · {hours <= 2 ? "SLA met" : "SLA missed"}</dd>
            <dd className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
              <span className="rounded bg-neutral-800" aria-hidden="true"><span className={`block h-2 rounded ${hours <= 2 ? "bg-blue-400" : "bg-amber-400"}`} style={{ width: `${workers * hours / 150 * 100}%` }} /></span>
              <span className="font-mono font-bold text-white">{workers * hours} instance-hours</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">In this illustration, the optimized run finishes 25% sooner and uses 47.5% fewer worker instance-hours than the baseline. The comparison assumes identical worker types and excludes primary nodes and other charges.</p>
    </ArchitectureFigure>
  );
}

const emrSizingScenarios = [
  { label: "Original cluster", workers: 50, hours: 4 },
  { label: "Larger cluster", workers: 100, hours: 2 },
  { label: "Optimized workload", workers: 40, hours: 2 },
];

export function AwsEmrInstanceHoursChart() {
  const baseline = emrSizingScenarios[0].workers * emrSizingScenarios[0].hours;

  return (
    <ArchitectureFigure caption="Worker instance-hours before and after optimization">
      <p className="text-xs leading-5">Illustrative comparison using the same worker instance type. The example measures worker capacity only.</p>
      <dl className="space-y-2 text-xs leading-5">
        {emrSizingScenarios.map(({ label, workers, hours }) => (
          <div key={label} className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
            <dt className="text-sm font-bold text-white">{label}</dt>
            <dd>{workers} workers × {hours} hours</dd>
            <dd className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
              <span className="rounded bg-neutral-800" aria-hidden="true"><span className="block h-2 rounded bg-blue-400" style={{ width: `${workers * hours / baseline * 100}%` }} /></span>
              <span className="font-mono font-bold text-white">{workers * hours} instance-hours</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5">In this example, the optimized workload finishes <strong className="text-white">50% sooner</strong> and uses <strong className="text-white">60% fewer instance-hours</strong> than the original.</p>
    </ArchitectureFigure>
  );
}

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const percent = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function AwsGlueCostCalculator() {
  const [inputs, setInputs] = useState({ originalDpu: "40", originalHours: "3", optimizedDpu: "30", optimizedHours: "1", rate: "0.44" });
  const originalDpuHours = Number(inputs.originalDpu) * Number(inputs.originalHours);
  const optimizedDpuHours = Number(inputs.optimizedDpu) * Number(inputs.optimizedHours);
  const originalCost = originalDpuHours * Number(inputs.rate);
  const optimizedCost = optimizedDpuHours * Number(inputs.rate);
  const savings = originalCost - optimizedCost;
  const valid = glueCostFields.every(([key]) => inputs[key] !== "" && Number(inputs[key]) > 0)
    && originalCost > 0 && optimizedCost > 0 && Number.isFinite(originalCost) && Number.isFinite(optimizedCost) && Number.isFinite(savings * 30);
  const results = [
    ["Original run", `${currency.format(originalCost)} · ${originalDpuHours.toFixed(2)} DPU-hours`],
    ["Optimized run", `${currency.format(optimizedCost)} · ${optimizedDpuHours.toFixed(2)} DPU-hours`],
    ["Compute cost savings", currency.format(savings)],
    ["Cost reduction", percent.format(savings / originalCost)],
    ["Execution time reduction", percent.format(1 - Number(inputs.optimizedHours) / Number(inputs.originalHours))],
    ["Monthly savings (30 runs)", currency.format(savings * 30)],
  ];

  return (
    <ArchitectureFigure caption="Compare fixed-capacity Glue run costs">
      <p className="text-xs leading-5">The default rate is illustrative. Enter the rate you want to compare.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {glueCostFields.map(([key, label]) => (
          <label key={key} className="flex min-w-0 flex-col gap-1 text-xs leading-5">
            {label}
            <input type="number" min={0} step="any" value={inputs[key]} onChange={(event) => setInputs({ ...inputs, [key]: event.target.value })} className="min-w-0 rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400" />
          </label>
        ))}
      </div>
      <div aria-live="polite" className="rounded-lg border border-emerald-400/35 bg-emerald-400/5 p-3 text-xs leading-5">
        {valid ? (
          <dl className="space-y-1">
            {results.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-2"><dt>{label}</dt><dd className="font-bold text-white">{value}</dd></div>)}
          </dl>
        ) : <p>Enter positive values for capacity, duration and the hourly rate.</p>}
      </div>
    </ArchitectureFigure>
  );
}

export function AwsTablePublishDiagram() {
  return (
    <ArchitectureFlow caption="Staged files and atomic table publication" steps={[
      { title: "Spark writes replacement Parquet files", detail: "A failed overwrite can leave 60 new files and 40 old files if readers discover files directly." },
      { title: "The table format stages changes", detail: "Iceberg, Hudi and Delta Lake track the intended file set in table metadata or a transaction log." },
      { title: "Publish only the committed table state", detail: "If the write fails before commit, readers continue using the previous committed state. A successful commit publishes the new file set." },
    ]} />
  );
}

export function AwsIcebergMetadataDiagram() {
  return (
    <ArchitectureFlow caption="How Iceberg resolves a snapshot to files" steps={[
      { title: "Glue Data Catalog", detail: "Resolve the table identifier to the current metadata file." },
      { title: "Table metadata and snapshot", detail: "Read the schema and partition specifications, then select a committed snapshot." },
      { title: "Manifest list → manifest files", detail: "Find the manifests for that snapshot and use summaries and file statistics to prune the scan." },
      { title: "Data and delete files", detail: "Read the required data files and apply the applicable deletes. Retained snapshots can share unchanged files." },
    ]} />
  );
}

export function AwsIcebergConcurrencyDiagram() {
  return (
    <ArchitectureFlow caption="Two writers start from the same snapshot" steps={[
      { title: "Writers A and B read snapshot S1", detail: "Each stages its own changes without locking the entire table during processing." },
      { title: "Writer A publishes snapshot S2", detail: "A succeeds in updating the table’s metadata pointer." },
      { title: "Writer B refreshes and validates", detail: "B can retry if its changes remain compatible with S2. An overlapping update or delete can require reprocessing." },
    ]} />
  );
}

export function AwsIcebergCowDiagram() {
  return (
    <ArchitectureFlow caption="Copy-on-Write for order 102" steps={[
      { title: "Original Parquet file", detail: "Order 101 = 500, order 102 = 800, order 103 = 300." },
      { title: "Rewrite the affected file", detail: "The replacement contains order 101 = 500, order 102 = 1,200 and order 103 = 300." },
      { title: "Commit a new snapshot", detail: "New readers use the replacement file. A retained older snapshot can still reference the original." },
    ]} />
  );
}

export function AwsIcebergMorDiagram() {
  return (
    <ArchitectureFlow caption="Merge-on-Read for order 102" steps={[
      { title: "Keep the original data file", detail: "Order 101 = 500, order 102 = 800, order 103 = 300." },
      { title: "Commit a delete and a replacement", detail: "Record a delete for the old row and write order 102 = 1,200 to a new data file." },
      { title: "Combine files when reading", detail: "Apply the delete to the old row and include the replacement. The logical result is 101 = 500, 102 = 1,200 and 103 = 300." },
    ]} />
  );
}

export function AwsIcebergPartitionEvolutionDiagram() {
  return (
    <ArchitectureFlow caption="Monthly and daily files in the same Iceberg table" steps={[
      { title: "Older files keep the monthly specification", detail: "Existing August, September and October files stay in their original layout." },
      { title: "Update the partition specification", detail: "Replace the monthly transform with a daily transform in table metadata." },
      { title: "New files use daily partitions", detail: "November writes can use daily partitions. Readers apply the correct partition specification to each file." },
    ]} />
  );
}

export function AwsIcebergIntegrationsDiagram() {
  return (
    <ArchitectureFlow caption="How AWS engines share an Iceberg table" steps={[
      { title: "EMR Spark writes and maintains the table", detail: "Spark performs MERGE operations and maintenance, writing immutable files to S3." },
      { title: "S3 stores files and Glue Data Catalog tracks the table", detail: "The catalog points to the current metadata. Iceberg metadata describes the snapshots and their files." },
      { title: "Athena and Redshift query committed data", detail: "Readers resolve the same table in the catalog, subject to engine compatibility and configured Lake Formation permissions." },
    ]} />
  );
}

export function AwsGlueOverviewDiagram() {
  return (
    <ArchitectureFlow caption="AWS Glue architecture for Spark ETL" steps={[
      { title: "Control plane · Start and configure", detail: "A schedule, event or workflow starts a configured Glue job. The definition specifies the script, runtime, workers and execution role." },
      { title: "Compute plane · Read and transform", detail: "Glue provisions a managed Spark runtime. The job reads source data using its configured connectors, applies transformations and writes to the target." },
      { title: "Storage and metadata · Persist independently", detail: "The target stores business data. The optional Glue Data Catalog stores schemas, partitions and locations, which can be registered directly or discovered by crawlers." },
      { title: "Monitoring · Track the run", detail: "Glue job metrics and CloudWatch logs help operators monitor progress and diagnose failures." },
    ]} />
  );
}

export function AwsGlueJobExecutionDiagram() {
  return (
    <ArchitectureFlow caption="What happens during a Glue Spark job run" steps={[
      { title: "Glue provisions the configured capacity", detail: "AWS allocates resources and initializes the managed Spark runtime for the job." },
      { title: "The Spark driver coordinates the job", detail: "The driver builds the execution plan and schedules tasks across executors." },
      { title: "Executors process data in parallel", detail: "Executors run tasks on assigned partitions and write the results as configured by the job." },
      { title: "Glue publishes run results and releases resources", detail: "Operators can inspect run status, logs and metrics after execution." },
    ]} />
  );
}

export function AwsGluePostgresEtlDiagram() {
  return (
    <ArchitectureFlow caption="PostgreSQL transactions to S3 analytics" steps={[
      { title: "Connect to PostgreSQL RDS", detail: "Use a Glue JDBC connection with the appropriate VPC networking and access permissions." },
      { title: "Transform with Glue Spark", detail: "Clean records, deduplicate them, join related datasets and apply business rules." },
      { title: "Write to S3", detail: "Persist analytical data in Parquet files or in an Iceberg table backed by files in S3." },
      { title: "Register and query", detail: "Glue Data Catalog records table metadata. Athena and supported Redshift integrations can query the datasets for reporting." },
    ]} />
  );
}

export function AwsGlueWorkflowDiagram() {
  return (
    <ArchitectureFlow caption="Example Glue workflow from discovery to quality validation" steps={[
      { title: "A trigger starts the workflow", detail: "Start from a schedule, an on-demand request or a supported EventBridge event." },
      { title: "Discover or register metadata", detail: "An optional crawler inspects the source and updates the Data Catalog. A workflow can use table definitions registered ahead of time." },
      { title: "Run the ETL job", detail: "The job uses its connection configuration to reach the source, then writes the transformed result." },
      { title: "Run dependent validation", detail: "A conditional trigger can start a data quality job after the ETL job succeeds. The workflow tracks the related runs." },
    ]} />
  );
}

export function AwsGlueWorkerSizingDiagram() {
  return (
    <ArchitectureFlow caption="Two ways to allocate 20 DPUs" steps={[
      { title: "Scale out · 20 G.1X workers", detail: "More workers can run more tasks concurrently when the input has enough partitions." },
      { title: "Scale up · 10 G.2X workers", detail: "Fewer, larger workers give each worker more memory and CPU for demanding tasks." },
      { title: "Choose based on the bottleneck", detail: "Benchmark the same workload and compare task parallelism, memory pressure and spill." },
    ]} />
  );
}

export function AwsGlueAutoScalingDiagram() {
  return (
    <ArchitectureFlow caption="Conceptual executor scaling with a 20-worker maximum" steps={[
      { title: "Initialize the job", detail: "Glue starts with the capacity needed to begin processing." },
      { title: "Pending tasks increase", detail: "Glue adds executor workers when useful, within the configured maximum of 20 workers." },
      { title: "Demand falls", detail: "Glue can remove unneeded executors. The worker type remains fixed for the run." },
      { title: "The job finishes", detail: "Glue releases the remaining resources. The example shows behavior conceptually rather than measuring a specific run." },
    ]} />
  );
}

export function AwsGlueFramesDiagram() {
  return (
    <ArchitectureFlow caption="From inconsistent input to a typed Spark DataFrame" steps={[
      { title: "Read records into a DynamicFrame", detail: "The source amount field can contain numbers, strings or nulls." },
      { title: "Resolve the amount field", detail: "Use resolveChoice to cast the supported values to a consistent type and validate the result." },
      { title: "Convert to a DataFrame", detail: "Use toDF to run Spark SQL, joins and aggregations against a defined schema. Convert back with fromDF when a Glue-specific sink or transform needs a DynamicFrame." },
    ]} />
  );
}

export function AwsGlueCatalogCrawlerDiagram() {
  return (
    <ArchitectureFlow caption="From source discovery to shared metadata" steps={[
      { title: "S3 or another supported source", detail: "The source retains the business records. A crawler uses its role and connection settings to inspect the data." },
      { title: "Glue crawler discovers structure", detail: "Classifiers identify the source format. The crawler infers schemas, groups compatible datasets, and detects supported partitions." },
      { title: "Glue Data Catalog stores the definitions", detail: "The crawler creates or updates table and partition metadata according to its policy. Teams can also register definitions explicitly." },
      { title: "Query engines reuse the catalog", detail: "Athena, Spark on EMR, and other compatible engines use those definitions to find and interpret data at its original location." },
    ]} />
  );
}

export function AwsGlueCatalogQueryDiagram() {
  return (
    <ArchitectureFlow caption="How Athena finds the November 26 orders" steps={[
      { title: "Resolve sales.orders", detail: "Athena reads the table schema, file format, and partition metadata from Glue Data Catalog." },
      { title: "Match the date filters", detail: "The year, month, and day predicates select the November 26 partition. Athena can skip the November 25 files." },
      { title: "Read the selected Parquet files from S3", detail: "Athena groups the data by customer and sums the order amounts. The crawler can be stopped because the metadata is already registered." },
    ]} />
  );
}

export function AwsGlueSchemaEvolutionDiagram() {
  return (
    <ArchitectureFlow caption="From a source schema change to a validated table definition" steps={[
      { title: "A new file adds discount", detail: "A crawler may detect the field. The historical S3 objects still have the original schema." },
      { title: "Validate the change against the contract", detail: "A nullable column may be compatible. Incompatible types need explicit transformation or quarantine before publication." },
      { title: "Update the authoritative metadata", detail: "Apply the approved catalog change for a conventional table. Use the table format’s schema evolution for Iceberg." },
    ]} />
  );
}

export function AwsGluePartitionLookupDiagram() {
  return (
    <ArchitectureFigure caption="Three paths from a query filter to S3 partitions">
      <dl className="grid gap-2 sm:grid-cols-3 text-xs leading-5">
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
          <dt className="font-bold text-white">Conventional lookup</dt>
          <dd>Retrieve registered partition metadata and filter it. A large catalog can add query planning overhead.</dd>
        </div>
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
          <dt className="font-bold text-white">Indexed lookup</dt>
          <dd>An applicable index on registered keys, such as country, year, month and day, lets Glue narrow the metadata returned.</dd>
        </div>
        <div className="rounded-lg border border-blue-400/35 bg-blue-400/5 p-3">
          <dt className="font-bold text-white">Projected lookup in Athena</dt>
          <dd>Athena computes candidate paths from the configured date range and location template. A sparse layout can produce empty candidates.</dd>
        </div>
      </dl>
    </ArchitectureFigure>
  );
}

export function AwsGlueCatalogIntegrationDiagram() {
  return (
    <ArchitectureFlow caption="One catalog definition shared by multiple engines" steps={[
      { title: "S3 stores the dataset", detail: "The producer keeps the objects in the data lake." },
      { title: "Glue Data Catalog registers sales.orders", detail: "The catalog records schema, file format, location and applicable partition metadata." },
      { title: "Spark, Athena and Redshift resolve the same definition", detail: "Spark uses its configured metastore or Iceberg catalog. Athena uses the registered table, and Redshift can reference it through an external schema." },
    ]} />
  );
}

export function AwsGlueCatalogCrossAccountDiagram() {
  return (
    <ArchitectureFlow caption="Governed sharing from a producer to consumer accounts" steps={[
      { title: "Producer account owns S3 and catalog tables", detail: "Register the applicable S3 location with Lake Formation and grant the approved database or table permissions." },
      { title: "Share resources through AWS RAM where applicable", detail: "Lake Formation grants access to the shared resource. The consumer creates resource links where its query engine requires them." },
      { title: "Consumer workloads query the shared dataset", detail: "Authorize the consumer role and the governed data path, including KMS access where required. The underlying data remains in the producer account." },
    ]} />
  );
}
