import {
  keepPreviousData,
  QueryCache,
  QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api, ApiError, type QueryParams } from './client';
import { fetchSession, signIn, signOut, type SignInCredentials } from './session';
import type {
  Capability,
  RegistryGoldenPath,
  RegistrySkill,
  RegistryStandard,
  Role,
  SearchResult,
  SessionResponse,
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
  search: (q: string) => ['search', q] as const,
  blueprintImports: ['blueprint-imports'] as const,
  auditEvents: ['audit-events'] as const,
  registry: ['registry', 'summary'] as const,
  registryStandards: (params: RegistryStandardsParams) => ['registry', 'standards', params] as const,
  registrySkills: ['registry', 'skills'] as const,
  registryGoldenPaths: ['registry', 'golden-paths'] as const,
};

export type AgentsParams = QueryParams<'/api/v1/agents'>;
export type RolesParams = QueryParams<'/api/v1/roles'>;
export type CapabilitiesParams = QueryParams<'/api/v1/capabilities'>;
export type RegistryStandardsParams = QueryParams<'/api/v1/registry/standards'>;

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
