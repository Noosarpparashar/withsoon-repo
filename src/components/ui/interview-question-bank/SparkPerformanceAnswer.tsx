import content from "@/lib/sparkPerformanceAnswer.json";
import type { ReactNode } from "react";
import AwsDataEngineeringArchitecture from "./AwsDataEngineeringArchitecture";
import GcpArchitectureDiagram from "./GcpArchitectureDiagrams";
import DataWarehouseDiagram from "./DataWarehouseDiagrams";
import {
  AwsAssumeRoleDiagram,
  AwsPipelineMonitoringDiagram,
  AwsEnterpriseSecurityDiagram,
  AwsGovernedAccessDiagram,
  AwsSecurityAccountsDiagram,
  AwsSecurityFollowUpDiagram,
  AwsOrchestrationDiagram,
  AwsMessagingModelsDiagram,
  AwsMessagingFollowUpDiagram,
  AwsMessagingPipelineDiagram,
  AwsStoragePlatformDiagram,
  AwsStorageFollowUpDiagram,
  AwsStorageSelectionDiagram,
  AwsLambdaArchitectureDiagram,
  AwsLambdaFollowUpDiagram,
  AwsLambdaIngestionDiagram,
  AwsLambdaInvocationDiagram,
  AwsAvailabilityDiagram,
  AwsComputeSelectionDiagram,
  AwsComputeCostChart,
  AwsComputeSizingCalculator,
  AwsCrossAccountDiagram,
  AwsDmsCdcDiagram,
  AwsDmsFollowUpDiagram,
  AwsDmsCheckpointRecoveryDiagram,
  AwsDmsIcebergPipelineDiagram,
  AwsEmrCapacityDiagram,
  AwsEmrInstanceHoursChart,
  AwsEmrScalingLayersDiagram,
  AwsEmrTaskSkewChart,
  AwsRedshiftClusterDiagram,
  AwsAthenaPartitionQueryDiagram,
  AwsAthenaQueryFlowDiagram,
  AwsKinesisPipelineDiagram,
  AwsKinesisShardsDiagram,
  AwsMskCapacityEstimator,
  AwsMskClusterDiagram,
  AwsMskConsumerLagChart,
  AwsMskConsumerRebalanceDiagram,
  AwsMskDebeziumCdcDiagram,
  AwsMskDeploymentModesDiagram,
  AwsMskProductionPipelineDiagram,
  AwsMskReplicaAvailabilityDiagram,
  AwsMskSchemaRegistryDiagram,
  AwsStreamingAtMostOnceDiagram,
  AwsStreamingBackpressureDiagram,
  AwsStreamingBoundedJoinDiagram,
  AwsStreamingCheckpointRecoveryDiagram,
  AwsStreamingExactlyOnceDiagram,
  AwsStreamingLatencyBudgetDiagram,
  AwsStreamingReliabilityDiagram,
  AwsStreamingWatermarkDiagram,
  AwsStreamingWindowTypesDiagram,
  AwsKinesisKeyRoutingDiagram,
  AwsKinesisKclDiagram,
  AwsKinesisDuplicateReplayDiagram,
  AwsKinesisArchiveReplayDiagram,
  AwsFirehoseDeliveryDiagram,
  AwsFirehosePartitionsDiagram,
  AwsFirehoseRedshiftDiagram,
  AwsKinesisCapacityCalculator,
  AwsKinesisHotShardDiagram,
  AwsKinesisConsumerModesDiagram,
  AwsFirehoseBufferCalculator,
  AwsAthenaMonthPruningDiagram,
  AwsAthenaScanCostDiagram,
  AwsAthenaFederationDiagram,
  AwsAthenaIcebergUpdateDiagram,
  AwsAthenaPlanningTimeDiagram,
  AwsAthenaEngineEcosystemDiagram,
  AwsAthenaRedshiftWorkloadsDiagram,
  AwsRedshiftJoinLocalityDiagram,
  AwsRedshiftSortPruningDiagram,
  AwsRedshiftVacuumSortDiagram,
  AwsRedshiftWlmDiagram,
  AwsRedshiftSliceSkewDiagram,
  AwsRedshiftDiskSpillDiagram,
  AwsRedshiftQueueTimeDiagram,
  AwsRedshiftJoinBenchmarkDiagram,
  AwsRedshiftTroubleshootingDiagram,
  AwsRedshiftWarehouseLayersDiagram,
  AwsRedshiftIncrementalLoadDiagram,
  AwsRedshiftCopyDiagram,
  AwsRedshiftStarSchemaDiagram,
  AwsRedshiftStreamingDiagram,
  AwsRedshiftZeroEtlDiagram,
  AwsRedshiftBatchReplayDiagram,
  AwsRedshiftScdHistoryDiagram,
  AwsRedshiftLateFactsDiagram,
  AwsRedshiftQualityPipelineDiagram,
  AwsRedshiftBulkParallelismDiagram,
  AwsRedshiftDimensionalLayoutsDiagram,
  AwsRedshiftColumnarDiagram,
  AwsRedshiftZoneMapsDiagram,
  AwsRedshiftDistributionDiagram,
  AwsRedshiftServerlessDiagram,
  AwsRedshiftAccessPatternsDiagram,
  AwsRedshiftQueryDiagram,
  AwsRedshiftAggregationDiagram,
  AwsRedshiftPipelineDiagram,
  AwsEmrSkewEvidenceDiagram,
  AwsEmrRunnableTasksDiagram,
  AwsEmrSkewScaleDiagram,
  AwsEmrStorageSaturationDiagram,
  AwsEmrStreamingRecoveryDiagram,
  AwsEmrTroubleshootingDiagram,
  AwsEmrShuffleFailureDiagram,
  AwsEmrSafeRecoveryDiagram,
  AwsEmrExecutorPackingDiagram,
  AwsEmrSpotInterruptionDiagram,
  AwsEmrWorkingStorageDiagram,
  AwsEmrQueueAllocationDiagram,
  AwsEmrSlaCostDiagram,
  AwsEmrControlOverheadDiagram,
  AwsEmrDeploymentModelsDiagram,
  AwsEmrWarmCapacityDiagram,
  AwsEmrUtilizationDiagram,
  AwsEmrMigrationChangesDiagram,
  AwsEmrMigrationDiagram,
  AwsEmrClusterDiagram,
  AwsEmrTransactionPipelineDiagram,
  AwsEmrYarnExecutionDiagram,
  AwsEmrClusterLifecycleDiagram,
  AwsEmrS3AccessDiagram,
  AwsEmrHighAvailabilityDiagram,
  AwsEmrYarnModesDiagram,
  AwsGlueRoleDiagram,
  AwsGlueOptimizationCostDiagram,
  AwsGlueTroubleshootingDiagram,
  AwsGlueTaskSkewChart,
  AwsGlueJdbcPerformanceDiagram,
  AwsGlueSkewDistributionDiagram,
  AwsGlueQualityRoutingDiagram,
  AwsGlueCostCalculator,
  AwsGlueBookmarkRetryDiagram,
  AwsGlueBookmarkFilesDiagram,
  AwsGlueBookmarkStateDiagram,
  AwsGlueBookmarkFailureDiagram,
  AwsGlueBookmarkBatchDiagram,
  AwsGlueBookmarkCombinedDiagram,
  AwsGlueExtractionChart,
  AwsGlueIncrementalDiagram,
  AwsGlueCatalogCrawlerDiagram,
  AwsGlueCatalogQueryDiagram,
  AwsGlueSchemaEvolutionDiagram,
  AwsGluePartitionLookupDiagram,
  AwsGlueCatalogIntegrationDiagram,
  AwsGlueCatalogCrossAccountDiagram,
  AwsGlueWorkflowDiagram,
  AwsGlueWorkerSizingDiagram,
  AwsGlueAutoScalingDiagram,
  AwsGlueFramesDiagram,
  AwsGlueOverviewDiagram,
  AwsGlueJobExecutionDiagram,
  AwsGluePostgresEtlDiagram,
  AwsGlueVpcDiagram,
  AwsIamEvaluationDiagram,
  AwsIcebergIncrementalDiagram,
  AwsIcebergCommitDiagram,
  AwsIcebergReplayDiagram,
  AwsTablePublishDiagram,
  AwsIcebergMetadataDiagram,
  AwsIcebergConcurrencyDiagram,
  AwsIcebergCowDiagram,
  AwsIcebergMorDiagram,
  AwsIcebergPartitionEvolutionDiagram,
  AwsIcebergIntegrationsDiagram,
  AwsIcebergExtractionChart,
  AwsInstanceProfilesDiagram,
  AwsLakeDesignDiagram,
  AwsLakeIncrementalDiagram,
  AwsLakeQueryPruningDiagram,
  AwsLakeLayersDiagram,
  AwsLakeGranularityDiagram,
  AwsLakeColumnarDiagram,
  AwsLakeFileCountChart,
  AwsLakeDataSkippingDiagram,
  AwsTenantLakeDiagram,
  AwsTenantLateDataDiagram,
  AwsNetworkControlsDiagram,
  AwsPrivateConnectivityDiagram,
  AwsRegionDiagram,
  AwsResponsibilityDiagram,
  AwsS3EndpointDiagram,
  AwsS3LifecycleDiagram,
  AwsS3RelativePriceChart,
  AwsS3IntelligentTieringDiagram,
  AwsS3VersioningCostDiagram,
  AwsS3InventoryWorkflowDiagram,
  AwsS3PetabyteMixChart,
  AwsS3TierSelectionDiagram,
  AwsS3AnalyticsCdcDiagram,
  AwsS3ConcurrentWritesDiagram,
  AwsS3DistributedReadsDiagram,
  AwsS3MedallionDiagram,
  AwsS3MultipartDiagram,
  AwsS3ObjectDiagram,
  AwsS3SharedStorageDiagram,
  AwsS3ThrottlingDiagram,
  AwsScalingDiagram,
  AwsStorageTypesDiagram,
  AwsVpcNetworkingDiagram,
} from "./AwsArchitectureDiagrams";
import SparkExecutionHierarchy from "./SparkExecutionHierarchy";
import { SparkPracticalExecution, SparkTaskWaves } from "./SparkPracticalExecution";
import SparkTaskExecution from "./SparkTaskExecution";
import SparkStageExecution, { SparkExecutionCounts } from "./SparkStageExecution";
import SparkTransformationDiagram from "./SparkTransformationDiagrams";
import SparkLineageDiagram from "./SparkLineageDiagram";
import SparkLineageRecovery from "./SparkLineageRecovery";
import SparkFailureRecoveryDiagram from "./SparkFailureRecoveryDiagram";
import { SparkExecutorLossDiagram, SparkLostShuffleDiagram } from "./SparkExecutorLossDiagrams";
import SparkReadLifecycle from "./SparkReadLifecycle";
import SparkShuffleDiagram from "./SparkShuffleDiagram";
import SparkShuffleInternals from "./SparkShuffleInternals";
import { SparkShuffleCostDiagram, SparkShuffleSkewChart } from "./SparkShuffleCostDiagrams";
import SparkJoinShuffleComparison from "./SparkJoinShuffleComparison";
import SparkKeyAggregationDiagram from "./SparkKeyAggregationDiagram";
import SparkPartitioningDiagram from "./SparkPartitioningDiagram";
import SparkPartitionInternals from "./SparkPartitionInternals";
import SparkDefaultPartitions from "./SparkDefaultPartitions";
import SparkPartitionSizing from "./SparkPartitionSizing";
import SparkPartitionWaves from "./SparkPartitionWaves";
import SparkClusterCapacity from "./SparkClusterCapacity";
import SparkSharedTaskMemory from "./SparkSharedTaskMemory";
import SparkPartitionParallelism from "./SparkPartitionParallelism";
import SparkPartitionEfficiency, { SparkManyTaskWaves } from "./SparkPartitionEfficiency";
import SparkIdleSlots from "./SparkIdleSlots";
import SparkPartitionOverhead from "./SparkPartitionOverhead";
import SparkShufflePartitions from "./SparkShufflePartitions";
import SparkShuffleSizingBenefits from "./SparkShuffleSizingBenefits";
import SparkBroadcastJoinDiagram from "./SparkBroadcastJoinDiagram";
import SparkLargeBroadcast from "./SparkLargeBroadcast";
import SparkSharedVariableFlow from "./SparkSharedVariableFlow";
import SparkReferenceDiagram from "./SparkReferenceDiagrams";
import KafkaReferenceDiagram from "./KafkaReferenceDiagrams";
import SparkJoinExplorer, { SparkJoinSelection } from "./SparkJoinExplorer";
import SparkJoinStrategyFlow from "./SparkJoinStrategyFlow";
import SparkAdaptiveJoin from "./SparkAdaptiveJoin";
import SparkSemiAntiExplorer from "./SparkSemiAntiExplorer";
import SparkJoinMultiplicity from "./SparkJoinMultiplicity";
import SparkSaltingDistribution from "./SparkSaltingDistribution";
import SparkDynamicPruning from "./SparkDynamicPruning";
import SparkStreamingJoinDiagram from "./SparkStreamingJoinDiagrams";
import SparkSkewTaskDurations from "./SparkSkewTaskDurations";
import SparkSkewScenarioChooser, { SparkSkewSolutionDiagram } from "./SparkSkewSolutions";
import SparkSaltShuffle from "./SparkSaltShuffle";
import SparkSaltExchange from "./SparkSaltExchange";
import SparkSpeculationDiagram from "./SparkSpeculationDiagram";
import SparkSpeculationBenefit from "./SparkSpeculationBenefit";
import SparkSpeculationSkew from "./SparkSpeculationSkew";
import SparkExecutorWorkload from "./SparkExecutorWorkload";
import SparkRunVariation from "./SparkRunVariation";
import SparkScalePartitionSizes from "./SparkScalePartitionSizes";
import SparkExecutorMemoryDiagram from "./SparkExecutorMemoryDiagrams";
import SparkSmallFiles from "./SparkSmallFiles";
import SparkSmallFileScan from "./SparkSmallFileScan";
import SparkFilePartitionSizing from "./SparkFilePartitionSizing";
import SparkCommonPartitionSize from "./SparkCommonPartitionSize";
import SparkSmallClusterWaves from "./SparkSmallClusterWaves";
import SparkControlledConcurrency from "./SparkControlledConcurrency";
import SparkEightTaskExecutors from "./SparkEightTaskExecutors";
import SparkTaskSerialization from "./SparkTaskSerialization";
import SparkRepartitionCoalesce from "./SparkRepartitionCoalesce";
import { SparkTaskRetryDiagram, SparkExecutorRecoveryDiagram, SparkShuffleRecoveryDiagram } from "./SparkFaultToleranceDiagrams";

export function inline(text: string) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https:\/\/[^\s)]+\))/g).map((part, index) => {
    const link = /^\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/.exec(part);
    if (link) {
      return <a key={index} className="font-medium text-blue-700 underline" href={link[2]}>{link[1]}</a>;
    }
    return part.startsWith("**")
      ? <strong key={index} className="font-semibold text-neutral-900">{part.slice(2, -2)}</strong>
      : part.startsWith("`")
      ? <code key={index} className="rounded bg-neutral-100 px-1 py-0.5 text-[.9em] text-neutral-900">{part.slice(1, -1)}</code>
      : part;
  });
}

export function renderBody(text: string, tableLabel = "Optimization techniques comparison") {
  const blocks: ReactNode[] = [];
  const lines = text.trim().split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const key = i;
    if (line.trim().startsWith("[data-warehouse-diagram:")) {
      blocks.push(<DataWarehouseDiagram key={key} name={line.trim().slice("[data-warehouse-diagram:".length, -1)} />);
      i++;
    } else if (line.trim() === "[aws-data-engineering-architecture]") {
      blocks.push(<AwsDataEngineeringArchitecture key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lambda]") {
      blocks.push(<AwsLambdaArchitectureDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lambda-invocation]") {
      blocks.push(<AwsLambdaInvocationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lambda-ingestion]") {
      blocks.push(<AwsLambdaIngestionDiagram key={key} />);
      i++;
    } else if (line.trim().startsWith("[aws-architecture:lambda-")) {
      blocks.push(<AwsLambdaFollowUpDiagram key={key} name={line.trim().slice("[aws-architecture:".length, -1)} />);
      i++;
    } else if (line.trim().startsWith("[aws-orchestration:")) {
      blocks.push(<AwsOrchestrationDiagram key={key} name={line.trim().slice("[aws-orchestration:".length, -1)} />);
      i++;
    } else if (line.trim() === "[aws-messaging:models]") {
      blocks.push(<AwsMessagingModelsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-messaging:pipeline]") {
      blocks.push(<AwsMessagingPipelineDiagram key={key} />);
      i++;
    } else if (line.trim().startsWith("[aws-messaging:")) {
      blocks.push(<AwsMessagingFollowUpDiagram key={key} name={line.trim().slice("[aws-messaging:".length, -1)} />);
      i++;
    } else if (line.trim() === "[aws-storage:selection]") {
      blocks.push(<AwsStorageSelectionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-storage:platform]") {
      blocks.push(<AwsStoragePlatformDiagram key={key} />);
      i++;
    } else if (line.trim().startsWith("[aws-storage:")) {
      blocks.push(<AwsStorageFollowUpDiagram key={key} name={line.trim().slice("[aws-storage:".length, -1)} />);
      i++;
    } else if (line.trim() === "[aws-security:enterprise]") {
      blocks.push(<AwsEnterpriseSecurityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-security:governed-access]") {
      blocks.push(<AwsGovernedAccessDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-security:accounts]") {
      blocks.push(<AwsSecurityAccountsDiagram key={key} />);
      i++;
    } else if (line.trim().startsWith("[aws-security:")) {
      blocks.push(<AwsSecurityFollowUpDiagram key={key} name={line.trim().slice("[aws-security:".length, -1)} />);
      i++;
    } else if (line.trim().startsWith("[gcp-diagram:")) {
      blocks.push(<GcpArchitectureDiagram key={key} name={line.trim().slice("[gcp-diagram:".length, -1)} />);
      i++;
    } else if (line.trim().startsWith("[aws-monitoring:")) {
      blocks.push(<AwsPipelineMonitoringDiagram key={key} name={line.trim().slice("[aws-monitoring:".length, -1)} />);
      i++;
    } else if (line.trim() === "[aws-architecture:regions]") {
      blocks.push(<AwsRegionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:scaling]") {
      blocks.push(<AwsScalingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:responsibility]") {
      blocks.push(<AwsResponsibilityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:availability]") {
      blocks.push(<AwsAvailabilityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iam-evaluation]") {
      blocks.push(<AwsIamEvaluationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-role]") {
      blocks.push(<AwsGlueRoleDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:assume-role]") {
      blocks.push(<AwsAssumeRoleDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:cross-account]") {
      blocks.push(<AwsCrossAccountDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:vpc-networking]") {
      blocks.push(<AwsVpcNetworkingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-vpc]") {
      blocks.push(<AwsGlueVpcDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:network-controls]") {
      blocks.push(<AwsNetworkControlsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-endpoint]") {
      blocks.push(<AwsS3EndpointDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:private-connectivity]") {
      blocks.push(<AwsPrivateConnectivityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:compute-selection]") {
      blocks.push(<AwsComputeSelectionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:instance-profiles]") {
      blocks.push(<AwsInstanceProfilesDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-capacity]") {
      blocks.push(<AwsEmrCapacityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-scaling-layers]") {
      blocks.push(<AwsEmrScalingLayersDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-task-skew]") {
      blocks.push(<AwsEmrTaskSkewChart key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-cluster]") {
      blocks.push(<AwsRedshiftClusterDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:athena-query-flow]") {
      blocks.push(<AwsAthenaQueryFlowDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:kinesis-shards]") {
      blocks.push(<AwsKinesisShardsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:msk-cluster]") {
      blocks.push(<AwsMskClusterDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:msk-production-pipeline]") {
      blocks.push(<AwsMskProductionPipelineDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:msk-deployment-modes]") {
      blocks.push(<AwsMskDeploymentModesDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:msk-capacity-estimator]") {
      blocks.push(<AwsMskCapacityEstimator key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:msk-replica-availability]") {
      blocks.push(<AwsMskReplicaAvailabilityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:msk-schema-registry]") {
      blocks.push(<AwsMskSchemaRegistryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:msk-debezium-cdc]") {
      blocks.push(<AwsMskDebeziumCdcDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:msk-consumer-lag]") {
      blocks.push(<AwsMskConsumerLagChart key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:msk-consumer-rebalance]") {
      blocks.push(<AwsMskConsumerRebalanceDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:streaming-reliability]") {
      blocks.push(<AwsStreamingReliabilityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:streaming-window-types]") {
      blocks.push(<AwsStreamingWindowTypesDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:streaming-watermark]") {
      blocks.push(<AwsStreamingWatermarkDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:streaming-checkpoint-recovery]") {
      blocks.push(<AwsStreamingCheckpointRecoveryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:streaming-at-most-once]") {
      blocks.push(<AwsStreamingAtMostOnceDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:streaming-effectively-exactly-once]") {
      blocks.push(<AwsStreamingExactlyOnceDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:streaming-backpressure]") {
      blocks.push(<AwsStreamingBackpressureDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:streaming-bounded-join]") {
      blocks.push(<AwsStreamingBoundedJoinDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:streaming-latency-budget]") {
      blocks.push(<AwsStreamingLatencyBudgetDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:dms-cdc]") {
      blocks.push(<AwsDmsCdcDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:dms-iceberg-pipeline]") {
      blocks.push(<AwsDmsIcebergPipelineDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:dms-checkpoint-recovery]") {
      blocks.push(<AwsDmsCheckpointRecoveryDiagram key={key} />);
      i++;
    } else if (line.trim().startsWith("[aws-architecture:dms-")) {
      blocks.push(<AwsDmsFollowUpDiagram key={key} name={line.trim().slice("[aws-architecture:".length, -1)} />);
      i++;
    } else if (line.trim() === "[aws-architecture:kinesis-pipeline]") {
      blocks.push(<AwsKinesisPipelineDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:kinesis-key-routing]") {
      blocks.push(<AwsKinesisKeyRoutingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:kinesis-kcl]") {
      blocks.push(<AwsKinesisKclDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:kinesis-duplicate-replay]") {
      blocks.push(<AwsKinesisDuplicateReplayDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:kinesis-archive-replay]") {
      blocks.push(<AwsKinesisArchiveReplayDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:firehose-delivery]") {
      blocks.push(<AwsFirehoseDeliveryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:firehose-partitions]") {
      blocks.push(<AwsFirehosePartitionsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:firehose-redshift]") {
      blocks.push(<AwsFirehoseRedshiftDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:kinesis-capacity]") {
      blocks.push(<AwsKinesisCapacityCalculator key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:kinesis-hot-shard]") {
      blocks.push(<AwsKinesisHotShardDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:kinesis-consumer-modes]") {
      blocks.push(<AwsKinesisConsumerModesDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:firehose-buffer]") {
      blocks.push(<AwsFirehoseBufferCalculator key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:athena-month-pruning]") {
      blocks.push(<AwsAthenaMonthPruningDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:athena-scan-cost]") {
      blocks.push(<AwsAthenaScanCostDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:athena-federation]") {
      blocks.push(<AwsAthenaFederationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:athena-iceberg-update]") {
      blocks.push(<AwsAthenaIcebergUpdateDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:athena-planning-time]") {
      blocks.push(<AwsAthenaPlanningTimeDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:athena-engine-ecosystem]") {
      blocks.push(<AwsAthenaEngineEcosystemDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:athena-partition-query]") {
      blocks.push(<AwsAthenaPartitionQueryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:athena-redshift-workloads]") {
      blocks.push(<AwsAthenaRedshiftWorkloadsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-troubleshooting]") {
      blocks.push(<AwsRedshiftTroubleshootingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-join-locality]") {
      blocks.push(<AwsRedshiftJoinLocalityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-sort-pruning]") {
      blocks.push(<AwsRedshiftSortPruningDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-vacuum-sort]") {
      blocks.push(<AwsRedshiftVacuumSortDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-wlm]") {
      blocks.push(<AwsRedshiftWlmDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-slice-skew]") {
      blocks.push(<AwsRedshiftSliceSkewDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-disk-spill]") {
      blocks.push(<AwsRedshiftDiskSpillDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-queue-time]") {
      blocks.push(<AwsRedshiftQueueTimeDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-join-benchmark]") {
      blocks.push(<AwsRedshiftJoinBenchmarkDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-warehouse-layers]") {
      blocks.push(<AwsRedshiftWarehouseLayersDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-incremental-load]") {
      blocks.push(<AwsRedshiftIncrementalLoadDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-copy]") {
      blocks.push(<AwsRedshiftCopyDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-star-schema]") {
      blocks.push(<AwsRedshiftStarSchemaDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-streaming]") {
      blocks.push(<AwsRedshiftStreamingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-zero-etl]") {
      blocks.push(<AwsRedshiftZeroEtlDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-batch-replay]") {
      blocks.push(<AwsRedshiftBatchReplayDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-scd-history]") {
      blocks.push(<AwsRedshiftScdHistoryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-late-facts]") {
      blocks.push(<AwsRedshiftLateFactsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-quality-pipeline]") {
      blocks.push(<AwsRedshiftQualityPipelineDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-bulk-parallelism]") {
      blocks.push(<AwsRedshiftBulkParallelismDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-dimensional-layouts]") {
      blocks.push(<AwsRedshiftDimensionalLayoutsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-columnar]") {
      blocks.push(<AwsRedshiftColumnarDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-zone-maps]") {
      blocks.push(<AwsRedshiftZoneMapsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-distribution]") {
      blocks.push(<AwsRedshiftDistributionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-serverless]") {
      blocks.push(<AwsRedshiftServerlessDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-access-patterns]") {
      blocks.push(<AwsRedshiftAccessPatternsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-query]") {
      blocks.push(<AwsRedshiftQueryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-aggregation]") {
      blocks.push(<AwsRedshiftAggregationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:redshift-pipeline]") {
      blocks.push(<AwsRedshiftPipelineDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-skew-evidence]") {
      blocks.push(<AwsEmrSkewEvidenceDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-runnable-tasks]") {
      blocks.push(<AwsEmrRunnableTasksDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-skew-scale]") {
      blocks.push(<AwsEmrSkewScaleDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-storage-saturation]") {
      blocks.push(<AwsEmrStorageSaturationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-streaming-recovery]") {
      blocks.push(<AwsEmrStreamingRecoveryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-troubleshooting]") {
      blocks.push(<AwsEmrTroubleshootingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-shuffle-failure]") {
      blocks.push(<AwsEmrShuffleFailureDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-safe-recovery]") {
      blocks.push(<AwsEmrSafeRecoveryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-executor-packing]") {
      blocks.push(<AwsEmrExecutorPackingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-spot-interruption]") {
      blocks.push(<AwsEmrSpotInterruptionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-working-storage]") {
      blocks.push(<AwsEmrWorkingStorageDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-queue-allocation]") {
      blocks.push(<AwsEmrQueueAllocationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-sla-cost]") {
      blocks.push(<AwsEmrSlaCostDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-instance-hours]") {
      blocks.push(<AwsEmrInstanceHoursChart key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-deployment-models]") {
      blocks.push(<AwsEmrDeploymentModelsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-control-overhead]") {
      blocks.push(<AwsEmrControlOverheadDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-warm-capacity]") {
      blocks.push(<AwsEmrWarmCapacityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-utilization]") {
      blocks.push(<AwsEmrUtilizationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-migration-changes]") {
      blocks.push(<AwsEmrMigrationChangesDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-migration]") {
      blocks.push(<AwsEmrMigrationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-cluster]") {
      blocks.push(<AwsEmrClusterDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-yarn-execution]") {
      blocks.push(<AwsEmrYarnExecutionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-cluster-lifecycle]") {
      blocks.push(<AwsEmrClusterLifecycleDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-s3-access]") {
      blocks.push(<AwsEmrS3AccessDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-high-availability]") {
      blocks.push(<AwsEmrHighAvailabilityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-yarn-modes]") {
      blocks.push(<AwsEmrYarnModesDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:emr-transaction-pipeline]") {
      blocks.push(<AwsEmrTransactionPipelineDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:compute-sizing]") {
      blocks.push(<AwsComputeSizingCalculator key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:compute-cost]") {
      blocks.push(<AwsComputeCostChart key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-object]") {
      blocks.push(<AwsS3ObjectDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-shared-storage]") {
      blocks.push(<AwsS3SharedStorageDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-medallion]") {
      blocks.push(<AwsS3MedallionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:storage-types]") {
      blocks.push(<AwsStorageTypesDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-concurrent-writes]") {
      blocks.push(<AwsS3ConcurrentWritesDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-multipart]") {
      blocks.push(<AwsS3MultipartDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-distributed-reads]") {
      blocks.push(<AwsS3DistributedReadsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-throttling]") {
      blocks.push(<AwsS3ThrottlingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-analytics-cdc]") {
      blocks.push(<AwsS3AnalyticsCdcDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lake-incremental]") {
      blocks.push(<AwsLakeIncrementalDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lake-query-pruning]") {
      blocks.push(<AwsLakeQueryPruningDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lake-design]") {
      blocks.push(<AwsLakeDesignDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lake-layers]") {
      blocks.push(<AwsLakeLayersDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lake-granularity]") {
      blocks.push(<AwsLakeGranularityDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lake-columnar]") {
      blocks.push(<AwsLakeColumnarDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lake-file-count]") {
      blocks.push(<AwsLakeFileCountChart key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:lake-data-skipping]") {
      blocks.push(<AwsLakeDataSkippingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:tenant-lake]") {
      blocks.push(<AwsTenantLakeDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:tenant-late-data]") {
      blocks.push(<AwsTenantLateDataDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-tier-selection]") {
      blocks.push(<AwsS3TierSelectionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-lifecycle]") {
      blocks.push(<AwsS3LifecycleDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-relative-price]") {
      blocks.push(<AwsS3RelativePriceChart key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-intelligent-tiering]") {
      blocks.push(<AwsS3IntelligentTieringDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-versioning-cost]") {
      blocks.push(<AwsS3VersioningCostDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-inventory-workflow]") {
      blocks.push(<AwsS3InventoryWorkflowDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:s3-petabyte-mix]") {
      blocks.push(<AwsS3PetabyteMixChart key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iceberg-incremental]") {
      blocks.push(<AwsIcebergIncrementalDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iceberg-commit]") {
      blocks.push(<AwsIcebergCommitDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iceberg-replay]") {
      blocks.push(<AwsIcebergReplayDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iceberg-extraction]") {
      blocks.push(<AwsIcebergExtractionChart key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:table-publish]") {
      blocks.push(<AwsTablePublishDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iceberg-metadata]") {
      blocks.push(<AwsIcebergMetadataDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iceberg-concurrency]") {
      blocks.push(<AwsIcebergConcurrencyDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iceberg-cow]") {
      blocks.push(<AwsIcebergCowDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iceberg-mor]") {
      blocks.push(<AwsIcebergMorDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iceberg-partition-evolution]") {
      blocks.push(<AwsIcebergPartitionEvolutionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:iceberg-integrations]") {
      blocks.push(<AwsIcebergIntegrationsDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-overview]") {
      blocks.push(<AwsGlueOverviewDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-job-execution]") {
      blocks.push(<AwsGlueJobExecutionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-postgres-etl]") {
      blocks.push(<AwsGluePostgresEtlDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-workflow]") {
      blocks.push(<AwsGlueWorkflowDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-worker-sizing]") {
      blocks.push(<AwsGlueWorkerSizingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-auto-scaling]") {
      blocks.push(<AwsGlueAutoScalingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-frames]") {
      blocks.push(<AwsGlueFramesDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-catalog-crawler]") {
      blocks.push(<AwsGlueCatalogCrawlerDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-catalog-query]") {
      blocks.push(<AwsGlueCatalogQueryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-incremental]") {
      blocks.push(<AwsGlueIncrementalDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-bookmark-retry]") {
      blocks.push(<AwsGlueBookmarkRetryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-bookmark-files]") {
      blocks.push(<AwsGlueBookmarkFilesDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-bookmark-state]") {
      blocks.push(<AwsGlueBookmarkStateDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-bookmark-failure]") {
      blocks.push(<AwsGlueBookmarkFailureDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-bookmark-batch]") {
      blocks.push(<AwsGlueBookmarkBatchDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-bookmark-combined]") {
      blocks.push(<AwsGlueBookmarkCombinedDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-incremental-extraction]") {
      blocks.push(<AwsGlueExtractionChart key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-troubleshooting]") {
      blocks.push(<AwsGlueTroubleshootingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-optimization-cost]") {
      blocks.push(<AwsGlueOptimizationCostDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-task-skew]") {
      blocks.push(<AwsGlueTaskSkewChart key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-jdbc-performance]") {
      blocks.push(<AwsGlueJdbcPerformanceDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-skew-distribution]") {
      blocks.push(<AwsGlueSkewDistributionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-quality-routing]") {
      blocks.push(<AwsGlueQualityRoutingDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-cost-calculator]") {
      blocks.push(<AwsGlueCostCalculator key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-schema-evolution]") {
      blocks.push(<AwsGlueSchemaEvolutionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-partition-lookup]") {
      blocks.push(<AwsGluePartitionLookupDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-catalog-integration]") {
      blocks.push(<AwsGlueCatalogIntegrationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[aws-architecture:glue-catalog-cross-account]") {
      blocks.push(<AwsGlueCatalogCrossAccountDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-cache-reuse-comparison]") {
      blocks.push(<SparkReferenceDiagram key={key} name="cache-reuse-comparison" />);
      i++;
    } else if (line.trim() === "[spark-task-serialization]") {
      blocks.push(<SparkTaskSerialization key={key} />);
      i++;
    } else if (line.trim() === "[spark-eight-task-executors]") {
      blocks.push(<SparkEightTaskExecutors key={key} />);
      i++;
    } else if (line.trim() === "[spark-controlled-concurrency]") {
      blocks.push(<SparkControlledConcurrency key={key} />);
      i++;
    } else if (line.trim() === "[spark-small-cluster-waves]") {
      blocks.push(<SparkSmallClusterWaves key={key} />);
      i++;
    } else if (line.trim() === "[spark-common-partition-size]") {
      blocks.push(<SparkCommonPartitionSize key={key} />);
      i++;
    } else if (line.trim() === "[spark-tune-file-partition-size]") {
      blocks.push(<SparkCommonPartitionSize key={key} tuning />);
      i++;
    } else if (line.trim() === "[spark-file-partition-sizing]") {
      blocks.push(<SparkFilePartitionSizing key={key} />);
      i++;
    } else if (line.trim() === "[spark-small-file-scan]") {
      blocks.push(<SparkSmallFileScan key={key} />);
      i++;
    } else if (line.trim() === "[spark-small-files]") {
      blocks.push(<SparkSmallFiles key={key} />);
      i++;
    } else if (line.trim() === "[spark-executor-memory-layout]") {
      blocks.push(<SparkExecutorMemoryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-executor-memory-demand]") {
      blocks.push(<SparkExecutorMemoryDiagram key={key} demand />);
      i++;
    } else if (line.trim() === "[spark-scale-partition-sizes]") {
      blocks.push(<SparkScalePartitionSizes key={key} />);
      i++;
    } else if (line.trim() === "[spark-run-variation]") {
      blocks.push(<SparkRunVariation key={key} />);
      i++;
    } else if (line.trim() === "[spark-executor-workload]") {
      blocks.push(<SparkExecutorWorkload key={key} />);
      i++;
    } else if (line.trim() === "[spark-speculation-skew]") {
      blocks.push(<SparkSpeculationSkew key={key} />);
      i++;
    } else if (line.trim() === "[spark-speculation-benefit]") {
      blocks.push(<SparkSpeculationBenefit key={key} />);
      i++;
    } else if (line.trim() === "[spark-use-speculation]") {
      blocks.push(<SparkSpeculationBenefit key={key} launch={20} finish={30} />);
      i++;
    } else if (line.trim() === "[spark-speculation]") {
      blocks.push(<SparkSpeculationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-salt-exchange]") {
      blocks.push(<SparkSaltExchange key={key} />);
      i++;
    } else if (line.trim() === "[spark-salt-shuffle]") {
      blocks.push(<SparkSaltShuffle key={key} />);
      i++;
    } else if (line.trim() === "[spark-skew-salting-solution]") {
      blocks.push(<SparkSkewSolutionDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-skew-aqe-solution]") {
      blocks.push(<SparkSkewSolutionDiagram key={key} adaptive />);
      i++;
    } else if (line.trim() === "[spark-skew-scenario]") {
      blocks.push(<SparkSkewScenarioChooser key={key} />);
      i++;
    } else if (line.trim() === "[spark-skew-task-durations]") {
      blocks.push(<SparkSkewTaskDurations key={key} />);
      i++;
    } else if (line.trim() === "[spark-stream-join]") {
      blocks.push(<SparkStreamingJoinDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-stream-watermark]") {
      blocks.push(<SparkStreamingJoinDiagram key={key} watermark />);
      i++;
    } else if (line.trim() === "[spark-dynamic-pruning]") {
      blocks.push(<SparkDynamicPruning key={key} />);
      i++;
    } else if (line.trim() === "[spark-before-salting]") {
      blocks.push(<SparkSaltingDistribution key={key} />);
      i++;
    } else if (line.trim() === "[spark-skew-distribution]") {
      blocks.push(<SparkSaltingDistribution key={key} skewExample />);
      i++;
    } else if (line.trim() === "[spark-after-salting]") {
      blocks.push(<SparkSaltingDistribution key={key} salted />);
      i++;
    } else if (line.trim() === "[spark-join-multiplicity]") {
      blocks.push(<SparkJoinMultiplicity key={key} />);
      i++;
    } else if (line.trim() === "[spark-semi-anti-explorer]") {
      blocks.push(<SparkSemiAntiExplorer key={key} />);
      i++;
    } else if (line.trim() === "[spark-adaptive-join]") {
      blocks.push(<SparkAdaptiveJoin key={key} />);
      i++;
    } else if (line.trim() === "[spark-orders-broadcast]") {
      blocks.push(<SparkJoinStrategyFlow key={key} />);
      i++;
    } else if (line.trim() === "[spark-hinted-broadcast]") {
      blocks.push(<SparkJoinStrategyFlow key={key} hinted />);
      i++;
    } else if (line.trim() === "[spark-orders-sort-merge]") {
      blocks.push(<SparkJoinStrategyFlow key={key} merge />);
      i++;
    } else if (line.trim() === "[spark-huge-sort-merge]") {
      blocks.push(<SparkJoinStrategyFlow key={key} merge huge />);
      i++;
    } else if (line.trim() === "[spark-join-explorer]") {
      blocks.push(<SparkJoinExplorer key={key} />);
      i++;
    } else if (line.trim() === "[spark-join-selection]") {
      blocks.push(<SparkJoinSelection key={key} />);
      i++;
    } else if (/^\[kafka-reference:[a-z-]+\]$/.test(line.trim())) {
      blocks.push(<KafkaReferenceDiagram key={key} name={line.trim().slice("[kafka-reference:".length, -1)} />);
      i++;
    } else if (/^\[spark-reference:[a-z-]+\]$/.test(line.trim())) {
      blocks.push(<SparkReferenceDiagram key={key} name={line.trim().slice(17, -1)} />);
      i++;
    } else if (line.trim() === "[spark-execution-hierarchy]") {
      blocks.push(<SparkExecutionHierarchy key={key} />);
      i++;
    } else if (line.trim() === "[spark-key-aggregation]") {
      blocks.push(<SparkKeyAggregationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-partition-scheduling]") {
      blocks.push(<SparkPartitionInternals key={key} />);
      i++;
    } else if (line.trim() === "[spark-default-partitions]") {
      blocks.push(<SparkDefaultPartitions key={key} />);
      i++;
    } else if (line.trim() === "[spark-partition-sizing]") {
      blocks.push(<SparkPartitionSizing key={key} />);
      i++;
    } else if (line.trim() === "[spark-partition-waves]") {
      blocks.push(<SparkPartitionWaves key={key} />);
      i++;
    } else if (line.trim() === "[spark-cluster-capacity]") {
      blocks.push(<SparkClusterCapacity key={key} />);
      i++;
    } else if (line.trim() === "[spark-shared-task-memory]") {
      blocks.push(<SparkSharedTaskMemory key={key} />);
      i++;
    } else if (line.trim() === "[spark-partition-parallelism]") {
      blocks.push(<SparkPartitionParallelism key={key} />);
      i++;
    } else if (line.trim() === "[spark-many-task-waves]") {
      blocks.push(<SparkManyTaskWaves key={key} />);
      i++;
    } else if (line.trim() === "[spark-idle-slots]") {
      blocks.push(<SparkIdleSlots key={key} />);
      i++;
    } else if (line.trim() === "[spark-ten-active-slots]") {
      blocks.push(<SparkIdleSlots key={key} active={10} />);
      i++;
    } else if (line.trim() === "[spark-partition-overhead]") {
      blocks.push(<SparkPartitionOverhead key={key} />);
      i++;
    } else if (line.trim() === "[spark-shuffle-partitions]") {
      blocks.push(<SparkShufflePartitions key={key} />);
      i++;
    } else if (line.trim() === "[spark-shuffle-sizing-benefits]") {
      blocks.push(<SparkShuffleSizingBenefits key={key} />);
      i++;
    } else if (line.trim() === "[spark-broadcast-join]") {
      blocks.push(<SparkBroadcastJoinDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-large-broadcast]") {
      blocks.push(<SparkLargeBroadcast key={key} />);
      i++;
    } else if (line.trim() === "[spark-shared-variable-flow]") {
      blocks.push(<SparkSharedVariableFlow key={key} />);
      i++;
    } else if (line.trim() === "[spark-repartition-flow]") {
      blocks.push(<SparkRepartitionCoalesce key={key} />);
      i++;
    } else if (line.trim() === "[spark-coalesce-flow]") {
      blocks.push(<SparkRepartitionCoalesce key={key} coalesce />);
      i++;
    } else if (line.trim() === "[spark-partition-efficiency]") {
      blocks.push(<SparkPartitionEfficiency key={key} />);
      i++;
    } else if (line.trim() === "[spark-aqe-partition-sizing]") {
      blocks.push(<SparkPartitionSizing key={key} adaptive />);
      i++;
    } else if (line.trim() === "[spark-partition-shuffle]") {
      blocks.push(<SparkPartitionInternals key={key} shuffle />);
      i++;
    } else if (line.trim() === "[spark-partitioning]") {
      blocks.push(<SparkPartitioningDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-join-shuffle-comparison]") {
      blocks.push(<SparkJoinShuffleComparison key={key} />);
      i++;
    } else if (line.trim() === "[spark-shuffle-cost]") {
      blocks.push(<SparkShuffleCostDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-shuffle-skew]") {
      blocks.push(<SparkShuffleSkewChart key={key} />);
      i++;
    } else if (line.trim() === "[spark-shuffle-internals]") {
      blocks.push(<SparkShuffleInternals key={key} />);
      i++;
    } else if (line.trim() === "[spark-groupby-shuffle]") {
      blocks.push(<SparkStageExecution key={key} aggregationOnly />);
      i++;
    } else if (line.trim() === "[spark-shuffle-departments]") {
      blocks.push(<SparkShuffleDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-shuffle-stages]") {
      blocks.push(<SparkStageExecution key={key} shuffleExample />);
      i++;
    } else if (line.trim() === "[spark-read-lifecycle]") {
      blocks.push(<SparkReadLifecycle key={key} />);
      i++;
    } else if (line.trim() === "[spark-executor-loss]") {
      blocks.push(<SparkExecutorLossDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-lost-shuffle]") {
      blocks.push(<SparkLostShuffleDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-failure-recovery]") {
      blocks.push(<SparkFailureRecoveryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-task-retry]") {
      blocks.push(<SparkTaskRetryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-executor-recovery]") {
      blocks.push(<SparkExecutorRecoveryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-shuffle-recovery]") {
      blocks.push(<SparkShuffleRecoveryDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-lineage-recovery]") {
      blocks.push(<SparkLineageRecovery key={key} />);
      i++;
    } else if (line.trim() === "[spark-lineage]") {
      blocks.push(<SparkLineageDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-narrow-transformation]") {
      blocks.push(<SparkTransformationDiagram key={key} />);
      i++;
    } else if (line.trim() === "[spark-wide-transformation]") {
      blocks.push(<SparkTransformationDiagram key={key} wide />);
      i++;
    } else if (line.trim() === "[spark-narrow-wide-stages]") {
      blocks.push(<SparkStageExecution key={key} includePartialAggregation />);
      i++;
    } else if (line.trim() === "[spark-job-hierarchy]") {
      blocks.push(<SparkExecutionHierarchy key={key} variant="job" />);
      i++;
    } else if (line.trim() === "[spark-stage-execution]") {
      blocks.push(<SparkStageExecution key={key} />);
      i++;
    } else if (line.trim() === "[spark-execution-counts]") {
      blocks.push(<SparkExecutionCounts key={key} />);
      i++;
    } else if (line.trim() === "[spark-practical-execution]") {
      blocks.push(<SparkPracticalExecution key={key} />);
      i++;
    } else if (line.trim() === "[spark-task-waves]") {
      blocks.push(<SparkTaskWaves key={key} />);
      i++;
    } else if (line.trim() === "[spark-task-execution]") {
      blocks.push(<SparkTaskExecution key={key} />);
      i++;
    } else if (/^#{1,6} /.test(line)) {
      blocks.push(<h4 key={key} className="pt-2 text-sm font-bold text-neutral-900">{line.replace(/^#+ /, "")}</h4>);
      i++;
    } else if (/^\d+\. /.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) items.push(lines[i++].replace(/^\d+\. /, ""));
      blocks.push(<ol key={key} className="list-decimal space-y-2 pl-5 marker:font-semibold marker:text-neutral-500">{items.map((item, itemIndex) => <li key={itemIndex}>{inline(item)}</li>)}</ol>);
    } else if (line.startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++;
      blocks.push(<pre key={key} className="overflow-x-auto rounded-xl bg-neutral-900 p-5 text-xs leading-6 text-neutral-100"><code>{code.join("\n")}</code></pre>);
    } else if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith("|")) {
        const row = lines[i++].split("|").slice(1, -1).map(cell => cell.trim());
        if (!row.every(cell => /^[-: ]+$/.test(cell))) rows.push(row);
      }
      blocks.push(<div key={key} role="region" aria-label={tableLabel} tabIndex={0} className="overflow-x-auto rounded-xl border border-neutral-200 focus-visible:outline-2 focus-visible:outline-amber-500">
        <table className="w-full min-w-[450px] text-left text-[13px] leading-6">
          <thead className="bg-neutral-900 text-white"><tr>{rows[0].map(cell => <th key={cell} scope="col" className="px-4 py-3">{inline(cell)}</th>)}</tr></thead>
          <tbody>{rows.slice(1).map((row, rowIndex) => <tr key={rowIndex} className="border-t border-neutral-200 even:bg-neutral-50"><th scope="row" className="px-4 py-3 align-top font-semibold text-neutral-900">{inline(row[0])}</th>{row.slice(1).map((cell, index) => <td key={index} className="px-4 py-3 align-top">{inline(cell)}</td>)}</tr>)}</tbody>
        </table>
      </div>);
    } else if (line.startsWith("- ")) {
      const items: string[] = [];
      while (i < lines.length && lines[i].startsWith("- ")) items.push(lines[i++].slice(2));
      blocks.push(<ul key={key} className="list-disc space-y-2 pl-5 marker:text-neutral-400">{items.map((item, itemIndex) => <li key={itemIndex}>{inline(item)}</li>)}</ul>);
    } else if (line.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) quote.push(lines[i++].replace(/^> ?/, ""));
      blocks.push(<blockquote key={key} className="space-y-4 border-l-2 border-amber-400 pl-4 text-neutral-800">{quote.join("\n").split(/\n\s*\n/).map((paragraph, paragraphIndex) => <p key={paragraphIndex}>{inline(paragraph)}</p>)}</blockquote>);
    } else {
      const paragraph: string[] = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !/^(```|\||- |>|#|\d+\. )/.test(lines[i]) && !/^\[(?:data-warehouse-diagram:|aws-|gcp-diagram:|spark-|kafka-reference:)/.test(lines[i].trim())) paragraph.push(lines[i++]);
      const value = paragraph.join(" ");
      blocks.push(<p key={key} className={/^(Important:|Key takeaway:)/.test(value) ? "rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-neutral-800" : undefined}>{inline(value)}</p>);
    }
  }
  return blocks;
}

const sections = content.split(/^#{2,3} /m).filter(Boolean).map(section => {
  const newline = section.indexOf("\n");
  return { title: section.slice(0, newline).trim(), body: section.slice(newline + 1) };
});

export default function SparkPerformanceAnswer() {
  return (
    <article className="overflow-hidden bg-white">
      <header className="bg-neutral-900 px-5 py-8 text-white sm:px-7"><h2 className="text-2xl font-black leading-tight tracking-tight sm:text-3xl">{sections[0].title}</h2></header>
      <div className="space-y-8 px-5 py-6 text-sm leading-7 text-neutral-600 sm:px-7 sm:py-8">
        <div className="space-y-4">{renderBody(sections[0].body)}</div>
        {sections.slice(1).map(section => <section key={section.title} className={section.title.startsWith("Interview-ready") ? "space-y-4 rounded-xl border border-amber-200 bg-amber-50/50 p-5 sm:p-6" : "space-y-4 border-t border-neutral-200 pt-6"}>
          <h3 className="text-base font-bold tracking-tight text-neutral-900">{section.title}</h3>
          {renderBody(section.body)}
        </section>)}
      </div>
    </article>
  );
}
