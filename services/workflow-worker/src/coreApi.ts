import type { ExecutionBackend } from '@aeos/execution';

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
  required_capabilities?: string[];
  requirements: Array<{ id: string; statement?: string; text?: string }>;
  acceptance_criteria: Array<{ id: string; statement?: string; text?: string }>;
  /** work-order.v1 budget (currency, limit, max_wall_clock_minutes, ...). */
  budget?: Record<string, unknown>;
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

export type LessonStatus = 'candidate' | 'evaluated' | 'verified' | 'promoted' | 'monitored' | 'deprecated' | 'retired' | 'rejected';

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

/** LessonOutcome. */
export interface LessonOutcomeRecord {
  id: string;
  pinned_version: number;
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

export class CoreApiClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchFn: FetchFn;

  constructor(options: { baseUrl: string; token: string; fetchFn?: FetchFn }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.token = options.token;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const response = await this.fetchFn(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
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

  transitionWorkOrder(key: string, event: string, reason: string): Promise<{ work_order: { key: string; state: string } }> {
    return this.request('POST', `/api/v1/work_orders/${encodeURIComponent(key)}/transitions`, { event, reason });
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

  listEpisodes(): Promise<Array<{ id: string; episode_id: string; version: number; digest: string }>> {
    return this.request('GET', '/api/v1/experience/episodes');
  }

  createEpisode(episode: unknown): Promise<{ id: string; episode_id: string; version: number; digest: string }> {
    return this.request('POST', '/api/v1/experience/episodes', { episode });
  }

  /** Every lesson the principal may see; the worker filters client-side (status, company, applicability). */
  listLessons(): Promise<LessonRecord[]> {
    return this.request('GET', '/api/v1/experience/lessons');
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
