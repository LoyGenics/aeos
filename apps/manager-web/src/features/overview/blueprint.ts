import type { BlueprintRef } from '../../api/types';

export const blueprintStatusLabel: Record<BlueprintRef['status'], string> = {
  canonical: 'Canonical',
  derived: 'Derived',
  provisional: 'Provisional',
};

export const blueprintStatusExplanation: Record<BlueprintRef['status'], string> = {
  canonical: 'Imported from the canonical organization blueprint file.',
  derived:
    'Derived from the v0.3 demo export, not from the canonical blueprint file (which has not been supplied). Structure only — the demo’s simulated metrics were excluded. Treat names and reporting lines as provisional until the canonical file is imported.',
  provisional: 'A provisional blueprint that has not been ratified. Structure may change.',
};
