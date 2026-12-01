/**
 * Capability package import for one agent (ADR-0029, ADR-0034): a dry run that
 * returns the recipient's compatibility before anything is written, and the
 * import itself. Shapes come from the generated OpenAPI types.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import { queryKeys } from './queries';
import type { CapabilityCompatibilityDryRun, CapabilityImportResult } from './types';

export interface PackageImportRequest {
  packageRecordId: string;
  agentHandle: string;
}

function body({ packageRecordId, agentHandle }: PackageImportRequest) {
  return { package_record_id: packageRecordId, recipient: { agent_handle: agentHandle } };
}

/** Evaluates a stored package for one recipient agent; records nothing. */
export function useCompatibilityDryRun() {
  return useMutation({
    mutationFn: (request: PackageImportRequest): Promise<CapabilityCompatibilityDryRun> =>
      api.post('/api/v1/capability_packages/compatibility', { body: body(request) }).then((r) => r.data),
  });
}

/** Imports a stored package into one agent as a candidate skill (people only). */
export function useImportCapabilityPackage(handle: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: PackageImportRequest): Promise<CapabilityImportResult> =>
      api.post('/api/v1/capability_packages/import', { body: body(request) }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentCapabilityProfile(handle) });
    },
  });
}
