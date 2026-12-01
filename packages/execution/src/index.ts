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
  AgentSessionEnforcement,
  CommandResourceLimits,
  CommandsEnforcement,
  ExecutionEnforcement,
  LimitEnforcement,
  LimitName,
  BackendContract,
  DataOrigin,
  ConsequenceChainRecord,
  ConsequenceClaimRecord,
  ConsequenceEffect,
  ConsequenceLinkRecord,
  EpisodeEvidenceItem,
  EpistemicStatus,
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
  LessonRecommendation,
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
  BudgetCostMeasurement,
  SkillEvaluationRecord,
  SkillEvaluationSubject,
  StandardsPinRecord,
  CodeContextRecord,
  CodeContextSource,
  CodeSliceRefusal,
  DeliveredCodeSlice,
  WorkflowBudgetEntry,
  WorkflowBudgetRecord,
  WorkflowBudgetStage,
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
  parseClaudeAuthStatus,
  parseCodexLoginStatus,
  probeCliBackends,
  probeInstalledCliBackends,
} from './adapters.ts';
export type { CliAuthStatus, CliBackendProbe } from './adapters.ts';
export {
  blendedPricePerMTok,
  candidatesFromRecords,
  DATA_CLASSIFICATIONS,
  DEFAULT_RETRY_POLICY,
  exceedsDataClassification,
  executeWithFallback,
  isDataClassification,
  KNOWN_BACKEND_CAPABILITIES,
  routeTask,
  RoutingExhaustedError,
  RoutingRefusedError,
  smoothedSuccessRate,
  TASK_CAPABILITIES,
} from './router.ts';
export type {
  AttemptRecord,
  BackendRecord,
  BillingMode,
  CandidateRejection,
  ConnectionAuthMethod,
  ConnectionHealth,
  ConnectionQuota,
  ConnectionRecord,
  FallbackOptions,
  RankedCandidate,
  RejectionCode,
  RetryPolicy,
  RoutingCandidate,
  RoutingDecision,
  RoutingRequest,
  TaskCapability,
} from './router.ts';
export { extractJsonDocument, minimalCliEnv, parseJsonLine, runCliProcess } from './cliProcess.ts';
export type { CliProcessResult, RunCliOptions, SpawnFn } from './cliProcess.ts';
export {
  buildCodexExecArgs,
  CODEX_CLI_BACKEND_KEY,
  CODEX_UNCONFINED_READS_REASON,
  CodexCliSessionAdapter,
  codexSandboxFor,
  codexSessionEnforcement,
  CodexStructuredCallError,
  runCodexStructured,
  usageFromCodexTurns,
} from './codexCli.ts';
export type { CodexCliOptions, CodexSandbox, CodexStructuredOptions } from './codexCli.ts';
export {
  buildGeminiArgs,
  GEMINI_AUTH_EXIT_CODE,
  GEMINI_CLI_BACKEND_KEY,
  geminiExitMeaning,
  GEMINI_NO_MCP_SENTINEL,
  geminiAllowedTools,
  GeminiCliSessionAdapter,
  geminiPolicyToml,
  geminiSessionEnforcement,
  geminiShellMode,
  GeminiStructuredCallError,
  runGeminiStructured,
  usageFromGeminiJsonStats,
  usageFromGeminiStreamStats,
} from './geminiCli.ts';
export type { GeminiCliOptions, GeminiStructuredOptions } from './geminiCli.ts';
export {
  ANTHROPIC_API_VERSION,
  ANTHROPIC_MAX_CACHE_BREAKPOINTS,
  AnthropicMessagesAdapter,
  GeminiGenerateContentAdapter,
  ModelCallError,
  OPENAI_COMPATIBLE_PRESETS,
  OpenAiCompatibleChatAdapter,
  usageFromModelTelemetry,
} from './httpModels.ts';
export type { FetchLike, HttpModelAdapterOptions, OpenAiCompatibleOptions, OpenAiCompatiblePreset } from './httpModels.ts';
export { ElevenLabsSpeechAdapter, OpenAiImageGenerationAdapter } from './media.ts';
export type {
  ImageGenerationAdapter,
  ImageGenerationRequest,
  ImageGenerationResult,
  MediaAdapterOptions,
  MediaArtifact,
  SpeechSynthesisAdapter,
  SpeechSynthesisRequest,
  SpeechSynthesisResult,
} from './media.ts';
export {
  advisoryLimit,
  buildClaudeSandboxSettings,
  buildDockerRunArgs,
  CLAUDE_SANDBOX_CREDENTIAL_PATHS,
  CLAUDE_SANDBOX_DENIED_ENV,
  CommandSandboxError,
  CommandSandboxUnavailableError,
  commandTimeoutLimit,
  DEFAULT_STACK_IMAGES,
  defaultContainerUser,
  defaultImageForRepository,
  DockerCommandSandbox,
  HostCommandSandbox,
  mergeLimits,
  minimalHostEnv,
  NO_COMMANDS_ENFORCEMENT,
  parseMemoryBytes,
  probeDocker,
  runtimeLimit,
} from './sandbox.ts';
export type {
  ClaudeSandboxSettingsInput,
  CommandRunIsolation,
  CommandSandbox,
  DockerCommandSandboxOptions,
  DockerProbeResult,
  DockerRunSpec,
  HostCommandSandboxOptions,
  SandboxRunOptions,
  WorkspaceAccess,
} from './sandbox.ts';
export {
  buildClaudeCodeArgs,
  buildClaudeCodePrompt,
  CLAUDE_CODE_BACKEND_KEY,
  claudeGitPointerDenyRules,
  claudeReadDenyRules,
  claudeSessionEnforcement,
  claudeToolRules,
  ClaudeCodeSessionAdapter,
  maxBudgetUsdFor,
  planClaudeReadConfinement,
  planClaudeSession,
  usageFromResult,
} from './claudeCode.ts';
export type {
  ClaudeBashSandboxMode,
  ClaudeCodeAdapterOptions,
  ClaudeReadConfinement,
  ClaudeReadConfinementPlan,
  ClaudeSessionPlan,
  ClaudeSessionPlanInput,
  PredictionInput,
} from './claudeCode.ts';
export { depthForRisk, predictImpact, predictImpactWithClaude, predictionPrompt } from './claudePrediction.ts';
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
export type {
  ClaudeStructuredCallOptions,
  ClaudeStructuredResult,
  PlanningAgentOptions,
  StructuredCaller,
  StructuredCallMetadataInput,
  StructuredCallResult,
  WorkOrderBrief,
} from './claudeAgents.ts';
export {
  assertCodeContextIntegrity,
  buildCodeContext,
  CodeContextError,
  codeContextBudget,
  codeContextTargets,
  DEFAULT_MAX_CODE_SLICES,
  isSecretLikePath,
  MAX_CODE_BLOB_BYTES,
  MAX_CODE_SLICE_TOKENS,
  normalizeCodeTargetPath,
} from './codeContext.ts';
export type { BuildCodeContextInput, CodeContextBudget, CodeContextTarget, SuppliedCodeContext } from './codeContext.ts';
export { assertModelContextForRequest, assertModelContextIntegrity, harnessContextFields, ModelContextError, quoteRequestText, stablePrefixText, withDisclosureCheck } from './modelContext.ts';
export type { DisclosureCheck, ModelDisclosureStage, SuppliedModelContext } from './modelContext.ts';
export { distillCandidateLessons, distillUnsuccessfulRunLessons } from './distill.ts';
export {
  analyzeStaticDependencies,
  buildConsequenceChain,
  checkFiles,
  consequenceClaims,
  DEPENDENCY_SCAN_LIMITS,
  dependencyPath,
  PATCH_REVERSAL_LIMITS,
  runPatchReversals,
} from './consequence.ts';
export type { ConsequenceChainInput, ConsequenceComparison, DependencyAnalysis, DependencyEdge, PatchReversalRun, RecordedReversal } from './consequence.ts';
export type { CandidateLesson, DistillationInput, DistillComparison, UnsuccessfulRunInput } from './distill.ts';
export type {
  AgentSessionAdapter,
  AgentSessionContext,
  AgentSessionEnforcementReport,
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
  PromptCacheUsage,
  RequiredBackendCapabilities,
} from './adapters.ts';

export {
  activeWorktreeExecutionIds,
  createIsolatedWorktree,
  hostGitEnvironment,
  REVISION_REF_PREFIX,
  revisionRefFor,
  StandardsPinError,
  WorktreeIntegrityError,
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
  ClarificationRequiredError,
  DEFAULT_ENGINEER_BUDGETS,
  detectBeforeAfterRegressions,
  IndependentVerificationError,
  PipelineStageError,
  runSoftwareCompanyVerticalSlice,
  SyntheticFixtureCaptureError,
  unansweredQuestions,
} from './pipeline.ts';
export type {
  UnansweredQuestion,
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
  UnsuccessfulEngineerEpisode,
  VerticalSliceInput,
  VerticalSliceResult,
  VerticalSliceScope,
} from './pipeline.ts';

export {
  BudgetExhaustedError,
  decimalToMicros,
  estimateTokenCount,
  MeteredSessionAdapter,
  meterStructuredCaller,
  microsToDecimal,
  normalizeDecimalString,
  sessionUsageOf,
  WORKFLOW_BUDGET_LEDGER_SCHEMA,
  WorkflowBudgetLedger,
  ANTHROPIC_PROMPT_CACHE_MULTIPLIERS,
} from './budgetLedger.ts';
export type {
  BudgetCostSource,
  BudgetReservationRequest,
  MeteredCallOptions,
  MeteredStructuredCaller,
  WorkflowBudgetState,
} from './budgetLedger.ts';
export {
  CLAUDE_CODE_CLI_CONTEXT_CAP,
  modelContextLimits,
  UNKNOWN_MODEL_CONTEXT_WINDOW,
} from './modelLimits.ts';
export type { ContextLimitBasis, ModelContextLimits } from './modelLimits.ts';
export {
  createSkillOutputEvaluator,
  EVALUATOR_FOR_SUBJECT,
  loadSkillOutputEvaluator,
  standardsRegistryDigest,
} from './skillEvidence.ts';
export type { SkillOutputEvaluator } from './skillEvidence.ts';
