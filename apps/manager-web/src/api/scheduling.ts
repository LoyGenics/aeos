/**
 * Query keys and hooks for scheduled operations and the Technology Radar
 * (ADR-0023). Kept apart from `queries.ts`; every shape comes from the
 * generated OpenAPI types.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type QueryParams } from './client';
import type {
  RadarAdvisory,
  RadarEntry,
  RadarScan,
  RadarScanDetail,
  RadarSource,
  RadarSourceKind,
  Schedule,
  ScheduleCreateRequest,
  ScheduleDetail,
  ScheduleOccurrence,
} from './types';

export type SchedulesParams = QueryParams<'/api/v1/schedules'>;
export type ScheduleOccurrencesParams = QueryParams<'/api/v1/schedules/{id}/occurrences'>;
export type RadarEntriesParams = QueryParams<'/api/v1/technology_radar/entries'>;
export type RadarSourcesParams = QueryParams<'/api/v1/technology_radar/sources'>;
export type RadarScansParams = QueryParams<'/api/v1/technology_radar/scans'>;
export type RadarAdvisoriesParams = QueryParams<'/api/v1/technology_radar/advisories'>;

export const schedulingKeys = {
  schedules: (params: SchedulesParams) => ['schedules', 'list', params] as const,
  schedule: (id: string) => ['schedules', 'detail', id] as const,
  occurrences: (id: string, params: ScheduleOccurrencesParams) => ['schedules', 'occurrences', id, params] as const,
  radarSources: (params: RadarSourcesParams) => ['technology-radar', 'sources', params] as const,
  radarEntries: (params: RadarEntriesParams) => ['technology-radar', 'entries', params] as const,
  radarScans: (params: RadarScansParams) => ['technology-radar', 'scans', params] as const,
  radarScan: (id: string) => ['technology-radar', 'scan', id] as const,
  radarAdvisories: (params: RadarAdvisoriesParams) => ['technology-radar', 'advisories', params] as const,
};

// ---------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------

export function useSchedules(params: SchedulesParams = {}) {
  return useQuery({
    queryKey: schedulingKeys.schedules(params),
    queryFn: ({ signal }): Promise<Schedule[]> => api.get('/api/v1/schedules', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

export function useSchedule(id: string | undefined) {
  return useQuery({
    queryKey: schedulingKeys.schedule(id ?? ''),
    queryFn: ({ signal }): Promise<ScheduleDetail> =>
      api.get('/api/v1/schedules/{id}', { path: { id: id ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(id),
  });
}

export function useScheduleOccurrences(id: string | undefined, params: ScheduleOccurrencesParams = {}) {
  return useQuery({
    queryKey: schedulingKeys.occurrences(id ?? '', params),
    queryFn: ({ signal }) =>
      api.get('/api/v1/schedules/{id}/occurrences', { path: { id: id ?? '' }, query: params, signal }),
    enabled: Boolean(id),
    // Poll while an occurrence waits for, or is leased to, a workflow worker.
    refetchInterval: (query) =>
      (query.state.data?.data ?? []).some((o: ScheduleOccurrence) => o.status === 'pending' || o.status === 'claimed')
        ? 10_000
        : false,
  });
}

function useInvalidateSchedules() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['schedules'] });
  };
}

export function useCreateSchedule() {
  const invalidate = useInvalidateSchedules();
  return useMutation({
    mutationFn: (body: ScheduleCreateRequest) => api.post('/api/v1/schedules', { body }).then((r) => r.data),
    onSuccess: invalidate,
  });
}

export type ScheduleAction = 'pause' | 'resume' | 'cancel' | 'run_now';

export function useScheduleAction() {
  const invalidate = useInvalidateSchedules();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: ScheduleAction }): Promise<void> => {
      switch (action) {
        case 'pause':
          await api.post('/api/v1/schedules/{id}/pause', { path: { id } });
          return;
        case 'resume':
          await api.post('/api/v1/schedules/{id}/resume', { path: { id } });
          return;
        case 'cancel':
          await api.post('/api/v1/schedules/{id}/cancel', { path: { id }, body: { reason: null } });
          return;
        case 'run_now':
          await api.post('/api/v1/schedules/{id}/run_now', { path: { id } });
          return;
      }
    },
    onSuccess: invalidate,
  });
}

// ---------------------------------------------------------------------------
// Technology Radar
// ---------------------------------------------------------------------------

export function useRadarSources(params: RadarSourcesParams = {}) {
  return useQuery({
    queryKey: schedulingKeys.radarSources(params),
    queryFn: ({ signal }): Promise<RadarSource[]> =>
      api.get('/api/v1/technology_radar/sources', { query: params, signal }).then((r) => r.data),
  });
}

export function useRadarEntries(params: RadarEntriesParams = {}) {
  return useQuery({
    queryKey: schedulingKeys.radarEntries(params),
    queryFn: ({ signal }): Promise<RadarEntry[]> =>
      api.get('/api/v1/technology_radar/entries', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

export function useRadarScans(params: RadarScansParams = {}) {
  return useQuery({
    queryKey: schedulingKeys.radarScans(params),
    queryFn: ({ signal }): Promise<RadarScan[]> =>
      api.get('/api/v1/technology_radar/scans', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

/** Security advisories recorded for the versions in use (ADR-0028), most severe first. */
export function useRadarAdvisories(params: RadarAdvisoriesParams = {}) {
  return useQuery({
    queryKey: schedulingKeys.radarAdvisories(params),
    queryFn: ({ signal }): Promise<RadarAdvisory[]> =>
      api.get('/api/v1/technology_radar/advisories', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

export function useRadarScan(id: string | undefined) {
  return useQuery({
    queryKey: schedulingKeys.radarScan(id ?? ''),
    queryFn: ({ signal }): Promise<RadarScanDetail> =>
      api.get('/api/v1/technology_radar/scans/{id}', { path: { id: id ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(id),
  });
}

export interface RadarSourceCreateBody {
  company_key: string;
  key: string;
  name: string;
  kind: RadarSourceKind;
  base_url: string;
  note: string | null;
}

export function useCreateRadarSource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RadarSourceCreateBody) =>
      api.post('/api/v1/technology_radar/sources', { body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['technology-radar', 'sources'] });
    },
  });
}

export function useRetireRadarSource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post('/api/v1/technology_radar/sources/{id}/retire', { path: { id } }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['technology-radar', 'sources'] });
    },
  });
}
