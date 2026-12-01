/**
 * Query keys and hooks for the AI Academy (ADR-0028): deterministic briefs
 * built from verified inputs and study queues per agent role. Every shape comes
 * from the generated OpenAPI types.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type QueryParams } from './client';
import type { AcademyBrief, AcademyBriefDetail, AcademyBuildResult, AcademyPracticeAssignmentRequest } from './types';

export type AcademyBriefsParams = QueryParams<'/api/v1/academy/briefs'>;
export type StudyQueuesParams = QueryParams<'/api/v1/academy/study_queues'>;

export const academyKeys = {
  briefs: (params: AcademyBriefsParams) => ['academy', 'briefs', params] as const,
  brief: (id: string) => ['academy', 'brief', id] as const,
  studyQueues: (params: StudyQueuesParams) => ['academy', 'study-queues', params] as const,
  practiceAssignments: (briefId: string) => ['academy', 'practice-assignments', briefId] as const,
};

export function useAcademyBriefs(params: AcademyBriefsParams = {}) {
  return useQuery({
    queryKey: academyKeys.briefs(params),
    queryFn: ({ signal }): Promise<AcademyBrief[]> => api.get('/api/v1/academy/briefs', { query: params, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
}

export function useAcademyBrief(id: string | undefined) {
  return useQuery({
    queryKey: academyKeys.brief(id ?? ''),
    queryFn: ({ signal }): Promise<AcademyBriefDetail> =>
      api.get('/api/v1/academy/briefs/{id}', { path: { id: id ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(id),
  });
}

export function useStudyQueues(params: StudyQueuesParams = {}) {
  return useQuery({
    queryKey: academyKeys.studyQueues(params),
    queryFn: ({ signal }) => api.get('/api/v1/academy/study_queues', { query: params, signal }),
    placeholderData: keepPreviousData,
  });
}

/** Rebuilds a company's briefs from its current radar findings and verified lessons. */
export function useBuildBriefs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (companyKey: string): Promise<AcademyBuildResult> =>
      api.post('/api/v1/academy/briefs/build', { body: { company_key: companyKey } }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['academy'] });
    },
  });
}

export function usePracticeAssignments(briefId: string, page: number) {
  return useQuery({
    queryKey: [...academyKeys.practiceAssignments(briefId), page],
    queryFn: ({ signal }) => api.get('/api/v1/academy/briefs/{brief_id}/practice_assignments', {
      path: { brief_id: briefId }, query: { page }, signal,
    }),
    placeholderData: keepPreviousData,
  });
}

export function useCreatePracticeAssignment(briefId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AcademyPracticeAssignmentRequest) =>
      api.post('/api/v1/academy/briefs/{brief_id}/practice_assignments', { path: { brief_id: briefId }, body }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: academyKeys.practiceAssignments(briefId) });
      void queryClient.invalidateQueries({ queryKey: ['work-orders'] });
    },
  });
}
