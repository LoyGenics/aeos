export {
  compareRiskLevel,
  formatNormalizedDecimal,
  isUuid,
  RISK_LEVEL_ORDER,
  toUtcDate,
  toUtcSecondTimestamp,
} from './types.ts';
export type {
  AgentRunRequest,
  AgentRunResult,
  BackendContract,
  DataOrigin,
  EpisodeEvidenceItem,
  EpisodeNode,
  EpisodePairedRun,
  EpisodePredictionAssessment,
  EpisodeRegression,
  EpisodeRelation,
  EpisodeTimelineStep,
  EpisodeUsageItem,
  EpisodeUsagePhase,
  ExecutionBackend,
  ExecutionMetadata,
  ExperienceEpisode,
  ImpactPrediction,
  PredictionTarget,
  PredictionTargetKind,
  RedactedKind,
  RequirementsAnalysis,
  RiskLevel,
  RunArtifact,
  RunFailure,
  RunStatus,
  RunTestEvidence,
  Seal,
  UsageItem,
  UsageKind,
  UsageMeasurement,
  UsagePhase,
  UsageSource,
  VerificationReport,
} from './types.ts';

export {
  assertAgentRunRequest,
  assertAgentRunResult,
  assertExecutionBackend,
  assertExecutionMetadata,
  assertExperienceEpisode,
  assertImpactPrediction,
  assertRequirementsAnalysis,
  assertValidSchema,
  assertVerificationReport,
  contractsRoot,
  formatAjvErrors,
  getValidator,
  loadContractSchema,
  repoRoot,
  SCHEMAS,
  SchemaValidationError,
  validateAgentRunRequest,
  validateAgentRunResult,
  validateExecutionBackend,
  validateExecutionMetadata,
  validateExperienceEpisode,
  validateImpactPrediction,
  validateRequirementsAnalysis,
  validateSchema,
  validateVerificationReport,
} from './schemas.ts';
export type { SchemaKey } from './schemas.ts';

export {
  REDACTED_PLACEHOLDER,
  REDACTOR_VERSION,
  redactSecrets,
  redactSecretsWithReport,
} from './redactor.ts';
export type { RedactionReport } from './redactor.ts';

export {
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  ExecutionBackendRegistry,
  probeInstalledCliBackends,
} from './adapters.ts';
export {
  buildClaudeCodeArgs,
  buildClaudeCodePrompt,
  CLAUDE_CODE_BACKEND_KEY,
  claudeToolRules,
  ClaudeCodeSessionAdapter,
  usageFromResult,
} from './claudeCode.ts';
export type { ClaudeCodeAdapterOptions, PredictionInput } from './claudeCode.ts';
export { depthForRisk, predictImpactWithClaude, predictionPrompt } from './claudePrediction.ts';
export type { ClaudePredictionResult } from './claudePrediction.ts';
export {
  buildStructuredCallMetadata,
  ClaudeBusinessAnalyst,
  ClaudeSolutionArchitect,
  ClaudeStructuredCallError,
  planFromArchitectOutput,
  runClaudeStructured,
  toModelSchema,
} from './claudeAgents.ts';
export type { ClaudeStructuredCallOptions, ClaudeStructuredResult, PlanningAgentOptions, StructuredCallMetadataInput, WorkOrderBrief } from './claudeAgents.ts';
export { assertModelContextForRequest, assertModelContextIntegrity, harnessContextFields, ModelContextError } from './modelContext.ts';
export type { SuppliedModelContext } from './modelContext.ts';
export { distillCandidateLessons } from './distill.ts';
export type { CandidateLesson, DistillationInput, DistillComparison } from './distill.ts';
export type {
  AgentSessionAdapter,
  AgentSessionContext,
  AgentSessionEvent,
  AgentSessionOutcome,
  BackendRejection,
  BackendSelectionCriteria,
  BackendSelectionResult,
  CliProbeCommandResult,
  CliVersionProbeFn,
  DataSensitivity,
  ModelExecutionAdapter,
  ModelExecutionRequest,
  ModelExecutionResponse,
  ModelMessage,
  ModelProviderTelemetry,
  ModelStopReason,
  RequiredBackendCapabilities,
} from './adapters.ts';

export {
  activeWorktreeExecutionIds,
  createIsolatedWorktree,
  REVISION_REF_PREFIX,
  revisionRefFor,
  WorktreeLease,
} from './workspace.ts';
export type {
  CreateWorktreeOptions,
  GitCommitAuthor,
  PinStandardsOptions,
  WorktreeOutcome,
} from './workspace.ts';

export {
  DEFAULT_HARNESS_NAME,
  DEFAULT_HARNESS_VERSION,
  InMemoryPredictionReceiptStore,
  LocalRunner,
  PREDICTION_REQUIRED_ERROR_CODE,
  runCommandInWorkspace,
  sealImpactPrediction,
} from './runner.ts';
export type {
  ImpactPredictionReceipt,
  ImpactPredictionReceiptStore,
  LocalRunnerConfig,
  LocalRunOptions,
  LocalRunOutput,
  LocalRunResearchConfig,
  RunCommandOptions,
  UnsignedImpactPrediction,
  WorkspaceCommandResult,
} from './runner.ts';

export {
  detectBeforeAfterRegressions,
  IndependentVerificationError,
  PipelineStageError,
  runSoftwareCompanyVerticalSlice,
  SyntheticFixtureCaptureError,
} from './pipeline.ts';
export type {
  AgentIdentity,
  ArchitecturalPlan,
  BeforeAfterComparison,
  BeforeAfterRegressionReport,
  BusinessAnalystAgent,
  BusinessAnalystInput,
  EngineerStageParticipant,
  PlannedVerificationCommand,
  QaStageParticipant,
  SolutionArchitectAgent,
  SolutionArchitectInput,
  VerticalSliceInput,
  VerticalSliceResult,
  VerticalSliceScope,
} from './pipeline.ts';
