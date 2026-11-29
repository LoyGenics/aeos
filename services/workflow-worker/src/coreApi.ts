import type { ConnectionRecord, ExecutionBackend } from '@aeos/execution';

/**
 * Minimal typed client for the core-api endpoints the worker uses. core-api
 * stays the owner of Work Order and run state; the worker only reports to it.
 */

export class CoreApiError extends Error {
  readonly status: number;
  readonly slug: string | null;
  readonly detail: string | null;

  constructor(method: string, path: string, status: number, problem: Record<string, unknown> | null) {
    const title = typeof problem?.['title'] === 'string' ? problem['title'] : 'request failed';
    const detail = typeof problem?.['detail'] === 'string' ? problem['detail'] : null;
    super(`core-api ${method} ${path} -> ${status} ${title}${detail ? `: ${detail}` : ''}`);
    this.name = 'CoreApiError';
    this.status = status;
    this.slug = typeof problem?.['type'] === 'string' ? String(problem['type']).split('/').pop() ?? null : null;
    this.detail = detail;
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

/** `IntelligenceSerializer.lesson` (GET/POST /api/v1/experience/lessons). */
export interface LessonRecord {
  id: string;
  company_id: string | null;
  source_episode_id: string | null;
  key: string;
  version: number;
  distillation_level: 'L1' | 'L2' | 'L3';
  status: 'candidate' | 'evaluated' | 'verified' | 'promoted' | 'monitored' | 'deprecated' | 'retired';
  evidence_level: 'hypothesis' | 'supported';
  title: string;
  mechanism: string;
  applicability: Record<string, unknown>;
  limitations: unknown[];
  evaluation_evidence: Record<string, unknown>;
  promoted_registry_item_key: string | null;
  created_at: string;
  updated_at: string;
}

/** LessonCreateRequest. core-api always creates lessons as `candidate`. */
export interface CreateLessonBody {
  company_key: string;
  source_episode_id: string;
  key: string;
  version: number;
  distillation_level: 'L1' | 'L2' | 'L3';
  evidence_level: 'hypothesis' | 'supported';
  title: string;
  mechanism: string;
  applicability: Record<string, unknown>;
  limitations: string[];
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

  /** Records a candidate lesson. The worker never transitions lessons (verification is a human lifecycle step). */
  createLesson(body: CreateLessonBody): Promise<LessonRecord> {
    return this.request('POST', '/api/v1/experience/lessons', body);
  }
}
