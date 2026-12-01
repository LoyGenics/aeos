/**
 * Shared contract TypeScript types and canonical formatting helpers for
 * `@aeos/execution`. All shapes mirror their authoritative JSON Schemas in
 * `packages/contracts/schemas/`.
 */

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type DataOrigin = 'production' | 'research' | 'synthetic_fixture';
export type BackendContract = 'model_execution' | 'agent_session';
export type RunStatus = 'completed' | 'failed' | 'cancelled' | 'timed_out' | 'blocked';
/** A lesson's structured recommendation (experience-lesson-version.v1, ADR-0020): data, never an instruction. */
export interface LessonRecommendation {
  action: 'prefer' | 'require' | 'avoid' | 'forbid';
  subject: string;
}
export type UsageKind =
  | 'input_tokens'
  | 'output_tokens'
  | 'cached_input_tokens'
  | 'tool_calls'
  | 'wall_clock_seconds'
  | 'cost'
  | 'gpu_seconds'
  | 'sandbox_seconds'
  | 'subscription_quota';
export type UsageMeasurement = 'actual' | 'estimated' | 'allocated_subscription' | 'unknown';
export type UsageSource = 'provider_telemetry' | 'runner_measurement' | 'control_plane_estimate' | 'manual';
export type UsagePhase =
  | 'retrieval'
  | 'inference'
  | 'tool_calls'
  | 'rework'
  | 'validation'
  | 'learning'
  | 'storage'
  | 'retry';
export type EpisodeUsagePhase = 'validation' | 'learning' | 'storage';
export type RedactedKind = 'secret' | 'credential' | 'personal_data' | 'customer_data' | 'provider_internal';

export const RISK_LEVEL_ORDER: ReadonlyArray<RiskLevel> = ['low', 'medium', 'high', 'critical'];

export function compareRiskLevel(a: RiskLevel, b: RiskLevel): number {
  return RISK_LEVEL_ORDER.indexOf(a) - RISK_LEVEL_ORDER.indexOf(b);
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Formats a Date as canonical UTC second precision: YYYY-MM-DDTHH:MM:SSZ. */
export function toUtcSecondTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Formats a Date as canonical UTC date: YYYY-MM-DD. */
export function toUtcDate(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Formats a non-negative finite number as a normalized decimal string with no
 * leading zeros and no trailing fractional zeros: `^(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$`.
 */
export function formatNormalizedDecimal(value: number, maxFractionDigits = 3): string {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Expected a non-negative finite number, got ${value}`);
  }
  if (value === 0) return '0';
  const fixed = value.toFixed(maxFractionDigits);
  if (!fixed.includes('.')) return fixed;
  const trimmed = fixed.replace(/\.?0+$/, '');
  return trimmed === '' || trimmed === '-0' ? '0' : trimmed;
}

export interface Seal {
  algorithm: 'sha256-canonical-json';
  digest: string;
}

export interface ExecutionBackend {
  schema: 'aeos.execution-backend/v1';
  key: string;
  display_name: string;
  contract: BackendContract;
  provider: string;
  integration: {
    kind: 'provider_api' | 'local_cli' | 'remote_runner' | 'local_model' | 'internal_runtime';
    entrypoint?: string;
    client_version_verified?: string | null;
  };
  availability: {
    status: 'available' | 'unavailable' | 'unverified';
    reason: string;
    verified_at: string | null;
    evidence: string[];
  };
  authentication: {
    methods: Array<'api_key' | 'oauth' | 'subscription_login' | 'service_account' | 'none'>;
    credential_boundary: 'control_plane_secret_store' | 'runner_local' | 'provider_managed';
  };
  execution_modes: Array<'interactive' | 'headless' | 'streaming' | 'batch'>;
  workspace: {
    required: boolean;
    isolation: Array<'none' | 'git_worktree' | 'container' | 'microvm' | 'remote_sandbox'>;
    concurrent_writers: false;
  };
  tools: string[];
  events: {
    structured: boolean;
    format: 'none' | 'json' | 'ndjson_stream' | 'sse' | 'provider_sdk';
    partial_messages?: boolean;
  };
  session: {
    continuity: 'none' | 'resume_by_id' | 'provider_managed';
    interruption: 'none' | 'process_signal' | 'api_cancel';
  };
  models: {
    selectable: boolean;
    pinned_versions_supported?: boolean;
  };
  usage_telemetry: {
    tokens: 'actual' | 'estimated' | 'none';
    cost: 'actual' | 'estimated' | 'allocated_subscription' | 'none';
    quota_visibility: 'none' | 'partial' | 'full';
  };
  limits: Array<{
    kind: string;
    description: string;
  }>;
  terms: {
    unattended_use: 'permitted' | 'not_permitted' | 'unverified';
    notes: string;
    source_urls?: string[];
  };
}

export interface AgentRunRequest {
  schema: 'aeos.agent-run-request/v1';
  id: string;
  execution_id: string;
  created_at: string;
  data_origin: DataOrigin;
  scope: {
    enterprise_id: string;
    company_id: string;
    company_key: string;
    work_order_id: string;
    agent_id: string;
    agent_handle: string;
  };
  backend_key: string;
  contract: BackendContract;
  governing_risk: RiskLevel;
  standards_lock_digest: string;
  context_packet_ref: {
    id: string;
    digest: string;
  };
  workspace: {
    repository_ref: string;
    base_revision: string;
    isolation_mode: 'git_worktree' | 'container' | 'microvm' | 'remote_sandbox';
    concurrent_writers: false;
  };
  objective: string;
  requirements_refs: string[];
  acceptance_criteria_refs: string[];
  constraints: string[];
  tool_policy: {
    allowed_tools: string[];
    network_egress: 'denied' | 'allowlist' | 'unrestricted';
    /** Required and non-empty when network_egress is allowlist. */
    allowed_hosts?: string[];
    approval_required_tools: string[];
  };
  budgets: {
    cost_limit: string;
    currency: string;
    token_limit: number | null;
    max_wall_clock_minutes: number;
    max_retries: number;
    max_tool_calls: number;
  };
  pre_action_prediction_required: boolean;
  handoff_from: {
    prior_execution_id: string;
    prior_backend_key: string;
    summary: string;
    artifact_digests: string[];
  } | null;
}

export interface RunArtifact {
  id: string;
  kind: string;
  path: string;
  digest: string;
  size_bytes: number;
}

export interface RunTestEvidence {
  command: string;
  exit_code: number;
  passed: boolean;
  output_digest: string;
  captured_at: string;
}

export interface RunFailure {
  code: string;
  message: string;
  retryable: boolean;
}

export interface AgentRunResult {
  schema: 'aeos.agent-run-result/v1';
  execution_id: string;
  request_id: string;
  completed_at: string;
  data_origin: DataOrigin;
  status: RunStatus;
  execution_metadata_digest: string;
  impact_prediction_refs: Array<{
    prediction_id: string;
    digest: string;
    received_at: string | null;
  }>;
  workspace_outcome: {
    head_revision: string;
    patch_digest: string | null;
    changed_files: string[];
    commits: string[];
  } | null;
  artifacts: RunArtifact[];
  test_evidence: RunTestEvidence[];
  decisions: string[];
  unresolved_questions: string[];
  verified_summary: string;
  failure: RunFailure | null;
}

export type PredictionTargetKind =
  | 'file'
  | 'module'
  | 'endpoint'
  | 'table'
  | 'job'
  | 'config'
  | 'contract'
  | 'ui_component';

export interface PredictionTarget {
  kind: PredictionTargetKind;
  ref: string;
}

export interface ImpactPrediction {
  schema: 'aeos.impact-prediction/v1';
  id: string;
  scope: {
    enterprise_id: string;
    company_id: string | null;
    company_key: string | null;
    work_order_id: string | null;
    execution_id: string;
  };
  recorded_at: string;
  recorded_by: {
    handle: string;
    agent_id: string | null;
  };
  risk_level: RiskLevel;
  depth: 'light' | 'standard' | 'deep';
  change_summary: string;
  repository_revision: string;
  targets: PredictionTarget[];
  predicted_effects: Array<{
    id: string;
    target: PredictionTarget;
    effect: string;
    category: 'functional' | 'data_integrity' | 'api_contract' | 'security' | 'performance' | 'operational';
    likelihood: 'low' | 'medium' | 'high';
    confidence: 'low' | 'medium' | 'high';
    evidence_refs: Array<{
      kind: 'code_reference' | 'dependency_analysis' | 'test' | 'documentation' | 'prior_experience' | 'contract';
      ref: string;
    }>;
  }>;
  invariants_at_risk: Array<{
    id: string;
    statement: string;
    source: 'business_rule' | 'db_constraint' | 'api_contract' | 'security_policy' | 'test' | 'documentation';
  }>;
  existing_tests: Array<{
    ref: string;
    covers: string[];
  }>;
  missing_tests: Array<{
    description: string;
    would_detect: string[];
  }>;
  uncertainty: string;
  supersedes: {
    id: string;
    digest: string;
  } | null;
  seal: Seal;
}

export interface UsageItem {
  kind: UsageKind;
  amount: string | null;
  unit: string;
  measurement: UsageMeasurement;
  source: UsageSource;
  phase: UsagePhase;
  rate_card_ref?: string | null;
}

export interface ExecutionMetadata {
  schema: 'aeos.execution-metadata/v1';
  execution_id: string;
  started_at: string;
  ended_at: string | null;
  scope: {
    enterprise_id: string;
    company_id: string | null;
    company_key: string | null;
    agent_handle: string;
    agent_id: string | null;
    work_order_id: string | null;
  };
  backend: {
    key: string;
    contract: BackendContract;
    client_version: string | null;
  };
  model: {
    provider: string;
    requested: string;
    resolved: string | null;
    pinned: boolean;
    parameters?: Partial<
      Record<
        | 'temperature'
        | 'top_p'
        | 'top_k'
        | 'max_tokens'
        | 'max_output_tokens'
        | 'effort'
        | 'reasoning_effort'
        | 'thinking_budget'
        | 'seed'
        | 'stop',
        string | number | boolean
      >
    >;
  };
  harness: {
    name: string;
    version: string;
    prompt_template_digest?: string | null;
    tools: string[];
    memory_mode: 'none' | 'episodic' | 'experience_graph' | 'consequence_aware' | 'other';
    experience_refs: Array<{
      kind: 'episode' | 'lesson';
      id: string;
      version: number;
      digest: string;
      disclosure_level: 'insight' | 'relations' | 'evidence' | 'trace';
    }>;
    /** Context packet received and sha256 of the context text placed in the model input (ADR-0019). */
    context_supply?: {
      context_packet: { id: string; digest: string };
      supplied_digest: string;
    };
    skip_experience: boolean;
    standards_lock_digest: string | null;
    /** Standards lock and instruction files compiled into the worktree, verified before and after the session (ADR-0030). */
    standards_pin?: StandardsPinRecord;
    /** Repository code placed in the model input as a data_only block, and what was refused (ADR-0033). */
    code_context?: CodeContextRecord;
  };
  repository: {
    ref: string;
    revision: string;
    dirty: boolean;
  };
  environment: {
    os: string;
    arch: string;
    runtimes: Array<{ name: string; version: string }>;
    container_image_digest?: string | null;
  };
  budgets: {
    token_limit: number | null;
    cost_limit: string | null;
    currency: string;
    max_wall_clock_minutes: number;
    max_retries: number;
  };
  usage: UsageItem[];
  research: {
    data_origin: DataOrigin;
    experiment_id: string | null;
    condition: string | null;
    track: 'model_capability' | 'adaptive_agent' | null;
    seed: number | null;
  };
  /** What the runtime actually enforced (ADR-0021); absent on records written before it. */
  enforcement?: ExecutionEnforcement;
  /** Deterministic skill evaluations of the structured output this execution produced (ADR-0030); advisory. */
  skill_evaluations?: SkillEvaluationRecord[];
}

/** Files compiled from the standards registry into an agent worktree (ADR-0011, ADR-0030). */
export interface StandardsPinRecord {
  registry_digest: string;
  lock_digest: string;
  instructions_digest: string;
  files: Array<{ path: string; sha256: string }>;
}

/** Which output named a file delivered as code context (ADR-0033). */
export type CodeContextSource = 'architect_plan' | 'impact_prediction' | 'prediction_test';

/** Why a named file was not delivered as code context (ADR-0033). */
export type CodeSliceRefusal =
  | 'invalid_path'
  | 'outside_worktree'
  | 'git_internal'
  | 'secret_like'
  | 'not_found'
  | 'symlink'
  | 'not_a_file'
  | 'too_large'
  | 'binary'
  | 'ignored'
  | 'budget';

/** One file excerpt placed in a model input (path, line range, blob id at the base revision, digest of what was delivered). */
export interface DeliveredCodeSlice {
  id: string;
  path: string;
  start_line: number;
  end_line: number;
  total_lines: number;
  blob: string;
  digest: string;
  bytes: number;
  estimated_tokens: number;
  truncated: boolean;
  redacted: boolean;
  sources: CodeContextSource[];
}

/** `execution-metadata.v1` `harness.code_context` (ADR-0033). */
export interface CodeContextRecord {
  supplied_digest: string;
  base_revision: string;
  budget: { max_total_tokens: number; max_slice_tokens: number; max_slices: number };
  estimated_tokens: number;
  slices: DeliveredCodeSlice[];
  refused: Array<{ path: string; source: CodeContextSource; reason: CodeSliceRefusal }>;
}

export type SkillEvaluationSubject = 'requirements_analysis' | 'impact_prediction' | 'verification_report';

/** One deterministic skill evaluator run on a real output (ADR-0030). Advisory evidence, never a gate. */
export interface SkillEvaluationRecord {
  skill_key: string;
  skill_version: string;
  skill_digest: string;
  skill_status: 'candidate' | 'verified' | 'deprecated';
  evaluator: string;
  subject: SkillEvaluationSubject;
  subject_digest: string;
  verdict: 'pass' | 'fail';
  findings: string[];
  effect: 'advisory';
}

export type WorkflowBudgetStage = 'business_analyst' | 'solution_architect' | 'impact_prediction' | 'engineer_session';
export type BudgetCostMeasurement = 'actual' | 'estimated' | 'allocated_subscription' | 'unknown';

/** One reservation of the workflow budget ledger (ADR-0030). */
export interface WorkflowBudgetEntry {
  key: string;
  stage: WorkflowBudgetStage;
  execution_id: string | null;
  status: 'reserved' | 'reconciled' | 'released' | 'refused';
  reserved_tokens: number;
  token_cap: number | null;
  reserved_cost: string | null;
  cost_cap: string | null;
  charged_tokens: number | null;
  charged_cost: string | null;
  token_measurement: 'actual' | 'estimated' | 'unknown' | null;
  cost_measurement: BudgetCostMeasurement | null;
  basis: 'reported' | 'rate_card' | 'subscription' | 'reservation' | 'remaining_budget' | 'not_charged' | null;
}

/** Workflow-wide budget ledger as recorded in `enforcement.workflow_budget` (ADR-0030). */
export interface WorkflowBudgetRecord {
  workflow_ref: string;
  limits: { token_limit: number | null; cost_limit: string | null; currency: string };
  entries: WorkflowBudgetEntry[];
  totals: {
    charged_tokens: number;
    charged_cost: string;
    cost_by_measurement: Record<BudgetCostMeasurement, string>;
    unknown_token_calls: number;
    unknown_cost_calls: number;
  };
  state: 'open' | 'exhausted';
  refusal: string | null;
}

// ------------------------------------------------------------------ Enforcement record (ADR-0021)

export type LimitName =
  | 'cost_limit'
  | 'token_limit'
  | 'max_turns'
  | 'max_tool_calls'
  | 'max_wall_clock_minutes'
  | 'max_retries'
  | 'command_timeout_seconds';

/**
 * One configured limit and whether anything outside the model enforces it.
 * `runtime` requires a named mechanism; `advisory` means configured but not enforced.
 */
export type LimitEnforcement =
  | { name: LimitName; value: string; enforcement: 'runtime'; mechanism: string }
  | { name: LimitName; value: string; enforcement: 'advisory'; mechanism: null }
  | { name: LimitName; value: null; enforcement: 'not_set'; mechanism: null };

export interface AgentSessionEnforcement {
  workspace: 'git_worktree' | 'container' | 'microvm' | 'remote_sandbox';
  shell: 'sandboxed' | 'removed' | 'not_allowed' | 'unsandboxed';
  shell_sandbox: string | null;
  network_egress: 'denied' | 'allowlist' | 'unrestricted';
  network_enforced: boolean;
  file_tools_confined: boolean;
}

export interface CommandResourceLimits {
  memory_bytes: number;
  cpus: string;
  pids_limit: number;
  read_only_root: boolean;
  capabilities_dropped: boolean;
  no_new_privileges: boolean;
  non_root_user: boolean;
  host_environment_forwarded: false;
}

export interface CommandsEnforcement {
  isolation: 'container' | 'host' | 'none';
  network: 'none' | 'egress' | 'host' | null;
  workspace_mount: 'read_write' | 'read_only' | null;
  image: string | null;
  image_digest: string | null;
  resources: CommandResourceLimits | null;
  timeout_seconds: number | null;
  host_execution_reason: string | null;
}

export interface ExecutionEnforcement {
  agent_session: AgentSessionEnforcement | null;
  commands: CommandsEnforcement;
  limits: LimitEnforcement[];
  /** Workflow-wide budget ledger (ADR-0030). */
  workflow_budget?: WorkflowBudgetRecord;
}

export interface RequirementsAnalysis {
  schema: 'aeos.requirements-analysis/v1';
  request_summary: string;
  scope: string;
  requirements: Array<{
    id: string;
    statement: string;
    priority: 'must' | 'should' | 'could';
    source: 'requester' | 'business_analyst' | 'policy' | 'architecture';
  }>;
  acceptance_criteria: Array<{
    id: string;
    statement: string;
    requirement_ids: string[];
    verification: {
      method: 'automated_test' | 'build' | 'static_analysis' | 'manual_review' | 'measurement' | 'demo';
      evidence: string;
    };
  }>;
  assumptions: string[];
  constraints: string[];
  out_of_scope: string[];
  open_questions: Array<{
    question: string;
    blocking: boolean;
    answer?: string | null;
  }>;
}

export interface VerificationReport {
  schema: 'aeos.verification-report/v1';
  work_order_ref: string;
  author: string;
  reviewer: string;
  verdict: 'accepted' | 'rework_required' | 'rejected';
  criteria: Array<{
    ac_id: string;
    status: 'pass' | 'fail' | 'not_verified';
    evidence: Array<{
      kind: 'command' | 'artifact' | 'review';
      description: string;
      command?: string;
      exit_code?: number;
      output_sha256?: string;
      artifact_path?: string;
    }>;
  }>;
  findings: Array<{
    ac_id: string;
    severity: 'blocker' | 'major' | 'minor';
    description: string;
    suggested_fix: string;
  }>;
}

export interface EpisodeNode {
  kind:
    | 'step'
    | 'component'
    | 'invariant'
    | 'test'
    | 'regression'
    | 'lesson'
    | 'episode'
    | 'prediction'
    | 'predicted_effect';
  ref: string;
}

export interface EpisodePairedRun {
  revision: string;
  command: string;
  exit_code: number;
  output_digest: string;
}

export type EpistemicStatus = 'observed' | 'correlated' | 'inferred_mechanism' | 'experimentally_supported';
export type ConsequenceEffect = 'regressed' | 'recovered' | 'unaffected' | 'persistent_failure';

/** One link of a consequence chain (experience-episode.v1 `$defs/consequenceLink`). */
export interface ConsequenceLinkRecord {
  id: string;
  kind: 'dependency' | 'observation' | 'effect' | 'mechanism';
  from: string;
  to: string;
  check?: string | null;
  before?: 'pass' | 'fail' | null;
  after?: 'pass' | 'fail' | null;
  effect?: ConsequenceEffect | null;
  consequence?: 'direct' | 'indirect' | 'unknown' | null;
  via?: string[];
  epistemic_status: EpistemicStatus;
  evidence_refs: string[];
  alternative_explanations: string[];
  uncertainty: string;
  asserted_by: { type: 'agent' | 'human' | 'tool' | 'system'; id: string };
}

export interface ConsequenceChainRecord {
  id: string;
  initial_conditions: { repository_ref: string; base_revision: string; checks: Array<{ check: string; result: 'pass' | 'fail'; evidence_refs: string[] }> };
  action: { step_ref: string; components: string[]; symbols: string[]; head_revision: string; evidence_refs: string[] };
  links: ConsequenceLinkRecord[];
  predicted_effects: Array<{ ref: string; target: string; assessment: 'materialized' | 'partially_materialized' | 'not_materialized' | 'not_assessed' }>;
  corrective_action: { step_ref: string | null; summary: string; evidence_refs: string[] } | null;
  environmental_assumptions: string[];
}

export interface ConsequenceClaimRecord {
  chain_ref: string;
  repository_ref: string;
  action_components: string[];
  affected_components: string[];
  via_components: string[];
  checks: string[];
  effect: 'regressed' | 'recovered' | 'unaffected';
  epistemic_status: EpistemicStatus;
  link_refs: string[];
}

export interface EpisodeEvidenceItem {
  id: string;
  kind:
    | 'test_run'
    | 'build'
    | 'static_analysis'
    | 'diff'
    | 'log_excerpt'
    | 'reproduction'
    | 'patch_reversal'
    | 'baseline_comparison'
    | 'before_after_test'
    | 'dependency_analysis'
    | 'review'
    | 'measurement';
  ref: string;
  digest: string | null;
  command: string | null;
  exit_code: number | null;
  summary: string;
  captured_at: string;
  produced_by: {
    type: 'tool' | 'agent' | 'human' | 'external';
    execution_id: string | null;
    tool: string | null;
  };
  paired_runs?: EpisodePairedRun[];
}

export interface EpisodeRelation {
  id: string;
  type:
    | 'depends_on'
    | 'modified_by'
    | 'potentially_affects'
    | 'observed_after'
    | 'hypothesized_cause_of'
    | 'supported_cause_of'
    | 'violates_invariant'
    | 'detected_by_test'
    | 'prevented_by_test'
    | 'resolved_by'
    | 'contradicts_experience'
    | 'generalizes_to';
  from: EpisodeNode;
  to: EpisodeNode;
  evidence_level: 'observation' | 'hypothesis' | 'supported' | 'refuted' | 'inconclusive';
  evidence_refs: string[];
  rationale: string;
  asserted_by: {
    type: 'agent' | 'human' | 'tool' | 'system';
    id: string;
  };
}

export interface EpisodeRegression {
  id: string;
  description: string;
  detected_by: string;
  status: 'open' | 'resolved' | 'accepted_risk';
  related_relations: string[];
}

export interface EpisodeTimelineStep {
  id: string;
  kind: 'action' | 'observation' | 'verification' | 'repair' | 'decision';
  at: string;
  actor: string;
  execution_id: string | null;
  summary: string;
  targets: string[];
  patch_ref: string | null;
  evidence_refs: string[];
}

export interface EpisodePredictionAssessment {
  id: string;
  ref: string;
  result: 'materialized' | 'partially_materialized' | 'not_materialized' | 'unpredicted';
  regression_refs: string[];
  evidence_refs: string[];
}

export interface EpisodeUsageItem {
  execution_id: string | null;
  kind: UsageKind;
  amount: string | null;
  unit: string;
  measurement: UsageMeasurement;
  source: UsageSource;
  phase: EpisodeUsagePhase;
  rate_card_ref?: string | null;
}

export interface ExperienceEpisode {
  schema: 'aeos.experience-episode/v1';
  id: string;
  recorded_at: string;
  data_origin: DataOrigin;
  governing_risk: RiskLevel;
  scope: {
    enterprise_id: string;
    company_id: string | null;
    company_key: string | null;
    project_key: string | null;
    work_order_id: string | null;
    repository: {
      ref: string;
      base_revision: string;
      final_revision: string | null;
    };
  };
  agents: Array<{
    handle: string;
    agent_id: string | null;
    role_key: string | null;
    participation: 'author' | 'repairer' | 'reviewer' | 'advisor';
  }>;
  executions: Array<{
    execution_id: string;
    agent_handle: string;
    backend_key: string;
    model_resolved: string | null;
    harness_version: string;
    metadata_digest: string;
  }>;
  problem: {
    statement: string;
    requirement_refs: string[];
    constraints: string[];
    environment: Array<{ name: string; version: string | null }>;
  };
  predictions: Array<{
    prediction_id: string;
    digest: string;
    recorded_at: string;
    received_at: string | null;
  }>;
  prediction_assessments: EpisodePredictionAssessment[];
  timeline: EpisodeTimelineStep[];
  evidence: EpisodeEvidenceItem[];
  relations: EpisodeRelation[];
  regressions: EpisodeRegression[];
  outcome: {
    status: 'accepted' | 'rejected' | 'abandoned' | 'partially_resolved';
    verification: Array<{
      criterion_ref: string;
      result: 'pass' | 'fail' | 'not_verified';
      evidence_refs: string[];
    }>;
    verified_by: string | null;
  };
  candidate_lessons: Array<{
    id: string;
    status: 'candidate';
    statement: string;
    mechanism: string;
    evidence_level: 'hypothesis' | 'supported';
    supporting_relations: string[];
    applicability: {
      technologies: Array<{ name: string; range?: string }>;
      conditions: string[];
      not_applicable_when: string[];
    };
    limitations: string[];
    context?: string;
    consequence?: string;
    uncertainty?: string;
    evidence_refs?: string[];
    /** What the candidate would recommend, as data at its evidence level (never an instruction). */
    recommendation?: LessonRecommendation;
    /** Consequence claim distilled from a chain of this episode (ADR-0031). */
    consequence_chain?: ConsequenceClaimRecord;
  }>;
  /** Multi-step consequence chains of the episode's changes (ADR-0031). */
  consequence_chains?: ConsequenceChainRecord[];
  /** Experience supplied to each execution's model input (usefulness record, ADR-0019). */
  applied_experience?: Array<{
    execution_id: string;
    context_packet: { id: string; digest: string };
    supplied_digest: string;
    memory_mode: ExecutionMetadata['harness']['memory_mode'];
    skip_experience: boolean;
    refs: ExecutionMetadata['harness']['experience_refs'];
  }>;
  known_limitations: string[];
  usage: EpisodeUsageItem[];
  access: {
    classification: 'internal' | 'confidential' | 'restricted';
    visibility: 'work_order' | 'company' | 'enterprise';
    shareable_across_companies: boolean;
  };
  retention: {
    policy: string;
    retain_until: string | null;
    legal_hold: boolean;
  };
  redaction: {
    applied: boolean;
    redactor: string | null;
    redacted_kinds: RedactedKind[];
  };
  provenance: {
    version: number;
    recorded_by: {
      type: 'human' | 'ai' | 'service' | 'system';
      id: string;
    };
    source: string;
    supersedes: {
      episode_id: string;
      version: number;
      digest: string;
    } | null;
  };
  seal: Seal;
}
