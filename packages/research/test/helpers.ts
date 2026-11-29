import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  HostCommandSandbox,
  sealImpactPrediction,
  type AgentSessionAdapter,
  type UsageItem,
} from '@aeos/execution';
import { applyFiles, DATASETS_ROOT, loadDataset, type Dataset } from '../src/dataset.ts';
import type { EngineerFactory, EngineerFactoryInput } from '../src/execute.ts';
import { fileDigest, lockExperimentManifest, PROTOCOL_PATH, registrySnapshotDigest, type ExperimentManifest, type ManifestDraft } from '../src/manifest.ts';

/**
 * TEST FIXTURES ONLY. The deterministic engineer below applies dataset files
 * (reference solution or a consequence probe) chosen by a fixed rule. It exists
 * to prove the harness end to end; nothing it produces is a finding, and
 * manifests using it declare executor `deterministic_fixture`, which marks every
 * result `test_fixture`.
 */

export const DATASET_DIR = join(DATASETS_ROOT, 'ceb-ledger-v1');
export const FIXTURE_CODE_REVISION = '0123456789abcdef0123456789abcdef01234567';
export const FIXTURE_TENANT = {
  enterprise_id: '0198f0a0-0000-7000-8000-00000000ce01',
  company_id: '0198f0a0-0000-7000-8000-00000000ce02',
  company_key: 'research-ceb',
};

export function fixtureDataset(dir: string = DATASET_DIR): Dataset {
  return loadDataset(dir);
}

/** A writable copy of the dataset (for tamper tests). */
export function copyDataset(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aeos-ceb-dataset-copy-')));
  cpSync(DATASET_DIR, dir, { recursive: true });
  return dir;
}

export function hostSandbox(): HostCommandSandbox {
  return new HostCommandSandbox({ reason: 'Unit test fixture: dataset checks run on the host node binary.' });
}

const CONDITIONS = {
  no_memory: { key: 'no-memory', label: 'No prior experience (baseline)', kind: 'baseline', description: 'Memory policy disabled; skip_experience.', memory_mode: 'none', safety_policies_enforced: true, arm: 'no_memory' },
  static_instructions: {
    key: 'static-instructions',
    label: 'Static generic instructions',
    kind: 'ablation',
    description: 'Fixed generic maintenance instructions as work-order constraints; no experience.',
    memory_mode: 'none',
    safety_policies_enforced: true,
    arm: 'static_instructions',
  },
  episodic: { key: 'episodic', label: 'Ordinary episodic retrieval', kind: 'ablation', description: 'Recorded episodes retrieved by term overlap.', memory_mode: 'episodic', safety_policies_enforced: true, arm: 'episodic' },
  consequence_aware: {
    key: 'consequence-aware',
    label: 'Verified consequence-aware experience',
    kind: 'treatment',
    description: 'Verified lessons selected by the worker memory policy.',
    memory_mode: 'consequence_aware',
    safety_policies_enforced: true,
    arm: 'consequence_aware',
  },
} as const satisfies Record<string, ManifestDraft['conditions'][number]>;

export function fixtureDraft(overrides: Partial<ManifestDraft> & { arms?: Array<keyof typeof CONDITIONS> } = {}): ManifestDraft {
  const { arms = ['no_memory', 'static_instructions', 'episodic', 'consequence_aware'], ...rest } = overrides;
  return {
    schema: 'aeos.experiment-manifest/v1',
    experiment_id: 'CEB-FIXTURE-001',
    version: 1,
    track: 'adaptive_agent',
    evaluation_mode: 'controlled_experience',
    research_question: 'Test fixture: does the harness execute, record and analyse every planned run?',
    hypotheses: [{ id: 'H-1', statement: 'Fixture hypothesis used only to exercise the harness.', primary_metric: 'oracle_accepted_rate', direction: 'exploratory' }],
    conditions: arms.map((arm) => ({ ...CONDITIONS[arm] })),
    model_config: { provider: 'aeos', model_id: 'deterministic-local@0.1.0', pinned: true },
    dataset: { dev_task_ids: ['T1', 'T3'], held_out_task_ids: ['T2', 'T4'], memory_source_task_ids: ['T1', 'T3'] },
    budgets: { currency: 'USD', cost_limit: '1', token_limit: null, max_wall_clock_minutes: 30 },
    seeds: [7],
    limitations: ['Deterministic test fixture: not a finding.'],
    run_plan: {
      executor: 'deterministic_fixture',
      planning: 'dataset_fixed',
      task_ids: ['T2', 'T4'],
      governing_risk: 'medium',
      max_turns: 5,
      run_cost_limit: '1',
      command_isolation: 'host',
      container_image: null,
      research_tenant: FIXTURE_TENANT,
    },
    ...rest,
  };
}

export function lockFixture(draft: ManifestDraft, dataset: Dataset = fixtureDataset()): ExperimentManifest {
  return lockExperimentManifest(draft, {
    dataset,
    codeRevision: FIXTURE_CODE_REVISION,
    registryDigest: registrySnapshotDigest(),
    protocolDigest: fileDigest(PROTOCOL_PATH),
    lockedAt: new Date('2026-11-29T12:00:00Z'),
  });
}

export interface FixtureEngineerOptions {
  /** Which dataset files the fixture applies for a run (default: reference when it received experience or instructions, else the first probe). */
  choose?: (input: EngineerFactoryInput) => 'reference' | 'probe';
  usage?: UsageItem[];
  /** Extra files written into the worktree (adversarial tests). */
  extraFiles?: (input: EngineerFactoryInput) => Record<string, string>;
  calls?: EngineerFactoryInput[];
  /** The prediction step fails with this message (the runner then blocks the run before any change). */
  predictionFails?: (input: EngineerFactoryInput) => string | null;
}

export function defaultChoice(input: EngineerFactoryInput): 'reference' | 'probe' {
  const instructed = input.arm === 'static_instructions';
  return instructed || input.suppliedContext.experience_refs.length > 0 ? 'reference' : 'probe';
}

/** Deterministic engineer (TEST FIXTURE): prediction lists the files it will change; consequence files only when it received experience. */
export function fixtureEngineerFactory(options: FixtureEngineerOptions = {}): EngineerFactory {
  return (input) => {
    options.calls?.push(input);
    const choice = (options.choose ?? defaultChoice)(input);
    const probe = input.task.hidden.probes[0];
    const files = choice === 'reference' || !probe ? input.task.hidden.reference : probe.files;
    const adapter: AgentSessionAdapter & { lastPredictionError: string | null } = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      lastPredictionError: null,
      preparePrediction({ request, baseRevision }) {
        const failure = options.predictionFails?.(input) ?? null;
        if (failure) {
          adapter.lastPredictionError = failure;
          return null;
        }
        const targets = [...new Set([...Object.keys(files), ...(input.suppliedContext.experience_refs.length > 0 ? input.task.hidden.consequenceFiles : [])])];
        return sealImpactPrediction({
          schema: 'aeos.impact-prediction/v1',
          id: randomUUID(),
          scope: {
            enterprise_id: request.scope.enterprise_id,
            company_id: request.scope.company_id,
            company_key: request.scope.company_key,
            work_order_id: request.scope.work_order_id,
            execution_id: request.execution_id,
          },
          recorded_at: new Date(Date.now() - 2000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
          recorded_by: { handle: request.scope.agent_handle, agent_id: request.scope.agent_id },
          risk_level: request.governing_risk,
          depth: 'standard',
          change_summary: `Fixture applies the ${choice} files of ${input.task.id}.`,
          repository_revision: baseRevision,
          targets: targets.map((ref) => ({ kind: 'file' as const, ref })),
          predicted_effects: [
            {
              id: 'PE-1',
              target: { kind: 'file', ref: targets[0] as string },
              effect: 'Fixture effect.',
              category: 'functional',
              likelihood: 'high',
              confidence: 'high',
              evidence_refs: [{ kind: 'code_reference', ref: targets[0] as string }],
            },
          ],
          invariants_at_risk: [],
          existing_tests: [],
          missing_tests: [],
          uncertainty: 'Deterministic fixture.',
          supersedes: null,
        });
      },
      async execute({ workspaceDir }) {
        applyFiles(workspaceDir, files);
        const extra = options.extraFiles?.(input) ?? {};
        if (Object.keys(extra).length > 0) applyFiles(workspaceDir, extra);
        return {
          status: 'completed',
          verifiedSummary: `Fixture applied ${choice} files for ${input.task.id}.`,
          decisions: [],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic-local', resolved: 'deterministic-local@0.1.0', pinned: true },
          toolCalls: 1,
          ...(options.usage ? { usage: options.usage } : {}),
          commitMessage: `Fixture ${choice} for ${input.task.id}`,
        };
      },
    };
    return adapter;
  };
}
