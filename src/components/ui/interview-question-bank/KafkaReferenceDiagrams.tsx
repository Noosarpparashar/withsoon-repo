import KafkaBatchingSimulator from "./KafkaBatchingSimulator";
import KafkaMonitoringDiagram, { KAFKA_MONITORING_DIAGRAM_NAMES } from "./KafkaMonitoringDiagrams";
import KafkaBrokerRestartDiagram, { KAFKA_BROKER_RESTART_DIAGRAM_NAMES } from "./KafkaBrokerRestartDiagrams";
import KafkaDiskGrowthDiagram, { KAFKA_DISK_GROWTH_DIAGRAM_NAMES } from "./KafkaDiskGrowthDiagrams";
import SparkKafkaRestartDiagram, { SPARK_KAFKA_RESTART_DIAGRAM_NAMES } from "./SparkKafkaRestartDiagrams";
import KafkaExactlyOnceDuplicateDiagram, { KAFKA_EXACTLY_ONCE_DUPLICATE_DIAGRAM_NAMES } from "./KafkaExactlyOnceDuplicateDiagrams";
import KafkaDuplicateRecordDiagram, { KAFKA_DUPLICATE_RECORD_DIAGRAM_NAMES } from "./KafkaDuplicateRecordDiagrams";
import KafkaPartitionLagDiagram, { KAFKA_PARTITION_LAG_DIAGRAM_NAMES } from "./KafkaPartitionLagDiagrams";
import KafkaMissingRecordDiagram, { KAFKA_MISSING_RECORD_DIAGRAM_NAMES } from "./KafkaMissingRecordDiagrams";
import KafkaGigabytePipelineDiagram, { KAFKA_GIGABYTE_PIPELINE_DIAGRAM_NAMES } from "./KafkaGigabytePipelineDiagrams";
import KafkaPartitionFactorDiagram, { KAFKA_PARTITION_FACTOR_DIAGRAM_NAMES } from "./KafkaPartitionFactorDiagrams";
import KafkaPartitionCountDiagram, { KAFKA_PARTITION_COUNT_DIAGRAM_NAMES } from "./KafkaPartitionCountDiagrams";
import KafkaPeakSizingDiagram, { KAFKA_PEAK_SIZING_DIAGRAM_NAMES } from "./KafkaPeakSizingDiagrams";
import KafkaMillionEventsDiagram, { KAFKA_MILLION_EVENTS_DIAGRAM_NAMES } from "./KafkaMillionEventsDiagrams";
import StreamEngineComparisonDiagram, { STREAM_ENGINE_COMPARISON_DIAGRAM_NAMES } from "./StreamEngineComparisonDiagrams";
import KafkaPulsarComparisonDiagram, { KAFKA_PULSAR_COMPARISON_DIAGRAM_NAMES } from "./KafkaPulsarComparisonDiagrams";
import KafkaTenancyDiagram, { KAFKA_TENANCY_DIAGRAM_NAMES } from "./KafkaTenancyDiagrams";
import KafkaSecurityDiagram, { KAFKA_SECURITY_DIAGRAM_NAMES } from "./KafkaSecurityDiagrams";
import KafkaBackpressureDiagram, { KAFKA_BACKPRESSURE_DIAGRAM_NAMES } from "./KafkaBackpressureDiagrams";
import KafkaReplayDiagram, { KAFKA_REPLAY_DIAGRAM_NAMES } from "./KafkaReplayDiagrams";
import KafkaDataLossDiagram, { KAFKA_DATA_LOSS_DIAGRAM_NAMES } from "./KafkaDataLossDiagrams";
import KafkaCompatibilityModeDiagram, { KAFKA_COMPATIBILITY_MODE_DIAGRAM_NAMES } from "./KafkaCompatibilityModeDiagrams";
import KafkaOlderConsumerDiagram, { KAFKA_OLDER_CONSUMER_DIAGRAM_NAMES } from "./KafkaOlderConsumerDiagrams";
import KafkaSchemaTypeChangeDiagram, { KAFKA_SCHEMA_TYPE_CHANGE_DIAGRAM_NAMES } from "./KafkaSchemaTypeChangeDiagrams";
import KafkaSchemaRemovalDiagram, { KAFKA_SCHEMA_REMOVAL_DIAGRAM_NAMES } from "./KafkaSchemaRemovalDiagrams";
import KafkaSchemaEvolutionDiagram, { KAFKA_SCHEMA_EVOLUTION_DIAGRAM_NAMES } from "./KafkaSchemaEvolutionDiagrams";
import KafkaIdempotentProducerDiagram, { KAFKA_IDEMPOTENT_PRODUCER_DIAGRAM_NAMES } from "./KafkaIdempotentProducerDiagrams";
import KafkaGlobalOrderingDiagram, { KAFKA_GLOBAL_ORDERING_DIAGRAM_NAMES } from "./KafkaGlobalOrderingDiagrams";
import KafkaRelatedKeyDiagram, { KAFKA_RELATED_KEY_DIAGRAM_NAMES } from "./KafkaRelatedKeyDiagrams";
import KafkaOrderingDiagram, { KAFKA_ORDERING_DIAGRAM_NAMES } from "./KafkaOrderingDiagrams";
import KafkaTopicGroupCapacityDiagram, { KAFKA_TOPIC_GROUP_CAPACITY_DIAGRAM_NAMES } from "./KafkaTopicGroupCapacityDiagrams";
import KafkaIndependentGroupsDiagram, { KAFKA_INDEPENDENT_GROUPS_DIAGRAM_NAMES } from "./KafkaIndependentGroupsDiagrams";
import KafkaMultiTopicDiagram, { KAFKA_MULTI_TOPIC_DIAGRAM_NAMES } from "./KafkaMultiTopicDiagrams";
import KafkaPublishSubscribeDiagram, { KAFKA_PUBLISH_SUBSCRIBE_DIAGRAM_NAMES } from "./KafkaPublishSubscribeDiagrams";
import KafkaConsumerParallelismDiagram, { KAFKA_CONSUMER_PARALLELISM_DIAGRAM_NAMES } from "./KafkaConsumerParallelismDiagrams";
import KafkaMessagingComparisonDiagram, { KAFKA_MESSAGING_COMPARISON_DIAGRAM_NAMES } from "./KafkaMessagingComparisonDiagrams";
import KafkaRetentionDiagram, { KAFKA_RETENTION_DIAGRAM_NAMES } from "./KafkaRetentionDiagrams";
import KafkaKraftResponsibilitiesDiagram, { KAFKA_KRAFT_RESPONSIBILITIES_DIAGRAM_NAMES } from "./KafkaKraftResponsibilitiesDiagrams";
import KafkaKraftChangesDiagram, { KAFKA_KRAFT_CHANGES_DIAGRAM_NAMES } from "./KafkaKraftChangesDiagrams";
import KafkaKraftDiagram, { KAFKA_KRAFT_DIAGRAM_NAMES } from "./KafkaKraftDiagrams";
import KafkaCoordinationRolesDiagram, { KAFKA_COORDINATION_ROLES_DIAGRAM_NAMES } from "./KafkaCoordinationRolesDiagrams";
import KafkaHistoricalCoordinationDiagram, { KAFKA_HISTORICAL_COORDINATION_DIAGRAM_NAMES } from "./KafkaHistoricalCoordinationDiagrams";
import KafkaZooKeeperDiagram, { KAFKA_ZOOKEEPER_DIAGRAM_NAMES } from "./KafkaZooKeeperDiagrams";
import KafkaLeaderSelectionDiagram, { KAFKA_LEADER_SELECTION_DIAGRAM_NAMES } from "./KafkaLeaderSelectionDiagrams";
import KafkaBrokerRecoveryDiagram, { KAFKA_BROKER_RECOVERY_DIAGRAM_NAMES } from "./KafkaBrokerRecoveryDiagrams";
import KafkaIsrDiagram, { KAFKA_ISR_DIAGRAM_NAMES } from "./KafkaIsrDiagrams";
import KafkaDeliveryDiagram, { KAFKA_DELIVERY_DIAGRAM_NAMES } from "./KafkaDeliveryDiagrams";
import KafkaCommitDiagram, { KAFKA_COMMIT_DIAGRAM_NAMES } from "./KafkaCommitDiagrams";
import KafkaOffsetDiagram, { KAFKA_OFFSET_DIAGRAM_NAMES } from "./KafkaOffsetDiagrams";
import KafkaRebalancingDiagram, { KAFKA_REBALANCING_DIAGRAM_NAMES } from "./KafkaRebalancingDiagrams";
import KafkaConsumerGroupDiagram, { KAFKA_CONSUMER_GROUP_DIAGRAM_NAMES } from "./KafkaConsumerGroupDiagrams";
import KafkaAcknowledgementDiagram, { KAFKA_ACKNOWLEDGEMENT_DIAGRAM_NAMES } from "./KafkaAcknowledgementDiagrams";
import KafkaProducerDiagram, { KAFKA_PRODUCER_DIAGRAM_NAMES } from "./KafkaProducerDiagrams";
import KafkaHighThroughputDiagram, { KAFKA_HIGH_THROUGHPUT_DIAGRAM_NAMES } from "./KafkaHighThroughputDiagrams";
import KafkaPartitionOverheadDiagram, { KAFKA_PARTITION_OVERHEAD_DIAGRAM_NAMES } from "./KafkaPartitionOverheadDiagrams";
import KafkaBrokerCoverageDiagram, { KAFKA_BROKER_COVERAGE_DIAGRAM_NAMES } from "./KafkaBrokerCoverageDiagrams";
import KafkaScalingDiagram, { KAFKA_SCALING_DIAGRAM_NAMES } from "./KafkaScalingDiagrams";
import KafkaReplicaDiagram, { KAFKA_REPLICA_DIAGRAM_NAMES } from "./KafkaReplicaDiagrams";
import KafkaDistributionDiagram, { KAFKA_DISTRIBUTION_DIAGRAM_NAMES } from "./KafkaDistributionDiagrams";
import KafkaBrokerDiagram, { KAFKA_BROKER_DIAGRAM_NAMES } from "./KafkaBrokerDiagrams";
import KafkaKeyRoutingDiagram, { KAFKA_KEY_ROUTING_DIAGRAM_NAMES } from "./KafkaKeyRoutingDiagrams";
import KafkaPartitionDiagram, { KAFKA_PARTITION_DIAGRAM_NAMES } from "./KafkaPartitionDiagrams";

const frame = "rounded-2xl border border-neutral-700 bg-[#0b0d10] p-4 text-neutral-200 sm:p-5";

export default function KafkaReferenceDiagram({ name }: { name: string }) {
  if (KAFKA_MONITORING_DIAGRAM_NAMES.includes(name)) return <KafkaMonitoringDiagram name={name} />;
  if (KAFKA_BROKER_RESTART_DIAGRAM_NAMES.includes(name)) return <KafkaBrokerRestartDiagram name={name} />;
  if (KAFKA_DISK_GROWTH_DIAGRAM_NAMES.includes(name)) return <KafkaDiskGrowthDiagram name={name} />;
  if (SPARK_KAFKA_RESTART_DIAGRAM_NAMES.includes(name)) return <SparkKafkaRestartDiagram name={name} />;
  if (KAFKA_EXACTLY_ONCE_DUPLICATE_DIAGRAM_NAMES.includes(name)) return <KafkaExactlyOnceDuplicateDiagram name={name} />;
  if (KAFKA_DUPLICATE_RECORD_DIAGRAM_NAMES.includes(name)) return <KafkaDuplicateRecordDiagram name={name} />;
  if (KAFKA_PARTITION_LAG_DIAGRAM_NAMES.includes(name)) return <KafkaPartitionLagDiagram name={name} />;
  if (KAFKA_MISSING_RECORD_DIAGRAM_NAMES.includes(name)) return <KafkaMissingRecordDiagram name={name} />;
  if (KAFKA_GIGABYTE_PIPELINE_DIAGRAM_NAMES.includes(name)) return <KafkaGigabytePipelineDiagram name={name} />;
  if (KAFKA_PARTITION_FACTOR_DIAGRAM_NAMES.includes(name)) return <KafkaPartitionFactorDiagram name={name} />;
  if (KAFKA_PARTITION_COUNT_DIAGRAM_NAMES.includes(name)) return <KafkaPartitionCountDiagram name={name} />;
  if (KAFKA_PEAK_SIZING_DIAGRAM_NAMES.includes(name)) return <KafkaPeakSizingDiagram name={name} />;
  if (KAFKA_MILLION_EVENTS_DIAGRAM_NAMES.includes(name)) return <KafkaMillionEventsDiagram name={name} />;
  if (STREAM_ENGINE_COMPARISON_DIAGRAM_NAMES.includes(name)) return <StreamEngineComparisonDiagram name={name} />;
  if (KAFKA_PULSAR_COMPARISON_DIAGRAM_NAMES.includes(name)) return <KafkaPulsarComparisonDiagram name={name} />;
  if (KAFKA_TENANCY_DIAGRAM_NAMES.includes(name)) return <KafkaTenancyDiagram name={name} />;
  if (KAFKA_SECURITY_DIAGRAM_NAMES.includes(name)) return <KafkaSecurityDiagram name={name} />;
  if (KAFKA_BACKPRESSURE_DIAGRAM_NAMES.includes(name)) return <KafkaBackpressureDiagram name={name} />;
  if (KAFKA_REPLAY_DIAGRAM_NAMES.includes(name)) return <KafkaReplayDiagram name={name} />;
  if (KAFKA_DATA_LOSS_DIAGRAM_NAMES.includes(name)) return <KafkaDataLossDiagram name={name} />;
  if (KAFKA_COMPATIBILITY_MODE_DIAGRAM_NAMES.includes(name)) return <KafkaCompatibilityModeDiagram name={name} />;
  if (KAFKA_OLDER_CONSUMER_DIAGRAM_NAMES.includes(name)) return <KafkaOlderConsumerDiagram name={name} />;
  if (KAFKA_SCHEMA_TYPE_CHANGE_DIAGRAM_NAMES.includes(name)) return <KafkaSchemaTypeChangeDiagram name={name} />;
  if (KAFKA_SCHEMA_REMOVAL_DIAGRAM_NAMES.includes(name)) return <KafkaSchemaRemovalDiagram name={name} />;
  if (KAFKA_SCHEMA_EVOLUTION_DIAGRAM_NAMES.includes(name)) return <KafkaSchemaEvolutionDiagram name={name} />;
  if (KAFKA_IDEMPOTENT_PRODUCER_DIAGRAM_NAMES.includes(name)) return <KafkaIdempotentProducerDiagram name={name} />;
  if (KAFKA_GLOBAL_ORDERING_DIAGRAM_NAMES.includes(name)) return <KafkaGlobalOrderingDiagram name={name} />;
  if (KAFKA_RELATED_KEY_DIAGRAM_NAMES.includes(name)) return <KafkaRelatedKeyDiagram name={name} />;
  if (KAFKA_ORDERING_DIAGRAM_NAMES.includes(name)) return <KafkaOrderingDiagram name={name} />;
  if (KAFKA_TOPIC_GROUP_CAPACITY_DIAGRAM_NAMES.includes(name)) return <KafkaTopicGroupCapacityDiagram name={name} />;
  if (KAFKA_INDEPENDENT_GROUPS_DIAGRAM_NAMES.includes(name)) return <KafkaIndependentGroupsDiagram name={name} />;
  if (KAFKA_MULTI_TOPIC_DIAGRAM_NAMES.includes(name)) return <KafkaMultiTopicDiagram name={name} />;
  if (KAFKA_PUBLISH_SUBSCRIBE_DIAGRAM_NAMES.includes(name)) return <KafkaPublishSubscribeDiagram name={name} />;
  if (KAFKA_CONSUMER_PARALLELISM_DIAGRAM_NAMES.includes(name)) return <KafkaConsumerParallelismDiagram name={name} />;
  if (KAFKA_MESSAGING_COMPARISON_DIAGRAM_NAMES.includes(name)) return <KafkaMessagingComparisonDiagram name={name} />;
  if (KAFKA_RETENTION_DIAGRAM_NAMES.includes(name)) return <KafkaRetentionDiagram name={name} />;
  if (KAFKA_KRAFT_RESPONSIBILITIES_DIAGRAM_NAMES.includes(name)) return <KafkaKraftResponsibilitiesDiagram name={name} />;
  if (KAFKA_KRAFT_CHANGES_DIAGRAM_NAMES.includes(name)) return <KafkaKraftChangesDiagram name={name} />;
  if (KAFKA_KRAFT_DIAGRAM_NAMES.includes(name)) return <KafkaKraftDiagram name={name} />;
  if (KAFKA_COORDINATION_ROLES_DIAGRAM_NAMES.includes(name)) return <KafkaCoordinationRolesDiagram name={name} />;
  if (KAFKA_HISTORICAL_COORDINATION_DIAGRAM_NAMES.includes(name)) return <KafkaHistoricalCoordinationDiagram name={name} />;
  if (KAFKA_ZOOKEEPER_DIAGRAM_NAMES.includes(name)) return <KafkaZooKeeperDiagram name={name} />;
  if (KAFKA_LEADER_SELECTION_DIAGRAM_NAMES.includes(name)) return <KafkaLeaderSelectionDiagram name={name} />;
  if (KAFKA_BROKER_RECOVERY_DIAGRAM_NAMES.includes(name)) return <KafkaBrokerRecoveryDiagram name={name} />;
  if (KAFKA_ISR_DIAGRAM_NAMES.includes(name)) return <KafkaIsrDiagram name={name} />;
  if (KAFKA_DELIVERY_DIAGRAM_NAMES.includes(name)) return <KafkaDeliveryDiagram name={name} />;
  if (KAFKA_COMMIT_DIAGRAM_NAMES.includes(name)) return <KafkaCommitDiagram name={name} />;
  if (KAFKA_OFFSET_DIAGRAM_NAMES.includes(name)) return <KafkaOffsetDiagram name={name} />;
  if (KAFKA_REBALANCING_DIAGRAM_NAMES.includes(name)) return <KafkaRebalancingDiagram name={name} />;
  if (KAFKA_CONSUMER_GROUP_DIAGRAM_NAMES.includes(name)) return <KafkaConsumerGroupDiagram name={name} />;
  if (KAFKA_ACKNOWLEDGEMENT_DIAGRAM_NAMES.includes(name)) return <KafkaAcknowledgementDiagram name={name} />;
  if (KAFKA_PRODUCER_DIAGRAM_NAMES.includes(name)) return <KafkaProducerDiagram name={name} />;
  if (KAFKA_HIGH_THROUGHPUT_DIAGRAM_NAMES.includes(name)) return <KafkaHighThroughputDiagram name={name} />;
  if (KAFKA_PARTITION_OVERHEAD_DIAGRAM_NAMES.includes(name)) return <KafkaPartitionOverheadDiagram name={name} />;
  if (KAFKA_BROKER_COVERAGE_DIAGRAM_NAMES.includes(name)) return <KafkaBrokerCoverageDiagram name={name} />;
  if (KAFKA_SCALING_DIAGRAM_NAMES.includes(name)) return <KafkaScalingDiagram name={name} />;
  if (KAFKA_REPLICA_DIAGRAM_NAMES.includes(name)) return <KafkaReplicaDiagram name={name} />;
  if (KAFKA_DISTRIBUTION_DIAGRAM_NAMES.includes(name)) return <KafkaDistributionDiagram name={name} />;
  if (KAFKA_BROKER_DIAGRAM_NAMES.includes(name)) return <KafkaBrokerDiagram name={name} />;
  if (KAFKA_KEY_ROUTING_DIAGRAM_NAMES.includes(name)) return <KafkaKeyRoutingDiagram name={name} />;
  if (KAFKA_PARTITION_DIAGRAM_NAMES.includes(name)) return <KafkaPartitionDiagram name={name} />;
  if (name === "throughput-batching-model") return <KafkaBatchingSimulator />;

  if (name === "topic-architecture") return <figure aria-label="Producers publish to three illustrative topics: orders, payments, and inventory. Each topic contains partitions zero, one, and two. Independent consumer applications subscribe to topics. Broker placement and replicas are omitted." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Named event streams, partitioned logs</p>
    <div className="rounded-xl border border-sky-800 bg-sky-950/25 p-3 text-center text-sm font-semibold text-sky-200">Producers publish records to a chosen topic</div>
    <div aria-hidden="true" className="py-2 text-center text-neutral-400">↓</div>
    <div className="grid gap-3 sm:grid-cols-3">{["orders", "payments", "inventory"].map(topic => <div key={topic} data-kafka-topic={topic} className="rounded-xl border border-neutral-600 p-3"><p className="mb-3 text-center font-mono text-sm font-semibold text-white">{topic}</p><div className="space-y-2">{[0,1,2].map(partition => <div key={partition} data-topic-partition={partition} className="rounded-lg border border-sky-800 bg-sky-950/20 p-2 text-center text-sm text-sky-200">Partition {partition}</div>)}</div></div>)}</div>
    <div aria-hidden="true" className="py-2 text-center text-neutral-400">↓</div>
    <div className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-center text-sm font-semibold text-emerald-200">Independent consumer applications subscribe</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Three topics with three logical partitions each; this is not a replica-placement diagram. Separate consumer groups have independent positions. Within a standard group, consumers share partition assignments. See <a href="https://kafka.apache.org/intro/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka topics and consumers</a>.</figcaption>
  </figure>;

  if (name === "topic-replica-placement") return <figure aria-label="Topic orders has three partitions and replication factor three across three brokers. Broker one leads partition zero, broker two leads partition one, and broker three leads partition two. Each broker holds a replica of every partition: three leaders and six followers, nine replicas total." className={frame}>
    <p className="mb-2 text-sm font-semibold text-white">orders: 3 partitions × 3 copies = 9 replicas</p>
    <p className="mb-4 text-sm leading-6 text-neutral-300">Each logical partition has one leader and two follower replicas.</p>
    <div className="grid gap-3 sm:grid-cols-3">{[0,1,2].map(broker => <div key={broker} data-topic-broker={broker + 1} className="rounded-xl border border-neutral-600 p-3"><p className="mb-3 text-sm font-semibold text-white">Broker {broker + 1}</p><div className="space-y-3">{[0,1,2].map(partition => <div key={partition} data-topic-replica={partition} data-replica-role={broker === partition ? "leader" : "follower"} className={`rounded-lg border p-3 ${broker === partition ? "border-emerald-700 bg-emerald-950/30" : "border-sky-800 bg-sky-950/20"}`}><p className="text-sm font-semibold">Partition {partition}</p><p className={`mt-1 text-xs ${broker === partition ? "text-emerald-300" : "text-sky-300"}`}>{broker === partition ? "Leader" : "Follower replica"}</p></div>)}</div></div>)}</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Illustrative placement: 3 logical logs, 3 leaders, and 6 followers. Leaders are included in the replication factor. Nine replicas do not create nine independent partitions. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka replication design</a> and <a href="https://kafka.apache.org/41/configuration/topic-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">topic configuration definitions</a>.</figcaption>
  </figure>;

  if (name === "sequential-append-comparison") return <figure aria-label="Conceptual storage access comparison. Scattered updates visit different block locations, while normal Kafka partition writes append records in sequence at the log tail. This illustrates access locality rather than measured performance or a claim about all other messaging systems." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Append at the log tail instead of scattering updates</p>
    <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl border border-amber-800 bg-amber-950/25 p-4"><p className="font-semibold text-amber-200">Scattered block updates</p><div className="mt-3 grid grid-cols-3 gap-2">{[2,9,1,7,4,11].map(block => <span key={block} className="rounded border border-amber-800 p-2 text-center text-xs">Block {block}</span>)}</div><p className="mt-3 text-sm leading-6">Visits different locations; seek/I/O cost depends on storage.</p></div><div className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-4"><p className="font-semibold text-emerald-200">Partition-log appends</p><div className="mt-3 grid grid-cols-3 gap-2">{[1,2,3,4,5,6].map(record => <span key={record} className="rounded border border-emerald-800 p-2 text-center text-xs">Record {record}</span>)}</div><p className="mt-3 text-sm leading-6">Append in sequence; buffer and transfer larger runs of data.</p></div></div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Conceptual locations/records, not Kafka offsets, a disk benchmark, or a comparison with every queue implementation. Multiple logs can still share a device. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka persistence design</a>.</figcaption>
  </figure>;

  if (name === "zero-copy-serving-path") return <figure aria-label="Buffered file-to-network serving copies page-cache payload through an application user-space buffer and back into a kernel socket path. An eligible sendfile path avoids that user-space payload bounce. Disk access, kernel work, and network transfer still occur; TLS and conversion can require a different path." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Avoid an unnecessary user-space payload round trip</p>
    <div className="grid gap-3 sm:grid-cols-2">{[false,true].map(optimized => <div key={String(optimized)} className={`rounded-xl border p-4 ${optimized ? "border-emerald-800 bg-emerald-950/25" : "border-amber-800 bg-amber-950/25"}`}><p className={`font-semibold ${optimized ? "text-emerald-200" : "text-amber-200"}`}>{optimized ? "Eligible sendfile path" : "Buffered application path"}</p><div className="mt-3 space-y-2">{["File / OS page cache",optimized ? "Kernel serving path; no application payload buffer" : "Application user-space payload buffer","Socket / network"].map((step,i) => <div key={step}>{i > 0 && <div aria-hidden="true" className="pb-2 text-center text-neutral-400">↓</div>}<div className="rounded-lg border border-neutral-600 p-3 text-sm leading-6">{step}</div></div>)}</div></div>)}</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Schematic serving paths, not a universal copy count. “Zero-copy” does not remove all memory movement. Kafka's documented SSL path does not use ordinary sendfile. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka efficiency and TLS qualifications</a>.</figcaption>
  </figure>;

  if (name === "batching-units-comparison") return <figure aria-label="Six records can be considered six individual transfer units or grouped into one conceptual batch unit. A real Kafka request can contain multiple batches, and batching does not remove the six per-record API calls." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Amortize overhead across several records</p>
    <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl border border-amber-800 bg-amber-950/25 p-4"><p className="font-semibold text-amber-200">6 per-record units</p><div className="mt-3 grid grid-cols-3 gap-2">{[1,2,3,4,5,6].map(n => <span key={n} data-unbatched-record={n} className="rounded border border-amber-800 p-2 text-center text-xs">R{n}</span>)}</div></div><div className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-4"><p className="font-semibold text-emerald-200">1 conceptual packed unit</p><div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-emerald-800 p-2">{[1,2,3,4,5,6].map(n => <span key={n} data-packed-record={n} className="rounded bg-emerald-500/10 p-2 text-center text-xs">R{n}</span>)}</div></div></div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">A grouping illustration, not measured network requests. Real batching is partition-specific and timing-dependent; one request may carry several batches. See <a href="https://kafka.apache.org/41/configuration/producer-configs/" target="_blank" rel="noreferrer" className="text-sky-300 underline">producer batching controls</a>.</figcaption>
  </figure>;

  if (name === "batch-compression-ratio") return <figure data-uncompressed-bytes="100000000" data-compressed-bytes="25000000" aria-label="Hypothetical four-to-one compression changes one hundred decimal megabytes of encoded payload to twenty-five megabytes, a seventy-five percent reduction. This is not a guaranteed codec ratio or a measurement of total network traffic." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Illustrative batch compression · 4:1 ratio</p>
    <div className="space-y-4">{[{label:"Uncompressed payload",size:100},{label:"Compressed payload",size:25}].map(row => <div key={row.label}><div className="mb-2 flex flex-wrap justify-between gap-2 text-sm"><span>{row.label}</span><span className="font-mono text-white">{row.size} MB</span></div><div aria-hidden="true" className="h-7 overflow-hidden rounded bg-neutral-800"><div className="h-full rounded bg-sky-400/70" style={{width:`${row.size}%`}} /></div></div>)}</div>
    <div className="mt-4 rounded-lg border border-emerald-800 bg-emerald-950/25 p-3 text-center text-sm font-semibold text-emerald-200">75% fewer payload bytes · CPU cost still matters</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Hypothetical decimal MB values, excluding protocol overhead. Actual ratio and CPU cost depend on codec, level, batch contents, and size. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className="text-sky-300 underline">end-to-end batch compression</a>.</figcaption>
  </figure>;

  if (name === "partition-throughput-model") return <figure aria-label="Arithmetic partition capacity model assuming twenty thousand records per second independently per partition: one partition twenty thousand, five one hundred thousand, ten two hundred thousand, twenty-five five hundred thousand, and fifty one million. Shared hardware, skew, replication, and clients can prevent linear scaling." className={frame}>
    <p className="mb-3 text-sm font-semibold text-white">Hypothetical parallel capacity, not a benchmark</p><p className="mb-4 text-sm leading-6 text-neutral-300">Assumption: 20,000 records/sec per partition, without shared bottlenecks</p>
    <div className="space-y-3">{[1,5,10,25,50].map(partitions => <div key={partitions} data-model-partitions={partitions} data-model-throughput={partitions*20000} className="grid grid-cols-[3rem_minmax(0,1fr)_4rem] items-center gap-2 text-sm"><span className="text-neutral-400">{partitions} part.</span><div aria-hidden="true" className="h-6 overflow-hidden rounded bg-neutral-800"><div className="h-full rounded bg-emerald-400/70" style={{width:`${partitions/50*100}%`}} /></div><span className="text-right font-mono text-xs">{partitions === 50 ? "1.0M/s" : `${partitions*20}K/s`}</span></div>)}</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Linear arithmetic assumes enough broker/client capacity, balanced placement, and comparable records. It does not predict that adding partitions alone raises measured throughput. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/" target="_blank" rel="noreferrer" className="text-sky-300 underline">partitioning and cluster expansion</a>.</figcaption>
  </figure>;

  if (name === "decoupling-comparison") return <figure aria-label="Conceptual comparison: with direct integration, each source maintains delivery dependencies on analytics, fraud, and warehouse systems. With Kafka, sources publish to a shared retained stream and independent applications consume it. Event contracts, capacity, and Kafka availability remain shared dependencies." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Separate source publication from downstream delivery</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-xl border border-amber-800 bg-amber-950/25 p-4"><p className="font-semibold text-amber-200">Direct integrations</p><div className="mt-3 space-y-3">{["Order service", "Device service"].map(source => <div key={source} className="rounded-lg border border-amber-800 p-3 text-sm leading-6"><p className="font-semibold text-white">{source}</p><p className="mt-2">Delivers separately to:<br />Analytics · Fraud · Warehouse</p></div>)}</div><p className="mt-3 text-sm leading-6">Each integration must handle destination delays and failures.</p></div>
      <div className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-4"><p className="font-semibold text-emerald-200">Through Kafka</p><div className="mt-3 rounded-lg border border-sky-800 p-3 text-sm leading-6">Order service · Device service</div><div aria-hidden="true" className="py-2 text-center text-neutral-400">↓ Publish ↓</div><div className="rounded-lg border border-emerald-800 p-3 text-center font-semibold text-white">Kafka retained stream</div><div aria-hidden="true" className="py-2 text-center text-neutral-400">↓ Independent consumption ↓</div><div className="rounded-lg border border-sky-800 p-3 text-sm leading-6">Analytics · Fraud · Warehouse</div><p className="mt-3 text-sm leading-6">Consumers progress independently within capacity and retention limits.</p></div>
    </div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Conceptual integration patterns, not a claim that all direct systems lack buffering or that Kafka removes schema/availability dependencies. See <a href="https://kafka.apache.org/intro/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka producer/consumer independence</a>.</figcaption>
  </figure>;

  if (name === "six-partitions-three-brokers") return <figure aria-label="Illustrative leader placement for a topic with six partitions across three brokers. Broker one leads partitions zero and one; broker two leads partitions two and three; broker three leads partitions four and five. Follower replicas are omitted, and this is not a replication-factor illustration." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Six partition leaders across three brokers</p>
    <div className="grid gap-3 sm:grid-cols-3">{[1,2,3].map(broker => <div key={broker} className="rounded-xl border border-sky-800 bg-sky-950/25 p-3"><p className="font-semibold text-sky-200">Broker {broker}</p><div className="mt-3 space-y-2">{[broker*2-2,broker*2-1].map(partition => <div key={partition} data-partition-leader={partition} data-leader-broker={broker} className="rounded-lg border border-emerald-800 bg-emerald-950/25 p-3 text-sm"><p className="font-semibold text-emerald-200">Partition {partition}</p><p className="mt-1 text-xs">Leader shown</p></div>)}</div></div>)}</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">One topic, six partitions; follower replicas omitted for clarity. Real placement can differ. More brokers require appropriate partition placement/reassignment to relieve existing load. See <a href="https://kafka.apache.org/41/operations/basic-kafka-operations/#expanding-your-cluster" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka cluster expansion</a>.</figcaption>
  </figure>;

  if (name === "partition-replication-three") return <figure aria-label="Separate replication example: partition zero has replication factor three, with a leader on broker one and follower replicas on brokers two and three. All three boxes are copies of the same partition. On leader failure, an eligible replica may take over under the configured quorum, in-sync replica, and election conditions." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Partition 0 · replication factor 3</p>
    <div className="grid gap-3 sm:grid-cols-3">{[1,2,3].map(broker => <div key={broker} data-replica-partition="0" data-replica-broker={broker} className={`rounded-xl border p-3 ${broker === 1 ? "border-amber-800 bg-amber-950/25" : "border-sky-800 bg-sky-950/25"}`}><p className="font-semibold text-white">Broker {broker}</p><p className="mt-3 text-sm">Partition 0</p><p className={`mt-2 text-sm font-semibold ${broker === 1 ? "text-amber-200" : "text-sky-200"}`}>{broker === 1 ? "Leader" : "Follower replica"}</p></div>)}</div>
    <div className="mt-3 rounded-xl border border-emerald-800 bg-emerald-950/25 p-3 text-sm leading-6">Eligible replicas can support leader failover. Replication, acknowledgements, minimum in-sync replicas, and controller availability determine the actual guarantee.</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Three replicas of one partition, separate from the six-partition placement diagram. Replication factor alone does not guarantee continued writes or no loss under every combination of failures. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka replication design</a>.</figcaption>
  </figure>;

  if (name === "traffic-spike-backlog") return <figure aria-label="Illustrative consumer backlog: producers publish one hundred thousand records per second and consumers complete seventy thousand per second. Starting at zero backlog, waiting records at zero, ten, twenty, thirty, forty, fifty, and sixty seconds are zero, three hundred thousand, six hundred thousand, nine hundred thousand, one point two million, one point five million, and one point eight million." className={frame}>
    <p className="mb-3 text-sm font-semibold text-white">A buffer absorbs the gap; it does not remove it</p>
    <div className="mb-4 grid gap-3 sm:grid-cols-2">{[{label:"Produced",rate:"100,000/sec"},{label:"Consumer completed",rate:"70,000/sec"}].map(metric => <div key={metric.label} className="rounded-xl border border-sky-800 bg-sky-950/25 p-3 text-center"><p className="text-sm text-sky-200">{metric.label}</p><p className="mt-2 text-xl font-semibold text-white">{metric.rate}</p></div>)}</div>
    <div className="space-y-3">{[0,10,20,30,40,50,60].map(seconds => <div key={seconds} data-buffer-seconds={seconds} data-buffer-records={seconds*30000} className="grid grid-cols-[3rem_minmax(0,1fr)_3rem] items-center gap-2 text-sm"><span className="text-neutral-400">{seconds} sec</span><div aria-hidden="true" className="h-6 overflow-hidden rounded bg-neutral-800"><div className="h-full rounded bg-amber-400/75" style={{width:`${seconds/60*100}%`}} /></div><span className="text-right font-mono text-xs">{seconds === 0 ? "0" : `${(seconds*0.03).toFixed(1)}M`}</span></div>)}</div>
    <div className="mt-4 rounded-xl border border-amber-800 bg-amber-950/25 p-3 text-center text-sm font-semibold text-amber-200">After 60 seconds: 1,800,000 waiting records</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Hypothetical constant record rates with zero initial lag, no loss or replay, and sufficient storage/retention. These are record counts, not guaranteed Kafka offset counts. Catch-up requires consumer completion above subsequent arrivals. See <a href="https://kafka.apache.org/intro/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka retained streams and consumption</a>.</figcaption>
  </figure>;

  if (name === "producer-cluster-consumers") return <figure aria-label="Producers publish to a Kafka topic hosted across brokers. Independent consumer groups A and B each read the same retained stream using their own positions. Members inside one standard group share assigned partitions. Consumption does not delete the log." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Publish once; let applications read independently</p>
    <div className="rounded-xl border border-sky-800 bg-sky-950/25 p-3 text-center"><p className="font-semibold text-sky-200">Producers</p><p className="mt-2 text-sm">Applications · CDC connectors · devices</p></div>
    <div aria-hidden="true" className="py-2 text-center text-neutral-400">↓ Publish to topic partitions ↓</div>
    <div className="rounded-xl border border-amber-800 bg-amber-950/25 p-4 text-center"><p className="font-semibold text-amber-200">Kafka cluster</p><p className="mt-2 text-sm leading-6">Brokers host partition logs and configured replicas.<br />Retention is independent of consumer progress.</p></div>
    <div aria-hidden="true" className="py-2 text-center text-neutral-400">↓ Independent reads and positions ↓</div>
    <div className="grid gap-3 sm:grid-cols-2">{["Consumer group A", "Consumer group B"].map(group => <div key={group} className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-3"><p className="font-semibold text-emerald-200">{group}</p><p className="mt-2 text-sm leading-6">Reads the stream at its own pace.<br />Members share the group's partition assignments.</p></div>)}</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Standard consumer-group illustration, not one permanent consumer per broker. Metadata controllers and topic replicas have separate responsibilities. See <a href="https://kafka.apache.org/intro/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka concepts</a> and <a href="https://kafka.apache.org/41/operations/kraft/" target="_blank" rel="noreferrer" className="text-sky-300 underline">KRaft metadata roles</a>.</figcaption>
  </figure>;

  if (name === "partitioned-event-log" || name === "topic-orders-log") {
    const topic = name === "topic-orders-log" ? "orders" : "order-events";
    return <figure aria-label={`Topic ${topic} has three illustrative partitions numbered zero, one, and two. Each partition has its own offsets zero through five, ordered from older to newer within that partition. Offset three in different partitions does not identify the same record or imply global ordering.`} className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">Topic: {topic}</p>
    <div className="space-y-3">{[0,1,2].map(partition => <div key={partition} className="rounded-xl border border-sky-800 bg-sky-950/20 p-3"><p className="mb-3 text-sm font-semibold text-sky-200">Partition {partition}</p><div className="grid grid-cols-6 gap-1.5">{[0,1,2,3,4,5].map(offset => <div key={offset} data-kafka-partition={partition} data-kafka-offset={offset} className="rounded border border-neutral-600 bg-neutral-800 py-2 text-center font-mono text-sm text-white">{offset}</div>)}</div><div className="mt-2 flex justify-between text-xs text-neutral-400"><span>Older records</span><span>Newer records</span></div></div>)}</div>
    <div className="mt-3 rounded-xl border border-amber-800 bg-amber-950/25 p-3 text-sm leading-6 text-amber-200">Ordering and offset identity are partition-local. Consuming a record does not remove it.</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Dense offsets are illustrative; deletion and compaction can leave gaps. Partitions are shown logically, without leader/follower placement or a replication-factor assumption. See <a href="https://kafka.apache.org/41/design/design/" target="_blank" rel="noreferrer" className="text-sky-300 underline">Kafka log design and retention</a>.</figcaption>
  </figure>;
  }

  if (name === "orders-cdc-fanout") return <figure aria-label="Illustrative e-commerce CDC flow: PostgreSQL or MySQL order transactions feed a configured Debezium source connector, commonly in Kafka Connect, then Kafka topic orders-cdc. Independent application groups branch into Spark Structured Streaming for a lake/table destination, a fraud application for decisions or monitoring, and a configured Kafka Connect sink for a warehouse such as Redshift." className={frame}>
    <p className="mb-4 text-sm font-semibold text-white">One CDC stream, independent downstream applications</p>
    <div className="rounded-xl border border-sky-800 bg-sky-950/25 p-3 text-center"><p className="font-semibold text-sky-200">PostgreSQL / MySQL</p><p className="mt-2 text-sm">Order inserts, updates, and deletes</p></div>
    <div aria-hidden="true" className="py-2 text-center text-neutral-400">↓ Capture source changes ↓</div>
    <div className="rounded-xl border border-amber-800 bg-amber-950/25 p-3 text-center"><p className="font-semibold text-amber-200">Debezium source connector</p><p className="mt-2 text-sm">Commonly hosted in Kafka Connect</p></div>
    <div aria-hidden="true" className="py-2 text-center text-neutral-400">↓ Publish configured topic ↓</div>
    <div className="rounded-xl border border-sky-800 bg-sky-950/25 p-3 text-center"><p className="font-semibold text-sky-200">Kafka · orders-cdc</p><p className="mt-2 text-sm">Retained events · independent consumer progress</p></div>
    <div aria-hidden="true" className="py-2 text-center text-neutral-400">↓ Separate application groups ↓</div>
    <div className="grid gap-3 xl:grid-cols-3">{[
      {title:"Spark Structured Streaming", detail:"Validate and transform CDC", destination:"S3 / Iceberg table, with suitable writes"},
      {title:"Fraud application", detail:"Evaluate events and maintain its state", destination:"Decisions / live monitoring"},
      {title:"Kafka Connect sink", detail:"Configured destination connector", destination:"Warehouse, e.g. Redshift"},
    ].map(branch => <div key={branch.title} className="rounded-xl border border-emerald-800 bg-emerald-950/25 p-3"><p className="font-semibold text-emerald-200">{branch.title}</p><p className="mt-2 text-sm leading-6">{branch.detail}</p><div className="mt-3 rounded-lg border border-emerald-800 p-2 text-sm leading-6">{branch.destination}</div></div>)}</div>
    <figcaption className="mt-3 text-xs leading-5 text-neutral-400">Illustrative connector/topic routing, not default names or a built-in end-to-end exactly-once guarantee. Source CDC has overhead; processing and sinks must handle deletes, schemas, and replay. See <a href="https://debezium.io/documentation/reference/stable/architecture.html" target="_blank" rel="noreferrer" className="text-sky-300 underline">Debezium's Kafka Connect architecture</a>.</figcaption>
  </figure>;

  return null;
}
