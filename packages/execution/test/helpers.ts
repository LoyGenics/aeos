import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { digestOf } from '@aeos/contracts';
import {
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  sealImpactPrediction,
  toUtcSecondTimestamp,
  type AgentRunRequest,
  type ImpactPrediction,
  type RiskLevel,
} from '../src/index.ts';

export interface TempGitRepo {
  dir: string;
  baseRevision: string;
  cleanup: () => void;
}

function runGit(cwd: string, args: ReadonlyArray<string>): string {
  return execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Creates a real temporary `git init` repository populated with files and an initial commit. */
export function createTempGitRepo(files: Record<string, string>): TempGitRepo {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aeos-exec-repo-')));
  runGit(dir, ['init', '-b', 'main']);
  runGit(dir, ['config', 'user.name', 'AEOS Test Fixture']);
  runGit(dir, ['config', 'user.email', 'test@aeos.local']);
  runGit(dir, ['config', 'commit.gpgsign', 'false']);

  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(dir, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, 'utf8');
  }

  runGit(dir, ['add', '-A']);
  runGit(dir, ['commit', '-m', 'Initial commit']);
  const baseRevision = runGit(dir, ['rev-parse', 'HEAD']).trim();

  return {
    dir,
    baseRevision,
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function createSampleRunRequest(params: {
  baseRevision: string;
  executionId?: string;
  enterpriseId?: string;
  companyId?: string;
  workOrderId?: string;
  agentId?: string;
  agentHandle?: string;
  governingRisk?: RiskLevel;
  dataOrigin?: 'production' | 'research' | 'synthetic_fixture';
  maxWallClockMinutes?: number;
}): AgentRunRequest {
  const governingRisk = params.governingRisk ?? 'medium';
  return {
    schema: 'aeos.agent-run-request/v1',
    id: randomUUID(),
    execution_id: params.executionId ?? randomUUID(),
    created_at: toUtcSecondTimestamp(new Date()),
    data_origin: params.dataOrigin ?? 'production',
    scope: {
      enterprise_id: params.enterpriseId ?? randomUUID(),
      company_id: params.companyId ?? randomUUID(),
      company_key: 'software',
      work_order_id: params.workOrderId ?? randomUUID(),
      agent_id: params.agentId ?? randomUUID(),
      agent_handle: params.agentHandle ?? 'software.engineering.backend-engineer',
    },
    backend_key: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.key,
    contract: 'agent_session',
    governing_risk: governingRisk,
    standards_lock_digest: digestOf({ schema: 'aeos.standards-lock/v1', test: true }),
    context_packet_ref: {
      id: randomUUID(),
      digest: digestOf({ context: 'test-packet' }),
    },
    workspace: {
      repository_ref: 'github.com/aeos-test/billing-service',
      base_revision: params.baseRevision,
      isolation_mode: 'git_worktree',
      concurrent_writers: false,
    },
    objective: 'Fix monthly invoice subtotal calculation so discount rounding preserves integer cents.',
    requirements_refs: ['REQ-1'],
    acceptance_criteria_refs: ['AC-1'],
    constraints: ['Keep existing public exports backward compatible.'],
    tool_policy: {
      allowed_tools: ['file_read', 'file_edit', 'shell', 'git'],
      network_egress: 'denied',
      approval_required_tools: ['git_push'],
    },
    budgets: {
      cost_limit: '5',
      currency: 'USD',
      token_limit: null,
      max_wall_clock_minutes: params.maxWallClockMinutes ?? 15,
      max_retries: 1,
      max_tool_calls: 50,
    },
    pre_action_prediction_required: governingRisk !== 'low',
    handoff_from: null,
  };
}

export function createValidPredictionForRequest(
  request: AgentRunRequest,
  overrides: {
    recordedAt?: string;
    riskLevel?: RiskLevel;
    depth?: 'light' | 'standard' | 'deep';
    changeSummary?: string;
    executionId?: string;
    enterpriseId?: string;
  } = {},
): ImpactPrediction {
  const riskLevel = overrides.riskLevel ?? request.governing_risk;
  const depth =
    overrides.depth ??
    (riskLevel === 'high' || riskLevel === 'critical'
      ? 'deep'
      : riskLevel === 'medium'
        ? 'standard'
        : 'light');

  return sealImpactPrediction({
    schema: 'aeos.impact-prediction/v1',
    id: randomUUID(),
    scope: {
      enterprise_id: overrides.enterpriseId ?? request.scope.enterprise_id,
      company_id: request.scope.company_id,
      company_key: request.scope.company_key,
      work_order_id: request.scope.work_order_id,
      execution_id: overrides.executionId ?? request.execution_id,
    },
    recorded_at: overrides.recordedAt ?? toUtcSecondTimestamp(new Date(Date.now() - 2000)),
    recorded_by: {
      handle: request.scope.agent_handle,
      agent_id: request.scope.agent_id,
    },
    risk_level: riskLevel,
    depth,
    change_summary:
      overrides.changeSummary ??
      'Update invoice subtotal discount rounding in src/billing.mjs so totals match integer cents.',
    repository_revision: request.workspace.base_revision,
    targets: [{ kind: 'file', ref: 'src/billing.mjs' }],
    predicted_effects: [
      {
        id: 'PE-1',
        target: { kind: 'file', ref: 'src/billing.mjs' },
        effect: 'Invoice totals round cleanly to integer cents without floating-point drift.',
        category: 'functional',
        likelihood: 'high',
        confidence: 'high',
        evidence_refs: [{ kind: 'code_reference', ref: 'src/billing.mjs#L1' }],
      },
    ],
    invariants_at_risk: [
      {
        id: 'INV-1',
        statement: 'Discounted invoice total must never be negative.',
        source: 'business_rule',
      },
    ],
    existing_tests: [{ ref: 'test/billing.test.mjs', covers: ['PE-1', 'INV-1'] }],
    missing_tests: [],
    uncertainty: 'Downstream invoice formatting callers outside this repository were not inspected.',
    supersedes: null,
  });
}

/** Deterministic advancing virtual clock (advances by 2 seconds on every call). */
export function createAdvancingClock(startIso = '2026-11-26T12:00:00Z', stepSeconds = 2): () => Date {
  let currentMs = Date.parse(startIso);
  return () => {
    const out = new Date(currentMs);
    currentMs += stepSeconds * 1000;
    return out;
  };
}
