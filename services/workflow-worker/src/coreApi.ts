import { context, propagation, type Span } from '@opentelemetry/api';
import type { ConsequenceApplicability } from '@aeos/contracts';
import type { ConnectionRecord, ExecutionBackend, ExperienceEpisode } from '@aeos/execution';
import { inSpan, SpanKind, urlTemplate } from './telemetry.ts';

/**
 * Minimal typed client for the core-api endpoints the worker uses. core-api
 * stays the owner of Work Order and run state; the worker only reports to it.
 */

export class CoreApiError extends Error {
  readonly status: number;
  readonly slug: string | null;
  readonly detail: string | null;
  /** Stable problem codes from `errors.problems` (e.g. lesson gates, ADR-0020); empty when none were returned. */
  readonly problems: string[];

  constructor(method: string, path: string, status: number, problem: Record<string, unknown> | null) {
    const title = typeof problem?.['title'] === 'string' ? problem['title'] : 'request failed';
    const detail = typeof problem?.['detail'] === 'string' ? problem['detail'] : null;
    super(`core-api ${method} ${path} -> ${status} ${title}${detail ? `: ${detail}` : ''}`);
    this.name = 'CoreApiError';
    this.status = status;
    this.slug = typeof problem?.['type'] === 'string' ? String(problem['type']).split('/').pop() ?? null : null;
    this.detail = detail;
    const errors = problem?.['errors'];
    const codes = errors && typeof errors === 'object' ? (errors as Record<string, unknown>)['problems'] : undefined;
    this.problems = Array.isArray(codes) ? codes.filter((code): code is string => typeof code === 'string') : [];
  }

  /** 4xx responses (other than 408/429) will not succeed on retry. */
  get permanent(): boolean {
    return this.status >= 400 && this.status < 500 && this.status !== 408 && this.status !== 429;
  }
}

/** `company_ref` as serialized by core-api: no id (use getCompany for it). */
export interface CompanyRef {
  key: string;
  name?: string;
}

export interface CompanyDetail {
  id: string;
  key: string;
  name: string;
}

export interface WorkOrderDetail {
  id: string;
  key: string;
  title: string;
  description: string | null;
  state: string;
  company: CompanyRef;
  risk_classification: 'low' | 'medium' | 'high' | 'critical';
  /** ADR-0040: used in every routing decision of the run and taken by its episodes; validated by the worker. */
  data_classification: string;
  required_capabilities?: string[];
  requirements: Array<{ id: string; statement?: string; text?: string }>;
  acceptance_criteria: Array<{ id: string; statement?: string; text?: string }>;
  /** Authoritative assignment binding for practice Work Orders. */
  academy_practice?: {
    assignment_id: string;
    learner: { id: string; handle: string };
    learner_eligible: boolean;
  };
  /** work-order.v1 budget (currency, limit, max_wall_clock_minutes, ...). */
  budget?: Record<string, unknown>;
  /** Reason code of the current block (`clarification_required`, ADR-0032). */
  blocked_reason_code?: string | null;
}

/** `WorkOrderClarification` (ADR-0032): the current revision of a Business Analyst question. */
export interface WorkOrderClarificationRecord {
  id: string;
  work_order_key: string;
  sequence: number;
  label: string;
  revision: number;
  supersedes_clarification_id: string | null;
  status: 'open' | 'answered';
  question: string;
  blocking: boolean;
  asked_by: { agent_run_id: string; agent: { id: string; handle: string; display_name: string; status: string } };
  analysis_digest: string;
  asked_at: string;
  answer: string | null;
  answered_by: { principal_id: string; display_name: string } | null;
  answered_at: string | null;
  history: unknown[];
}

/** Body of POST /api/v1/work_orders/{key}/clarifications: the analysis the run recorded. */
export interface RecordClarificationsBody {
  agent_run_id: string;
  requirements_analysis: unknown;
}

export interface AgentDetail {
  id: string;
  handle: string;
  display_name: string;
  status: string;
  role: { key: string; title: string } | null;
  company: CompanyRef | null;
}

export interface AgentRunSummary {
  id: string;
  work_order_key: string;
  backend_key: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'timed_out' | 'blocked';
  governing_risk: 'low' | 'medium' | 'high' | 'critical';
  standards_lock_digest: string;
  context_packet_digest: string | null;
  execution_metadata_digest?: string | null;
}

/** An experience episode as core-api serves it (the document is `payload`). */
export interface EpisodeRecord {
  id: string;
  episode_id: string;
  version: number;
  company_id: string | null;
  work_order_id?: string | null;
  data_origin: string;
  digest: string;
  recorded_at?: string;
  payload: ExperienceEpisode;
}

export interface AgentInteractionBody {
  source_agent_run_id: string;
  kind: 'handoff' | 'review';
  artifact_digests: string[];
}

export interface ImpactPredictionRecord {
  prediction_id: string;
  digest: string;
  risk_level: string;
  recorded_at: string;
  received_at: string;
  payload: unknown;
}

export interface ExecutionRequestRecord {
  id: string;
  work_order_key: string;
  status: 'queued' | 'claimed' | 'started' | 'rejected';
  repository_key: string;
  agents: { business_analyst: string; architect: string; engineer: string; qa: string };
  model: string | null;
  /** The requester asked for a run without prior experience (memory "none", ADR-0019). */
  skip_experience: boolean;
  claimed_by_principal_id: string | null;
  workflow_id: string | null;
}

export interface ExecutionBackendSummary {
  key: string;
  availability_status: string;
  unattended_use: string;
  descriptor: ExecutionBackend;
}

export interface CreateAgentRunBody {
  id: string;
  work_order_key: string;
  agent_handle: string;
  backend_key: string;
  governing_risk?: string;
  standards_lock_digest?: string;
  context_packet?: unknown;
}

export interface CompleteAgentRunBody {
  status: 'completed' | 'failed' | 'cancelled' | 'timed_out' | 'blocked';
  execution_metadata: unknown;
  result_payload?: unknown;
  failure?: unknown;
}

/** `stale`: past its review date, never supplied until a person re-verifies it (ADR-0031). */
export type LessonStatus = 'candidate' | 'evaluated' | 'verified' | 'promoted' | 'monitored' | 'stale' | 'deprecated' | 'retired' | 'rejected';

/** LessonRecommendation: data, never an instruction (ADR-0020). */
export interface LessonRecommendation {
  action: 'prefer' | 'require' | 'avoid' | 'forbid';
  subject: string;
}

/** LessonEvaluationSummary: a recorded held-out evaluation (ADR-0020). */
export interface LessonEvaluationSummary {
  id: string;
  lesson_version: number;
  lesson_digest: string;
  evaluator_principal_id: string;
  passed: boolean;
  case_count: number;
  passed_case_count: number;
  regression_count: number;
  applied_case_count: number;
  outcome_problems: string[];
  learning_cost: Array<{ kind: string; unit: string; measurement: string; amount: string | null; entries: number }>;
  digest: string;
  evaluated_at: string;
}

/** `CompanyRef` as serialized by core-api in scheduling and radar records. */
export interface CompanyRefRecord {
  key: string;
  name: string;
  short_name: string;
  kind: 'holding' | 'subsidiary';
  color?: string | null;
}

export type ScheduleTargetKind = 'work_order_template' | 'technology_radar_scan' | 'evolution_expire_temporary';

/** `ScheduleOccurrence` (ADR-0023): one firing of a schedule, leased to a worker by `claim`. */
export interface ScheduleOccurrenceRecord {
  id: string;
  schedule_id: string;
  schedule_name: string;
  company: CompanyRefRecord;
  occurrence_key: string;
  trigger: 'schedule' | 'event' | 'manual';
  scheduled_for: string;
  trigger_event_id: string | null;
  status: 'pending' | 'claimed' | 'succeeded' | 'failed' | 'skipped' | 'cancelled';
  attempts: number;
  max_attempts: number;
  next_attempt_at: string | null;
  claimed_by_principal_id: string | null;
  claimed_at: string | null;
  lease_expires_at: string | null;
  finished_at: string | null;
  committed_cost_usd: string;
  work_order_key: string | null;
  radar_scan_id: string | null;
  result: Record<string, unknown>;
  last_error: string | null;
  skip_reason: string | null;
  /** Typed as string: a newer core-api may know target kinds this worker does not. */
  target_kind: string;
  target: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export type RadarSourceKind = 'npm_registry' | 'rubygems_api' | 'github_releases' | 'osv_advisories';

/** `RadarSource`: a public endpoint a person authorized for a company's radar scans. */
export interface RadarSourceRecord {
  id: string;
  company: CompanyRefRecord;
  key: string;
  name: string;
  kind: string;
  base_url: string;
  status: 'active' | 'retired';
  note: string | null;
  authorized_by_principal_id: string;
  authorized_by_display: string;
  authorized_at: string;
  retired_at: string | null;
  created_at: string;
}

export interface RadarRingCountsRecord {
  adopt: number;
  trial: number;
  assess: number;
  hold: number;
}

/** `RadarScanDetail` returned after recording a scan. */
export interface RadarScanRecord {
  id: string;
  company: CompanyRefRecord;
  repository_key: string;
  status: 'completed' | 'partial' | 'failed';
  schedule_occurrence_id: string | null;
  started_at: string;
  finished_at: string;
  dependencies_found: number;
  entries_recorded: number;
  errors_count: number;
  ring_counts: RadarRingCountsRecord;
  recorded_by_principal_id: string;
  created_at: string;
  report: Record<string, unknown>;
  report_markdown: string;
}

/** ExperienceLesson — `IntelligenceSerializer.lesson` (GET/POST /api/v1/experience/lessons). */
export interface LessonRecord {
  id: string;
  company_id: string | null;
  source_episode_id: string | null;
  key: string;
  /** Current immutable content version; pin it with `digest`. */
  version: number;
  /** sha256 of the canonical aeos.experience-lesson-version/v1 document of `version`. */
  digest: string;
  distillation_level: 'L0' | 'L1' | 'L2' | 'L3';
  status: LessonStatus;
  evidence_level: 'hypothesis' | 'supported';
  data_origin: 'production' | 'research';
  title: string;
  mechanism: string;
  applicability: Record<string, unknown>;
  limitations: string[];
  recommendation: LessonRecommendation | null;
  /** Deprecated: always `{}` for lessons written under ADR-0020. */
  evaluation_evidence: Record<string, unknown>;
  evaluation: LessonEvaluationSummary | null;
  promoted_registry_item_key: string | null;
  registry_ref: { registry_item_version_id: string; item_type: 'standard' | 'skill' | 'golden_path'; key: string; version: string; digest: string } | null;
  author_principal_id: string | null;
  verified_by_principal_id: string | null;
  verified_at: string | null;
  /** Date by which a person must re-verify the lesson (set at verification, ADR-0031). */
  review_by: string | null;
  /** Evaluated by core-api at read: past the review date (or status `stale`); never supplied to agents. */
  stale: boolean;
  /** Highest classification of the source episodes (ADR-0040); a Work Order classified lower never receives the lesson. */
  source_classification: string;
  /** Latest retention date (YYYY-MM-DD) of the source episodes; null without sources or when one is kept indefinitely. */
  evidence_retain_until: string | null;
  /** Every source episode is past its retention date (evaluated by core-api at read): never reused. */
  evidence_expired: boolean;
  open_contradiction_count: number;
  created_at: string;
  updated_at: string;
}

/** aeos.experience-lesson-version/v1, stored verbatim; its canonical digest is the version's `digest`. */
export interface LessonVersionDocument extends Record<string, unknown> {
  schema: 'aeos.experience-lesson-version/v1';
  lesson_id: string;
  version: number;
}

/** ExperienceLessonDetail (GET /api/v1/experience/lessons/{id}). */
export interface LessonDetailRecord extends LessonRecord {
  source_episode_ids: string[];
  versions: Array<{
    version: number;
    distillation_level: string;
    change_kind: string;
    rolled_back_to_version: number | null;
    registry_item_version_id: string | null;
    created_by_principal_id: string | null;
    digest: string;
    document: LessonVersionDocument;
    created_at: string;
  }>;
  evaluations: unknown[];
  events: unknown[];
  contradictions: unknown[];
  outcomes: LessonOutcomeRecord[];
}

/** What the run received and what was observed afterwards (ADR-0031); never a causal claim. */
export interface LessonOutcomeAttribution {
  lesson_version?: number;
  lesson_digest?: string;
  disclosure_level?: string | null;
  context_packet?: { id: string; digest: string } | null;
  supplied_digest?: string | null;
  episode_digest?: string;
  outcome_status?: string;
  consequence?: ConsequenceApplicability | null;
  association?: 'helped' | 'harmed' | 'no_observable_effect';
  basis?: string[];
  causal?: false;
}

/** LessonOutcome. */
export interface LessonOutcomeRecord {
  id: string;
  pinned_version: number;
  /** Digest of the pinned version (null for outcomes recorded before ADR-0031). */
  pinned_digest: string | null;
  attribution: LessonOutcomeAttribution;
  agent_run_id: string;
  episode_id: string;
  regressed: boolean;
  regression_count: number;
  action: 'none' | 'deprecated';
  recorded_by_principal_id: string | null;
  observed_at: string;
}

/** 201 body of POST /api/v1/experience/lessons/{id}/outcomes. */
export interface LessonOutcomeResponse {
  outcome: LessonOutcomeRecord;
  decision: { flagged: boolean; reason: 'consecutive_regressions' | 'regression_rate' | null; total: number; regressions: number; consecutive: number };
  lesson: LessonRecord;
}

/** LessonCreateRequest as the worker sends it. core-api always creates lessons as `candidate` at version 1. */
export interface CreateLessonBody {
  company_key: string;
  source_episode_ids: string[];
  key: string;
  version: 1;
  distillation_level: 'L0' | 'L1';
  evidence_level: 'hypothesis' | 'supported';
  /** Must match the source episodes (production and research never mix). */
  data_origin: 'production' | 'research';
  title: string;
  mechanism: string;
  applicability: Record<string, unknown>;
  limitations: string[];
  recommendation?: LessonRecommendation;
}

/** Body of POST /api/v1/experience/lessons/{id}/outcomes: a completed run that pinned the lesson and the recorded episode including it. */
export interface LessonOutcomeBody {
  agent_run_id: string;
  /** core-api record id of the episode (`ExperienceEpisodeRecord.id`), not the episode document id. */
  episode_id: string;
}

export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

const CORRELATION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

export class CoreApiClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchFn: FetchFn;
  private readonly correlationId: () => string | undefined;

  /**
   * `correlationId` names the unit of work a request belongs to (the Temporal workflow id inside an
   * activity). Core-api stamps it on every outbox event the request writes (STD-OPS-001), so one
   * workflow's events share a correlation id. Values outside a conservative token format are dropped.
   */
  constructor(options: { baseUrl: string; token: string; fetchFn?: FetchFn; correlationId?: () => string | undefined }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.token = options.token;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.correlationId = options.correlationId ?? (() => undefined);
  }

  /**
   * One client span per request (ADR-0038) with the method, a path template and the status code
   * only; when tracing is on, the W3C `traceparent` of that span travels with the correlation id.
   */
  private request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);
    return inSpan(`core-api ${method}`, SpanKind.CLIENT, {
      'http.request.method': method,
      'url.template': urlTemplate(url.pathname),
      'server.address': url.hostname,
      ...(url.port ? { 'server.port': Number(url.port) } : {}),
    }, (span) => this.send<T>(method, path, body, span));
  }

  private async send<T>(method: 'GET' | 'POST', path: string, body: unknown, span: Span): Promise<T> {
    const correlationId = this.correlationId();
    const traceHeaders: Record<string, string> = {};
    propagation.inject(context.active(), traceHeaders);
    const response = await this.fetchFn(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/json',
        ...(correlationId && CORRELATION_ID.test(correlationId) ? { 'X-Correlation-Id': correlationId } : {}),
        ...traceHeaders,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    span.setAttribute('http.response.status_code', response.status);
    const text = await response.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!response.ok) {
      throw new CoreApiError(method, path, response.status, parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null);
    }
    return (parsed as { data: T }).data;
  }

  getEnterprise(): Promise<{ id: string; key: string; name: string }> {
    return this.request('GET', '/api/v1/enterprise');
  }

  getRegistry(): Promise<{ digest: string | null; registry_version: string | null }> {
    return this.request('GET', '/api/v1/registry');
  }

  getCompany(key: string): Promise<CompanyDetail> {
    return this.request('GET', `/api/v1/companies/${encodeURIComponent(key)}`);
  }

  getWorkOrder(key: string): Promise<WorkOrderDetail> {
    return this.request('GET', `/api/v1/work_orders/${encodeURIComponent(key)}`);
  }

  getAgent(handle: string): Promise<AgentDetail> {
    return this.request('GET', `/api/v1/agents/${encodeURIComponent(handle)}`);
  }

  listExecutionBackends(): Promise<ExecutionBackendSummary[]> {
    return this.request('GET', '/api/v1/execution_backends');
  }

  /** Active AI connections visible to the worker (ADR-0022); an older control plane without the endpoint has none. */
  async listAiConnections(): Promise<ConnectionRecord[]> {
    try {
      return await this.request<ConnectionRecord[]>('GET', '/api/v1/ai_connections?status=active');
    } catch (error) {
      if (error instanceof CoreApiError && error.status === 404) return [];
      throw error;
    }
  }

  async findAgentRun(id: string): Promise<AgentRunSummary | null> {
    try {
      return await this.request<AgentRunSummary>('GET', `/api/v1/agent_runs/${encodeURIComponent(id)}`);
    } catch (error) {
      if (error instanceof CoreApiError && error.status === 404) return null;
      throw error;
    }
  }

  recordImpactPrediction(runId: string, prediction: unknown): Promise<ImpactPredictionRecord> {
    return this.request('POST', `/api/v1/agent_runs/${encodeURIComponent(runId)}/impact_predictions`, { prediction });
  }

  async listImpactPredictions(runId: string): Promise<ImpactPredictionRecord[]> {
    const run = await this.request<{ impact_predictions?: ImpactPredictionRecord[] }>('GET', `/api/v1/agent_runs/${encodeURIComponent(runId)}`);
    return run.impact_predictions ?? [];
  }

  createAgentRun(body: CreateAgentRunBody): Promise<AgentRunSummary> {
    return this.request('POST', '/api/v1/agent_runs', body);
  }

  completeAgentRun(id: string, body: CompleteAgentRunBody): Promise<AgentRunSummary> {
    return this.request('POST', `/api/v1/agent_runs/${encodeURIComponent(id)}/complete`, body);
  }

  cancelAgentRun(id: string, reason: string): Promise<AgentRunSummary> {
    return this.request('POST', `/api/v1/agent_runs/${encodeURIComponent(id)}/cancel`, { reason });
  }

  /** Reports that a completed run's output was passed to this run (ADR-0026 amendment); replays return 200. */
  recordAgentInteraction(targetRunId: string, body: AgentInteractionBody): Promise<{ id: string; kind: string }> {
    return this.request('POST', `/api/v1/agent_runs/${encodeURIComponent(targetRunId)}/interactions`, body);
  }

  /** Liveness of an active run this worker executes; core-api refuses terminal runs with 422. */
  heartbeatAgentRun(id: string): Promise<AgentRunSummary & { heartbeat_at: string | null }> {
    return this.request('POST', `/api/v1/agent_runs/${encodeURIComponent(id)}/heartbeat`, {});
  }

  /** `reasonCode` (ADR-0032): `clarification_required` with event `block` only. */
  transitionWorkOrder(key: string, event: string, reason: string, reasonCode?: 'clarification_required'): Promise<{ work_order: { key: string; state: string } }> {
    return this.request('POST', `/api/v1/work_orders/${encodeURIComponent(key)}/transitions`, { event, reason, ...(reasonCode ? { reason_code: reasonCode } : {}) });
  }

  /** Current Business Analyst questions and answers of a Work Order (ADR-0032); a control plane without the endpoint has none. */
  async listClarifications(key: string): Promise<WorkOrderClarificationRecord[]> {
    try {
      return await this.request<WorkOrderClarificationRecord[]>('GET', `/api/v1/work_orders/${encodeURIComponent(key)}/clarifications`);
    } catch (error) {
      if (error instanceof CoreApiError && error.status === 404) return [];
      throw error;
    }
  }

  /**
   * Records the unanswered open questions of the analysis a completed run recorded (ADR-0032);
   * core-api binds them to the run by the analysis digest. Replays return the recorded questions.
   */
  recordClarifications(key: string, body: RecordClarificationsBody): Promise<WorkOrderClarificationRecord[]> {
    return this.request('POST', `/api/v1/work_orders/${encodeURIComponent(key)}/clarifications`, body);
  }

  listExecutionRequests(status: ExecutionRequestRecord['status']): Promise<ExecutionRequestRecord[]> {
    return this.request('GET', `/api/v1/execution_requests?status=${status}`);
  }

  claimExecutionRequest(id: string): Promise<ExecutionRequestRecord> {
    return this.request('POST', `/api/v1/execution_requests/${encodeURIComponent(id)}/claim`, {});
  }

  startExecutionRequest(id: string): Promise<ExecutionRequestRecord> {
    return this.request('POST', `/api/v1/execution_requests/${encodeURIComponent(id)}/start`, {});
  }

  rejectExecutionRequest(id: string, reason: string): Promise<ExecutionRequestRecord> {
    return this.request('POST', `/api/v1/execution_requests/${encodeURIComponent(id)}/reject`, { reason });
  }

  /** Materializes due occurrences in core-api and leases the claimable ones to this worker (ADR-0023). */
  claimScheduleOccurrences(options: { limit?: number; lease_seconds?: number } = {}): Promise<ScheduleOccurrenceRecord[]> {
    return this.request('POST', '/api/v1/schedule_occurrences/claim', options);
  }

  /** Creates the Work Order of a leased work_order_template occurrence (exactly once) and completes it. */
  fireScheduledWorkOrder(id: string, attempt: number): Promise<ScheduleOccurrenceRecord> {
    return this.request('POST', `/api/v1/schedule_occurrences/${encodeURIComponent(id)}/work_order`, { attempt });
  }

  /** Runs the deterministic core-api operation of a leased occurrence (e.g. the expiry sweep) and completes it. */
  runScheduledOperation(id: string, attempt: number): Promise<ScheduleOccurrenceRecord> {
    return this.request('POST', `/api/v1/schedule_occurrences/${encodeURIComponent(id)}/operation`, { attempt });
  }

  /** Reports a failed attempt; core-api retries with backoff or fails the occurrence. */
  failScheduleOccurrence(id: string, attempt: number, error: string): Promise<ScheduleOccurrenceRecord> {
    return this.request('POST', `/api/v1/schedule_occurrences/${encodeURIComponent(id)}/fail`, { attempt, error });
  }

  listRadarSources(companyKey: string): Promise<RadarSourceRecord[]> {
    return this.request('GET', `/api/v1/technology_radar/sources?company=${encodeURIComponent(companyKey)}`);
  }

  /** Records a technology-radar-scan.v1 document (200 on an idempotent replay for the same occurrence, 201 when new). */
  recordRadarScan(companyKey: string, scan: unknown): Promise<RadarScanRecord> {
    return this.request('POST', '/api/v1/technology_radar/scans', { company_key: companyKey, scan });
  }

  listEpisodes(): Promise<Array<{ id: string; episode_id: string; version: number; digest: string }>> {
    return this.request('GET', '/api/v1/experience/episodes');
  }

  /** Episodes recorded for one Work Order, newest first (IntelligenceSerializer.episode, payload included). */
  listWorkOrderEpisodes(workOrderId: string): Promise<EpisodeRecord[]> {
    return this.request('GET', `/api/v1/experience/episodes?work_order_id=${encodeURIComponent(workOrderId)}`);
  }

  createEpisode(episode: unknown): Promise<{ id: string; episode_id: string; version: number; digest: string }> {
    return this.request('POST', '/api/v1/experience/episodes', { episode });
  }

  /**
   * Lessons the principal may see. With a Work Order key, core-api leaves out lessons that Work Order
   * may not receive (source classification above its own, evidence past retention; ADR-0040); the
   * worker still screens client-side (status, company, review date, classification, retention).
   */
  listLessons(forWorkOrderKey?: string): Promise<LessonRecord[]> {
    const query = forWorkOrderKey ? `?for_work_order=${encodeURIComponent(forWorkOrderKey)}` : '';
    return this.request('GET', `/api/v1/experience/lessons${query}`);
  }

  /** A lesson with every immutable version document (to verify the served digest of the version it supplies). */
  async findLesson(id: string): Promise<LessonDetailRecord | null> {
    try {
      return await this.request<LessonDetailRecord>('GET', `/api/v1/experience/lessons/${encodeURIComponent(id)}`);
    } catch (error) {
      if (error instanceof CoreApiError && error.status === 404) return null;
      throw error;
    }
  }

  /** Records a candidate lesson. The worker never transitions lessons (verification is a human lifecycle step). */
  createLesson(body: CreateLessonBody): Promise<LessonRecord> {
    return this.request('POST', '/api/v1/experience/lessons', body);
  }

  /** Reports the outcome of a run that pinned the lesson; core-api decides from recorded facts (ADR-0020 §6). */
  recordLessonOutcome(id: string, body: LessonOutcomeBody): Promise<LessonOutcomeResponse> {
    return this.request('POST', `/api/v1/experience/lessons/${encodeURIComponent(id)}/outcomes`, body);
  }
}
