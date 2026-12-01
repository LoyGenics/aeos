/**
 * Pending human actions ("Needs you") and the capability steps a person
 * performs from the agent page (ADR-0029): opening a skill from accepted
 * practice, held-out assessment, package export and import, transfer
 * quarantine and rollback. Every request goes to the existing Core API
 * endpoint, which checks the human-only and independence gates again.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, type QueryParams } from './client';
import type { ActionItem, ActionItemsMeta } from './types';

export type ActionItemsParams = QueryParams<'/api/v1/action_items'>;

export const actionItemKeys = {
  all: ['action-items'] as const,
  list: (params: ActionItemsParams) => ['action-items', params] as const,
};

/** Refetch so the navigation count follows new and completed steps. */
export const ACTION_ITEMS_POLL_MS = 60_000;

export function useActionItems(params: ActionItemsParams = {}) {
  return useQuery({
    queryKey: actionItemKeys.list(params),
    queryFn: ({ signal }): Promise<{ data: ActionItem[]; meta: ActionItemsMeta }> =>
      api.get('/api/v1/action_items', { query: params, signal }),
    refetchInterval: ACTION_ITEMS_POLL_MS,
  });
}

function invalidateCapability(queryClient: QueryClient, handle?: string) {
  void queryClient.invalidateQueries({ queryKey: actionItemKeys.all });
  void queryClient.invalidateQueries({ queryKey: handle ? ['agents', 'capability-profile', handle] : ['agents', 'capability-profile'] });
}

/** Opens a candidate skill from accepted Academy practice (people and services with manage rights; never AI principals). */
export function useOpenSkill(handle: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { skill_key: string; practice_work_order_key: string }) =>
      api.post('/api/v1/agents/{agent_handle}/skills', { path: { agent_handle: handle }, body }).then((r) => r.data),
    onSuccess: () => invalidateCapability(queryClient, handle),
  });
}

/** Records an independent person's held-out assessment of a skill (or of a transfer's recipient skill). */
export function useAssessSkill(handle: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ skillId, keys }: { skillId: string; keys: string[] }) =>
      api
        .post('/api/v1/agents/{agent_handle}/skills/{id}/assessments', {
          path: { agent_handle: handle, id: skillId },
          body: { held_out_work_order_keys: keys },
        })
        .then((r) => r.data),
    onSuccess: () => invalidateCapability(queryClient, handle),
  });
}

/** Exports a verified or operational skill as a capability package (people only). */
export function useExportSkill(handle: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { skill_id: string; scope: 'department' | 'company' | 'enterprise' | 'portable' }) =>
      api.post('/api/v1/capability_packages', { body }).then((r) => r.data),
    onSuccess: () => invalidateCapability(queryClient, handle),
  });
}

/** Imports a stored package into this agent as a candidate skill (people only). */
export function useImportPackage(handle: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { package_record_id: string; reason: string | null }) =>
      api
        .post('/api/v1/capability_packages/import', {
          body: { package_record_id: body.package_record_id, recipient: { agent_handle: handle }, reason: body.reason },
        })
        .then((r) => r.data),
    onSuccess: () => invalidateCapability(queryClient, handle),
  });
}

export function useCapabilityTransfer(id: string | null) {
  return useQuery({
    queryKey: ['capability-transfers', id ?? ''] as const,
    queryFn: ({ signal }) => api.get('/api/v1/capability_transfers/{id}', { path: { id: id ?? '' }, signal }).then((r) => r.data),
    enabled: Boolean(id),
  });
}

/** Quarantines the package for the recipient company or rolls the transfer back (people only, reason required). */
export function useTransferDecision(handle: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision, reason }: { id: string; decision: 'quarantine' | 'rollback'; reason: string }) =>
      (decision === 'quarantine'
        ? api.post('/api/v1/capability_transfers/{id}/quarantine', { path: { id }, body: { reason } })
        : api.post('/api/v1/capability_transfers/{id}/rollback', { path: { id }, body: { reason } })
      ).then((r) => r.data),
    onSuccess: (_data, { id }) => {
      invalidateCapability(queryClient, handle);
      void queryClient.invalidateQueries({ queryKey: ['capability-transfers', id] });
    },
  });
}
