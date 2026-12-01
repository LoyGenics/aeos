import {
  keepPreviousData,
  QueryCache,
  QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api, ApiError, type QueryParams, type SuccessData } from './client';
import { fetchSession, signIn, signOut, type SignInCredentials } from './session';
import { useWorldProjectionStream } from './worldStream';
import type {
  AgentRunCreateRequest,
  AiConnection,
  AiConnectionCreateRequest,
  CompanyBudgetSetRequest,
  OperationsGraph,
  CustomerRequestCreateRequest,
  CustomerRequestPlanSubmission,
  Approval,
  ExecutionRequest,
  ExecutionRequestAgents,
  StandingApprovalPolicy,
  Capability,
  LessonCreateRequest,
  LessonRegistryRefRequest,
  LessonReviseRequest,
  LessonStatus,
  LifecycleState,
  RegistryGoldenPath,
  RegistrySkill,
  RegistryStandard,
  Role,
  SearchResult,
  SessionResponse,
  WorkOrderCreateRequest,
  WorkOrderSummary,
  WorkOrderDataClassificationRequest,
  WorkOrderTransitionRequest,
} from './types';

export const queryKeys = {
  session: ['session'] as const,
  enterprise: ['enterprise'] as const,
  companies: ['companies'] as const,
  company: (key: string) => ['companies', key] as const,
  orgUnit: (key: string) => ['org-units', key] as const,
  agents: (params: AgentsParams) => ['agents', 'list', params] as const,
  agent: (handle: string) => ['agents', 'detail', handle] as const,
  roles: (params: RolesParams) => ['roles', params] as const,
  capabilities: (params: CapabilitiesParams) => ['capabilities', params] as const,
  capabilityMatch: (capabilities: string) => ['capabilities', 'match', capabilities] as const,
  search: (q: string) => ['search', q] as const,
  blueprintImports: ['blueprint-imports'] as const,
  auditEvents: ['audit-events'] as const,
  registry: ['registry', 'summary'] as const,
  registryStandards: (params: RegistryStandardsParams) => ['registry', 'standards', params] as const,
  registrySkills: ['registry', 'skills'] as const,
  registryGoldenPaths: ['registry', 'golden-paths'] as const,
  workOrders: (params: WorkOrdersParams) => ['work-orders', 'list', params] as const,
  orgUnitWorkOrders: (params: WorkOrdersParams) => ['work-orders', 'org-unit', params] as const,
  workOrder: (key: string) => ['work-orders', 'detail', key] as const,
  customerRequests: (params: CustomerRequestsParams) => ['customer-requests', 'list', params] as const,
  customerRequest: (key: string) => ['customer-requests', 'detail', key] as const,
  allocationSuggestions: (capabilities: string, company: string) => ['allocation', capabilities, company] as const,
  approvals: (params: ApprovalsParams) => ['approvals', params] as const,
  executionRequests: (workOrderKey: string) => ['execution-requests', workOrderKey] as const,
  clarifications: (workOrderKey: string) => ['work-orders', 'clarifications', workOrderKey] as const,
  standingApprovalPolicies: ['standing-approval-policies'] as const,
  executionBackends: ['execution-backends'] as const,
  aiConnections: (status: 'active' | 'retired') => ['ai-connections', status] as const,
  agentRuns: (params: AgentRunsParams) => ['agent-runs', 'list', params] as const,
  agentRun: (id: string) => ['agent-runs', 'detail', id] as const,
  finops: (params: FinopsParams) => ['finops', params] as const,
  companyBudgets: (params: CompanyBudgetsParams) => ['finops', 'company-budgets', params] as const,
  budgetAlerts: (params: BudgetAlertsParams) => ['finops', 'budget-alerts', params] as const,
  episodes: (params: EpisodesParams) => ['experience', 'episodes', params] as const,
  lessons: (params: LessonsParams) => ['experience', 'lessons', params] as const,
  /** Under the lessons prefix, so every lesson mutation refreshes lists and details alike. */
  lesson: (id: string) => ['experience', 'lessons', 'detail', id] as const,
  proposals: (params: ProposalsParams) => ['evolution', 'proposals', params] as const,
  capabilityGaps: (params: CapabilityGapsParams) => ['evolution', 'capability-gaps', params] as const,
  sprawlReport: (params: SprawlReportParams) => ['evolution', 'sprawl-report', params] as const,
  performance: (params: PerformanceParams) => ['evolution', 'performance', params] as const,
  agentPerformance: (handle: string) => ['agents', 'performance', handle] as const,
  agentCapabilityProfile: (handle: string) => ['agents', 'capability-profile', handle] as const,
  agentLatestRun: (handle: string) => ['agents', 'latest-run', handle] as const,
  experiments: (params: ExperimentsParams) => ['research', 'experiments', params] as const,
  worldScene: (params: WorldSceneParams) => ['world', 'scene', params] as const,
  worldProjection: (params: WorldProjectionParams) => ['world', 'projection', params] as const,
  workGraph: (params: WorkGraphParams) => ['operations', 'work-graph', params] as const,
  interactionGraph: (params: InteractionGraphParams) => ['operations', 'interaction-graph', params] as const,
  experienceGraph: (params: ExperienceGraphParams) => ['operations', 'experience-graph', params] as const,
  organizationChanges: (params: OrganizationChangesParams) => ['operations', 'organization-changes', params] as const,
  workOrderTrace: (key: string) => ['operations', 'trace', key] as const,
  workOrderInvestigation: (key: string) => ['operations', 'investigation', key] as const,
};

export type AgentsParams = QueryParams<'/api/v1/agents'>;
export type RolesParams = QueryParams<'/api/v1/roles'>;
export type CapabilitiesParams = QueryParams<'/api/v1/capabilities'>;
export type RegistryStandardsParams = QueryParams<'/api/v1/registry/standards'>;
export type WorkOrdersParams = QueryParams<'/api/v1/work_orders'>;
export type CustomerRequestsParams = QueryParams<'/api/v1/customer_requests'>;
export type ApprovalsParams = QueryParams<'/api/v1/approvals'>;
export type AgentRunsParams = QueryParams<'/api/v1/agent_runs'>;
export type FinopsParams = QueryParams<'/api/v1/finops/summary'>;
export type CompanyBudgetsParams = QueryParams<'/api/v1/finops/company_budgets'>;
export type BudgetAlertsParams = QueryParams<'/api/v1/finops/budget_alerts'>;
export type EpisodesParams = QueryParams<'/api/v1/experience/episodes'>;
export type LessonsParams = QueryParams<'/api/v1/experience/lessons'>;
export type ProposalsParams = QueryParams<'/api/v1/evolution/proposals'>;
export type CapabilityGapsParams = QueryParams<'/api/v1/evolution/capability_gaps'>;
export type SprawlReportParams = QueryParams<'/api/v1/evolution/sprawl_report'>;
export type PerformanceParams = QueryParams<'/api/v1/evolution/performance'>;
export type ExperimentsParams = QueryParams<'/api/v1/research/experiments'>;
export type WorldSceneParams = QueryParams<'/api/v1/world/scene'>;
export type WorldProjectionParams = QueryParams<'/api/v1/world/projection'>;
export type WorkGraphParams = QueryParams<'/api/v1/operations/work_graph'>;
export type InteractionGraphParams = QueryParams<'/api/v1/operations/interaction_graph'>;
export type ExperienceGraphParams = QueryParams<'/api/v1/operations/experience_graph'>;
export type OrganizationChangesParams = QueryParams<'/api/v1/operations/organization_changes'>;
export type OrganizationChangesPage = SuccessData<'/api/v1/operations/organization_changes', 'get'>;

export const SEARCH_MIN_LENGTH = 2;
export const AGENTS_PER_PAGE = 50;
export const AUDIT_PAGE_SIZE = 50;

/** Shared QueryClient: a 401 anywhere drops the session so the sign-in screen shows. */
export function createQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (error instanceof ApiError && error.status === 401 && query.queryKey[0] !== queryKeys.session[0]) {
          client.setQueryData(queryKeys.session, null);
        }
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        refetchOnWindowFocus: false,
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status < 500) return false;
          return failureCount < 2;
        },
      },
      mutations: { retry: false },
    },
  });
  return client;
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

export function useSession() {
  return useQuery({
    queryKey: queryKeys.session,
    queryFn: ({ signal }) => fetchSession(signal),
    staleTime: Infinity,
    retry: false,
  });
}

export function useSignIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (credentials: SignInCredentials) => signIn(credentials),
    onSuccess: (session: SessionResponse) => {
      // Data cached under a previous principal must not leak into this session.
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== queryKeys.session[0] });
      queryClient.setQueryData(queryKeys.session, session);
    },
  });
}

export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => signOut(),
    onSuccess: () => {
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== queryKeys.session[0] });
      queryClient.setQueryData(queryKeys.session, null);
    },
  });
}

// ---------------------------------------------------------------------------
// Organization
// ---------------------------------------------------------------------------

export function useEnterprise() {
  return useQuery({
    queryKey: queryKeys.enterprise,
    queryFn: ({ signal }) => api.get('/api/v1/enterprise', { signal }).then((r) => r.data),
  });
}

export function useCompanies() {
  return useQuery({
    queryKey: queryKeys.companies,
    queryFn: ({ signal }) => api.get('/api/v1/companies', { signal }).then((r) => r.data),
  });
}

export function useCompany(key: string | undefined) {
  return useQuery({
    queryKey: queryKeys.company(key ?? ''),
    queryFn: ({ signal }) =>
      api.get('/api/v1/companies/{key}', { path: { key: key ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(key),
  });
}

export function useOrgUnit(key: string | undefined) {
  return useQuery({
    queryKey: queryKeys.orgUnit(key ?? ''),
    queryFn: ({ signal }) =>
      api.get('/api/v1/org_units/{key}', { path: { key: key ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(key),
  });
}

export function useSearch(q: string) {
  const term = q.trim();
  return useQuery({
    queryKey: queryKeys.search(term),
    queryFn: ({ signal }): Promise<SearchResult[]> =>
      api.get('/api/v1/search', { query: { q: term, limit: 20 }, signal }).then((r) => r.data),
    enabled: term.length >= SEARCH_MIN_LENGTH,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

// ---------------------------------------------------------------------------
// Workforce & capabilities
// ---------------------------------------------------------------------------

export function useAgents(params: AgentsParams) {
  return useQuery({
    queryKey: queryKeys.agents(params),
    queryFn: ({ signal }) => api.get('/api/v1/agents', { query: params, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useAgent(handle: string | undefined) {
  return useQuery({
    queryKey: queryKeys.agent(handle ?? ''),
    queryFn: ({ signal }) =>
      api.get('/api/v1/agents/{handle}', { path: { handle: handle ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(handle),
  });
}

export function useRoles(params: RolesParams) {
  return useQuery({
    queryKey: queryKeys.roles(params),
    queryFn: ({ signal }): Promise<Role[]> => api.get('/api/v1/roles', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

export function useCapabilities(params: CapabilitiesParams) {
  return useQuery({
    queryKey: queryKeys.capabilities(params),
    queryFn: ({ signal }): Promise<Capability[]> =>
      api.get('/api/v1/capabilities', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

// ---------------------------------------------------------------------------
// Governance
// ---------------------------------------------------------------------------

export function useBlueprintImports() {
  return useQuery({
    queryKey: queryKeys.blueprintImports,
    queryFn: ({ signal }) => api.get('/api/v1/blueprint_imports', { signal }).then((r) => r.data),
  });
}

export function useAuditEvents() {
  return useInfiniteQuery({
    queryKey: queryKeys.auditEvents,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api
        .get('/api/v1/audit_events', { query: { limit: AUDIT_PAGE_SIZE, before: pageParam }, signal })
        .then((r) => r.data),
    getNextPageParam: (lastPage) =>
      lastPage.length < AUDIT_PAGE_SIZE ? undefined : lastPage[lastPage.length - 1]?.occurred_at,
  });
}

// ---------------------------------------------------------------------------
// Standards & skills registry (Milestone 2)
// ---------------------------------------------------------------------------

export function useRegistrySummary() {
  return useQuery({
    queryKey: queryKeys.registry,
    queryFn: ({ signal }) => api.get('/api/v1/registry', { signal }).then((r) => r.data),
  });
}

export function useRegistryStandards(params: RegistryStandardsParams = {}) {
  return useQuery({
    queryKey: queryKeys.registryStandards(params),
    queryFn: ({ signal }): Promise<RegistryStandard[]> =>
      api.get('/api/v1/registry/standards', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

export function useRegistrySkills() {
  return useQuery({
    queryKey: queryKeys.registrySkills,
    queryFn: ({ signal }): Promise<RegistrySkill[]> =>
      api.get('/api/v1/registry/skills', { signal }).then((r) => r.data),
  });
}

export function useRegistryGoldenPaths() {
  return useQuery({
    queryKey: queryKeys.registryGoldenPaths,
    queryFn: ({ signal }): Promise<RegistryGoldenPath[]> =>
      api.get('/api/v1/registry/golden_paths', { signal }).then((r) => r.data),
  });
}

// ---------------------------------------------------------------------------
// Work Orders, Approvals, Execution Backends & Agent Runs (Milestones 3–6)
// ---------------------------------------------------------------------------

export function useWorkOrders(params: WorkOrdersParams = {}) {
  return useQuery({
    queryKey: queryKeys.workOrders(params),
    queryFn: ({ signal }): Promise<WorkOrderSummary[]> =>
      api.get('/api/v1/work_orders', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

/** Page size for one department's Work Orders in the Living World department workspace (API maximum). */
export const ORG_UNIT_WORK_ORDERS_PAGE_SIZE = 200;

/**
 * Work Orders a department (org unit) is responsible for, newest first. Keeps
 * `meta` so the department workspace can say when more exist than one page.
 */
export function useOrgUnitWorkOrders(orgUnitKey: string | null | undefined) {
  const params: WorkOrdersParams = { org_unit: orgUnitKey ?? '', per_page: ORG_UNIT_WORK_ORDERS_PAGE_SIZE };
  return useQuery({
    queryKey: queryKeys.orgUnitWorkOrders(params),
    queryFn: ({ signal }) => api.get('/api/v1/work_orders', { query: params, signal }),
    enabled: Boolean(orgUnitKey),
  });
}

export function useWorkOrder(key: string | undefined) {
  return useQuery({
    queryKey: queryKeys.workOrder(key ?? ''),
    queryFn: ({ signal }) =>
      api.get('/api/v1/work_orders/{key}', { path: { key: key ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(key),
  });
}

export function useCreateWorkOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: WorkOrderCreateRequest) => api.post('/api/v1/work_orders', { body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['work-orders'] });
    },
  });
}

export function useTransitionWorkOrder(key: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: WorkOrderTransitionRequest) =>
      api.post('/api/v1/work_orders/{key}/transitions', { path: { key }, body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['work-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['world'] });
    },
  });
}

/** ADR-0040: a person changes the data classification before execution is approved. */
export function useClassifyWorkOrder(key: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: WorkOrderDataClassificationRequest) =>
      api.post('/api/v1/work_orders/{key}/data_classification', { path: { key }, body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['work-orders'] });
    },
  });
}

// Customer requests, plans, delivery and allocation (ADR-0025)
export function useCustomerRequests(params: CustomerRequestsParams = {}) {
  return useQuery({
    queryKey: queryKeys.customerRequests(params),
    // Keeps `meta` so the page can report the total behind the current page.
    queryFn: ({ signal }) => api.get('/api/v1/customer_requests', { query: params, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useCustomerRequest(key: string | undefined) {
  return useQuery({
    queryKey: queryKeys.customerRequest(key ?? ''),
    queryFn: ({ signal }) =>
      api.get('/api/v1/customer_requests/{key}', { path: { key: key ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(key),
  });
}

function invalidateCustomerRequests(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ['customer-requests'] });
  void queryClient.invalidateQueries({ queryKey: ['work-orders'] });
  void queryClient.invalidateQueries({ queryKey: ['approvals'] });
}

export function useCreateCustomerRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CustomerRequestCreateRequest) =>
      api.post('/api/v1/customer_requests', { body }).then((r) => r.data),
    onSuccess: () => invalidateCustomerRequests(queryClient),
  });
}

export function useTransitionCustomerRequest(key: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { event: 'start_analysis' | 'decline' | 'start_delivery'; reason?: string | null }) =>
      api.post('/api/v1/customer_requests/{key}/transitions', { path: { key }, body }).then((r) => r.data),
    onSuccess: () => invalidateCustomerRequests(queryClient),
  });
}

export function useSubmitPlan(key: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CustomerRequestPlanSubmission) =>
      api.post('/api/v1/customer_requests/{key}/plans', { path: { key }, body }).then((r) => r.data),
    onSuccess: () => invalidateCustomerRequests(queryClient),
  });
}

export function useDecidePlan(key: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ version, decision, note }: { version: number; decision: 'approved' | 'rejected'; note: string | null }) =>
      api
        .post('/api/v1/customer_requests/{key}/plans/{version}/decision', { path: { key, version }, body: { decision, note } })
        .then((r) => r.data),
    onSuccess: () => invalidateCustomerRequests(queryClient),
  });
}

export function useDeliverCustomerRequest(key: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (note: string | null) =>
      api.post('/api/v1/customer_requests/{key}/delivery', { path: { key }, body: { note } }).then((r) => r.data),
    onSuccess: () => invalidateCustomerRequests(queryClient),
  });
}

export function useRecordCustomerAcceptance(key: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { decision: 'accepted' | 'revision_requested'; note: string | null }) =>
      api.post('/api/v1/customer_requests/{key}/customer_acceptance', { path: { key }, body }).then((r) => r.data),
    onSuccess: () => invalidateCustomerRequests(queryClient),
  });
}

export function useAllocationSuggestions(capabilities: string, company: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.allocationSuggestions(capabilities, company),
    queryFn: ({ signal }) =>
      api
        .get('/api/v1/allocation/suggestions', { query: { capabilities, company: company || undefined }, signal })
        .then((r) => r.data),
    enabled: enabled && capabilities.length > 0,
  });
}

export function useAssignWorkOrder(key: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { responsible_org_unit_key: string | null; responsible_agent_handle: string | null }) =>
      api.post('/api/v1/work_orders/{key}/assignment', { path: { key }, body }).then((r) => r.data),
    onSuccess: () => invalidateCustomerRequests(queryClient),
  });
}

// Standing approval policies (ADR-0018): bounded, revocable pre-authorization.
export function useStandingApprovalPolicies() {
  return useQuery({
    queryKey: queryKeys.standingApprovalPolicies,
    queryFn: ({ signal }): Promise<StandingApprovalPolicy[]> =>
      api.get('/api/v1/standing_approval_policies', { signal }).then((r) => r.data),
  });
}

export function useCreateStandingApprovalPolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { company_key: string; expires_in_days: number; note: string | null }) =>
      api.post('/api/v1/standing_approval_policies', { body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['standing-approval-policies'] });
    },
  });
}

export function useRevokeStandingApprovalPolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post('/api/v1/standing_approval_policies/{id}/revoke', { path: { id } }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['standing-approval-policies'] });
    },
  });
}

// Execution requests (ADR-0017): a person asks; a workflow worker claims and runs.
/** Business Analyst questions and the requester's answers (ADR-0032), with the caller's permission to answer. */
export function useWorkOrderClarifications(workOrderKey: string) {
  return useQuery({
    queryKey: queryKeys.clarifications(workOrderKey),
    queryFn: ({ signal }) => api.get('/api/v1/work_orders/{key}/clarifications', { path: { key: workOrderKey }, signal }),
  });
}

export function useAnswerClarification(workOrderKey: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, answer }: { id: string; answer: string }) =>
      api.post('/api/v1/work_orders/{key}/clarifications/{id}/answer', { path: { key: workOrderKey, id }, body: { answer } }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.clarifications(workOrderKey) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workOrder(workOrderKey) });
    },
  });
}

export function useExecutionRequests(workOrderKey: string) {
  return useQuery({
    queryKey: queryKeys.executionRequests(workOrderKey),
    queryFn: ({ signal }): Promise<ExecutionRequest[]> =>
      api.get('/api/v1/execution_requests', { query: { work_order_key: workOrderKey }, signal }).then((r) => r.data),
    // Poll only while a request waits for a worker.
    refetchInterval: (query) =>
      (query.state.data ?? []).some((r) => r.status === 'queued' || r.status === 'claimed') ? 5_000 : false,
  });
}

export function useCreateExecutionRequest(workOrderKey: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { repository_key: string; agents: ExecutionRequestAgents; model: string | null; skip_experience: boolean }) =>
      api.post('/api/v1/work_orders/{key}/execution_requests', { path: { key: workOrderKey }, body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['execution-requests', workOrderKey] });
    },
  });
}

export function useApprovals(params: ApprovalsParams = {}) {
  return useQuery({
    queryKey: queryKeys.approvals(params),
    queryFn: ({ signal }): Promise<Approval[]> =>
      api.get('/api/v1/approvals', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

export function useResolveApproval() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      status,
      decision,
      resolution_note,
    }: {
      id: string;
      status?: 'approved' | 'rejected';
      decision?: 'approved' | 'rejected';
      resolution_note?: string | null;
    }) =>
      api
        .post('/api/v1/approvals/{id}/resolve', {
          path: { id },
          body: { status: status ?? decision ?? 'approved', resolution_note },
        })
        .then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['work-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['evolution'] });
    },
  });
}

export function useExecutionBackends() {
  return useQuery({
    queryKey: queryKeys.executionBackends,
    queryFn: ({ signal }) => api.get('/api/v1/execution_backends', { signal }).then((r) => r.data),
  });
}

export function useRegisterExecutionBackend() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (descriptor: Record<string, unknown>) =>
      api.post('/api/v1/execution_backends', { body: { descriptor } }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.executionBackends });
    },
  });
}

// AI connections (ADR-0022): credential references only, retired never deleted.
export function useAiConnections(status: 'active' | 'retired') {
  return useQuery({
    queryKey: queryKeys.aiConnections(status),
    queryFn: ({ signal }): Promise<AiConnection[]> =>
      api.get('/api/v1/ai_connections', { query: { status }, signal }).then((r) => r.data),
  });
}

export function useCreateAiConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AiConnectionCreateRequest) => api.post('/api/v1/ai_connections', { body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ai-connections'] });
    },
  });
}

export function useRetireAiConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, reason }: { key: string; reason: string }) =>
      api.post('/api/v1/ai_connections/{key}/retire', { path: { key }, body: { reason } }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ai-connections'] });
    },
  });
}

export function useCapabilityMatch(capabilities: string) {
  const trimmed = capabilities.trim();
  return useQuery({
    queryKey: queryKeys.capabilityMatch(trimmed),
    queryFn: ({ signal }) =>
      api.get('/api/v1/capabilities/match', { query: { capabilities: trimmed }, signal }).then((r) => r.data),
    enabled: trimmed.length > 0,
  });
}

export function useAgentRuns(params: AgentRunsParams = {}) {
  return useQuery({
    queryKey: queryKeys.agentRuns(params),
    queryFn: ({ signal }) => api.get('/api/v1/agent_runs', { query: params, signal }).then((r) => r.data),
  });
}

export function useCreateAgentRun() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AgentRunCreateRequest) => api.post('/api/v1/agent_runs', { body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['agent-runs'] });
      void queryClient.invalidateQueries({ queryKey: ['work-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['world'] });
    },
  });
}

export function useCancelAgentRun() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      api.post('/api/v1/agent_runs/{id}/cancel', { path: { id }, body: { reason } }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['agent-runs'] });
      void queryClient.invalidateQueries({ queryKey: ['work-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['world'] });
    },
  });
}

// ---------------------------------------------------------------------------
// FinOps, Experience (CEE/VED), Evolution (OCP) & Research (Milestones 7–11)
// ---------------------------------------------------------------------------

export function useFinopsSummary(params: FinopsParams = {}) {
  return useQuery({
    queryKey: queryKeys.finops(params),
    queryFn: ({ signal }) => api.get('/api/v1/finops/summary', { query: params, signal }).then((r) => r.data),
  });
}

/** Monthly budgets and month-to-date position of the visible companies (ADR-0037). */
export function useCompanyBudgets(params: CompanyBudgetsParams = {}) {
  return useQuery({
    queryKey: queryKeys.companyBudgets(params),
    queryFn: ({ signal }) => api.get('/api/v1/finops/company_budgets', { query: params, signal }).then((r) => r.data),
  });
}

/** Appends a company budget version; the server allows human enterprise admins only. */
export function useSetCompanyBudget() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ companyKey, ...body }: { companyKey: string } & CompanyBudgetSetRequest) =>
      api.post('/api/v1/finops/company_budgets/{company_key}', { path: { company_key: companyKey }, body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['finops'] });
    },
  });
}

export function useBudgetAlerts(params: BudgetAlertsParams = {}) {
  return useQuery({
    queryKey: queryKeys.budgetAlerts(params),
    queryFn: ({ signal }) => api.get('/api/v1/finops/budget_alerts', { query: params, signal }).then((r) => r.data),
  });
}

export function useExperienceEpisodes(params: EpisodesParams = {}) {
  return useQuery({
    queryKey: queryKeys.episodes(params),
    queryFn: ({ signal }) => api.get('/api/v1/experience/episodes', { query: params, signal }).then((r) => r.data),
  });
}

export function useExperienceLessons(params: LessonsParams = {}) {
  return useQuery({
    queryKey: queryKeys.lessons(params),
    queryFn: ({ signal }) => api.get('/api/v1/experience/lessons', { query: params, signal }).then((r) => r.data),
  });
}

/** A lesson with its append-only history (versions, evaluations and cases, events, contradictions, outcomes). */
export function useExperienceLesson(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.lesson(id ?? ''),
    queryFn: ({ signal }) =>
      api.get('/api/v1/experience/lessons/{id}', { path: { id: id ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(id),
  });
}

function useLessonMutation<TVariables, TData>(mutationFn: (variables: TVariables) => Promise<TData>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['experience', 'lessons'] });
    },
  });
}

/** Appends an L0/L1 content version; the lesson goes back to candidate (ADR-0020). */
export function useReviseLesson() {
  return useLessonMutation(({ id, ...body }: { id: string } & LessonReviseRequest) =>
    api.post('/api/v1/experience/lessons/{id}/revise', { path: { id }, body }).then((r) => r.data),
  );
}

/** Restores an earlier verified or promoted version as a new version (people only). */
export function useRollbackLesson() {
  return useLessonMutation(({ id, to_version, reason }: { id: string; to_version: number; reason: string }) =>
    api.post('/api/v1/experience/lessons/{id}/rollback', { path: { id }, body: { to_version, reason } }).then((r) => r.data),
  );
}

/** A person records that two flagged lessons do not conflict (note required). */
export function useResolveLessonContradiction() {
  return useLessonMutation(({ id, contradictionId, note }: { id: string; contradictionId: string; note: string }) =>
    api
      .post('/api/v1/experience/lessons/{id}/contradictions/{contradiction_id}/resolve', {
        path: { id, contradiction_id: contradictionId },
        body: { note },
      })
      .then((r) => r.data),
  );
}

export function useCreateLesson() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: LessonCreateRequest) => api.post('/api/v1/experience/lessons', { body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['experience', 'lessons'] });
    },
  });
}

export function useTransitionLesson() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      to_status,
      held_out_episode_ids,
      registry_ref,
      target_level,
      reason,
    }: {
      id: string;
      to_status: LessonStatus;
      /** Recorded episodes from other Work Orders (held-out evaluation, ADR-0020). */
      held_out_episode_ids?: string[];
      /** Released Standards registry version carrying an L2/L3 promotion. */
      registry_ref?: LessonRegistryRefRequest;
      target_level?: 'L2' | 'L3';
      reason?: string;
    }) =>
      api
        .post('/api/v1/experience/lessons/{id}/transition', {
          path: { id },
          body: { to_status, held_out_episode_ids, registry_ref, target_level, reason },
        })
        .then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['experience', 'lessons'] });
    },
  });
}

export function useEvolutionProposals(params: ProposalsParams = {}) {
  return useQuery({
    queryKey: queryKeys.proposals(params),
    queryFn: ({ signal }) => api.get('/api/v1/evolution/proposals', { query: params, signal }).then((r) => r.data),
  });
}

export function useTransitionProposal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, to_state, reviews }: { id: string; to_state: LifecycleState; reviews?: Record<string, unknown>[] }) =>
      api
        .post('/api/v1/evolution/proposals/{id}/transition', { path: { id }, body: { to_state, reviews } })
        .then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['evolution', 'proposals'] });
    },
  });
}

/** Applies an authorized proposal's interventions to the real organization. */
export function useApplyProposal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string }) =>
      api.post('/api/v1/evolution/proposals/{id}/apply', { path: { id } }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['evolution'] });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
  });
}

/** Restores the structure that existed before the proposal was applied. */
export function useRevertProposal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post('/api/v1/evolution/proposals/{id}/revert', { path: { id }, body: { reason } }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['evolution'] });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
  });
}

export function useCapabilityGaps(params: CapabilityGapsParams = {}) {
  return useQuery({
    queryKey: queryKeys.capabilityGaps(params),
    queryFn: ({ signal }) => api.get('/api/v1/evolution/capability_gaps', { query: params, signal }),
  });
}

/** Read-only anti-sprawl report over the visible organization (ADR-0037). */
export function useSprawlReport(params: SprawlReportParams = {}) {
  return useQuery({
    queryKey: queryKeys.sprawlReport(params),
    queryFn: ({ signal }) => api.get('/api/v1/evolution/sprawl_report', { query: params, signal }).then((r) => r.data),
  });
}

export function useWorkforcePerformance(params: PerformanceParams = {}) {
  return useQuery({
    queryKey: queryKeys.performance(params),
    queryFn: ({ signal }) => api.get('/api/v1/evolution/performance', { query: params, signal }).then((r) => r.data),
  });
}

export function useAgentPerformance(handle: string | undefined) {
  return useQuery({
    queryKey: queryKeys.agentPerformance(handle ?? ''),
    queryFn: ({ signal }) =>
      api.get('/api/v1/agents/{handle}/performance', { path: { handle: handle ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(handle),
  });
}

export function useAgentCapabilityProfile(handle: string | undefined) {
  return useQuery({
    queryKey: queryKeys.agentCapabilityProfile(handle ?? ''),
    queryFn: ({ signal }) =>
      api
        .get('/api/v1/agents/{handle}/capability_profile', { path: { handle: handle ?? '' }, signal })
        .then((r) => r.data),
    enabled: Boolean(handle),
  });
}

/** Agent Inspector: the newest visible run's backend, model, tools, usage and served lessons, or no_activity_recorded. */
export function useAgentLatestRun(handle: string | undefined) {
  return useQuery({
    queryKey: queryKeys.agentLatestRun(handle ?? ''),
    queryFn: ({ signal }) =>
      api.get('/api/v1/agents/{handle}/latest_run', { path: { handle: handle ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(handle),
  });
}

export function useResearchExperiments(params: ExperimentsParams = {}) {
  return useQuery({
    queryKey: queryKeys.experiments(params),
    queryFn: ({ signal }) => api.get('/api/v1/research/experiments', { query: params, signal }).then((r) => r.data),
  });
}

// ---------------------------------------------------------------------------
// AI Living World & Operations Network Dual-View (ADR-0014)
// ---------------------------------------------------------------------------

export function useWorldScene(params: WorldSceneParams = {}) {
  return useQuery({
    queryKey: queryKeys.worldScene(params),
    queryFn: ({ signal }) => api.get('/api/v1/world/scene', { query: params, signal }).then((r) => r.data),
  });
}

/** Polling interval used only while the projection stream is not open. */
export const WORLD_PROJECTION_POLL_MS = 15_000;

/**
 * Living World projection: the REST snapshot seeds the cache and the SSE
 * stream (ADR-0015) keeps it current. Falls back to polling whenever the
 * stream is connecting, reconnecting or unavailable.
 */
export function useWorldProjection(params: WorldProjectionParams = {}) {
  const queryKey = queryKeys.worldProjection(params);
  const streamState = useWorldProjectionStream(queryKey, params);
  return useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get('/api/v1/world/projection', { query: params, signal }).then((r) => r.data),
    staleTime: 10_000,
    refetchInterval: streamState === 'open' ? false : WORLD_PROJECTION_POLL_MS,
  });
}

// ---------------------------------------------------------------------------
// Operations Network graphs, traces, investigations and history (ADR-0026)
// ---------------------------------------------------------------------------

export function useWorkGraph(params: WorkGraphParams = {}) {
  return useQuery({
    queryKey: queryKeys.workGraph(params),
    queryFn: ({ signal }): Promise<OperationsGraph> =>
      api.get('/api/v1/operations/work_graph', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

export function useInteractionGraph(params: InteractionGraphParams = {}) {
  return useQuery({
    queryKey: queryKeys.interactionGraph(params),
    queryFn: ({ signal }): Promise<OperationsGraph> =>
      api.get('/api/v1/operations/interaction_graph', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

export function useExperienceGraph(params: ExperienceGraphParams = {}) {
  return useQuery({
    queryKey: queryKeys.experienceGraph(params),
    queryFn: ({ signal }): Promise<OperationsGraph> =>
      api.get('/api/v1/operations/experience_graph', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

export function useOrganizationChanges(params: OrganizationChangesParams, enabled = true) {
  return useQuery({
    queryKey: queryKeys.organizationChanges(params),
    queryFn: ({ signal }): Promise<OrganizationChangesPage> =>
      api.get('/api/v1/operations/organization_changes', { query: params, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Polling interval for a Work Order trace whose Work Order is not terminal, used when no stream push arrives. */
export const WORK_ORDER_TRACE_POLL_MS = 15_000;

/**
 * Ordered execution trace of a Work Order. While the Work Order is not
 * terminal the trace is re-fetched periodically; callers also invalidate it
 * when the Living World stream cursor moves (ADR-0026).
 */
export function useWorkOrderTrace(key: string | null) {
  return useQuery({
    queryKey: queryKeys.workOrderTrace(key ?? ''),
    queryFn: ({ signal }) =>
      api.get('/api/v1/operations/work_orders/{key}/trace', { path: { key: key ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(key),
    refetchInterval: (query) =>
      query.state.data && query.state.data.liveness.state !== 'terminal' ? WORK_ORDER_TRACE_POLL_MS : false,
  });
}

export function useWorkOrderInvestigation(key: string | null, enabled = true) {
  return useQuery({
    queryKey: queryKeys.workOrderInvestigation(key ?? ''),
    queryFn: ({ signal }) =>
      api.get('/api/v1/operations/work_orders/{key}/investigation', { path: { key: key ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(key) && enabled,
  });
}
