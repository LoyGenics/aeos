import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/** Monorepo root (packages/standards/src → ../../..). Override with AEOS_REPO_ROOT. */
export const repoRoot: string = process.env['AEOS_REPO_ROOT']
  ? resolve(process.env['AEOS_REPO_ROOT'])
  : fileURLToPath(new URL('../../../', import.meta.url));

export const contractsRoot: string = resolve(repoRoot, 'packages/contracts');
export const snapshotPath: string = resolve(repoRoot, 'governance/registry.snapshot.json');
