export {
  applyFiles,
  commitFiles,
  computeDatasetDigest,
  createSandboxRepository,
  DATASET_SCHEMA,
  DatasetError,
  DATASETS_ROOT,
  hiddenRoots,
  loadDataset,
  taskById,
  trackedFiles,
  transferTaskIds,
} from './dataset.ts';
export type { ConsequenceProbe, CorpusEpisode, CorpusLesson, Dataset, DatasetTask, HiddenTask, OracleCheck, OracleCheckKind, TaskRole, VisibleTask } from './dataset.ts';
export { evaluateOracle, ORACLE_DIR, runVisibleChecks, verifyTaskConsequences } from './oracle.ts';
export type { ConsequenceVerification, OracleCheckResult, OracleEvaluation } from './oracle.ts';
export { checkContextForLeakage, checkControlledExperienceSources, checkRepositoryForLeakage, checkStreamExperienceSources } from './leakage.ts';
export type { LeakageProblem } from './leakage.ts';
export {
  codeRevisionStatus,
  fileDigest,
  HARNESS_NAME,
  HARNESS_VERSION,
  lockExperimentManifest,
  ManifestLockError,
  PROTOCOL_PATH,
  registrySnapshotDigest,
  stableUuid,
  verifyManifestForRun,
} from './manifest.ts';
export type { Arm, EvaluationMode, ExperimentManifest, ManifestCondition, ManifestDraft, ResearchTenant, RunPlan } from './manifest.ts';
export { corpusPools, episodeFromRun, lessonsFromRun, prepareArmContext } from './arms.ts';
export type { ArmContext, ExperiencePools, ResearchEpisode, ResearchLesson } from './arms.ts';
export { datasetPlan, datasetRequirements, executeTask, prepareRunContext, RESEARCH_AGENTS } from './execute.ts';
export type { EngineerFactory, EngineerFactoryInput, PreparedContext, TaskExecution } from './execute.ts';
export { isExecuted, planSchedule, runExperiment } from './runner.ts';
export type { EvidenceClass, ExperimentExecution, RunExperimentOptions, RunnerProgress, RunRecord, RunStatus, RunSummary, StopReason } from './runner.ts';
export { analyzeExperiment, BOOTSTRAP_RESAMPLES, PRIMARY_METRIC } from './analysis.ts';
export type { ArmMetrics, Comparison, ExperimentAnalysis, FindingStatus } from './analysis.ts';
export { binomialCdf, clopperPearson95, dec, decOrNull, exactSignTest, seededShuffle } from './stats.ts';
export { pairedTaskPower, requiredDiscordantPairs, requiredForRatePrecision, requiredPairedTasks, signTestCriticalValue, signTestPower } from './power.ts';
export type { SampleSizePlan } from './power.ts';
export { buildExperimentResult, runsToCsv, verifyResultSeal, writeBundle } from './result.ts';
export type { ExperimentResult } from './result.ts';
export { renderReport } from './report.ts';
export { assertResearchDocument, RESEARCH_SCHEMAS, ResearchContractError, validateResearchDocument } from './schemas.ts';
