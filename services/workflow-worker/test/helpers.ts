import { execFileSync, spawn, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkPrediction } from '@aeos/contracts';
import {
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  probeInstalledCliBackends,
  validateAgentRunResult,
  validateExecutionMetadata,
  validateExperienceEpisode,
  validateImpactPrediction,
  type ConnectionRecord,
  type ExecutionBackend,
} from '@aeos/execution';
import type { FetchFn } from '../src/coreApi.ts';
import type { SoftwareWorkOrderInput } from '../src/types.ts';

export const HANDLES = {
  ba: 'software.product.business-analyst',
  architect: 'software.architecture.solution-architect',
  engineer: 'software.backend.backend-engineer',
  qa: 'software.quality.qa-engineer',
};

export function createRepo(): { dir: string; cleanup: () => void } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aeos-worker-repo-')));
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'math', type: 'module' }),
    'src/math.mjs': 'export const add = (a, b) => a - b;\n',
    'test/math.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/math.mjs';\ntest('adds', () => assert.equal(add(2, 3), 5));\n",
  };
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-b', 'main');
  git('config', 'user.name', 'AEOS Test');
  git('config', 'user.email', 'test@aeos.local');
  git('config', 'commit.gpgsign', 'false');
  git('add', '-A');
  git('commit', '-m', 'init');
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const FAKE_CLAUDE = String.raw`
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const argv = process.argv.slice(2);
const prompt = argv[argv.indexOf('-p') + 1] || '';
const usage = { input_tokens: 100, cache_creation_input_tokens: 10, cache_read_input_tokens: 50, output_tokens: 20 };
if (argv.includes('--json-schema')) {
  let structured;
  if (prompt.includes('predict the impact')) {
    structured = {
      change_summary: 'Replace subtraction with addition in add().',
      targets: [{ kind: 'file', ref: 'src/math.mjs' }],
      predicted_effects: [{ id: 'PE-1', target: { kind: 'file', ref: 'src/math.mjs' }, effect: 'add returns the arithmetic sum.',
        category: 'functional', likelihood: 'high', confidence: 'high', evidence_refs: [{ kind: 'code_reference', ref: 'src/math.mjs#L1' }] }],
      invariants_at_risk: [{ id: 'INV-1', statement: 'add stays a named export.', source: 'api_contract' }],
      existing_tests: [{ ref: 'test/math.test.mjs', covers: ['PE-1', 'INV-1'] }],
      missing_tests: [],
      uncertainty: 'No callers outside the repository were inspected.',
    };
  } else if (prompt.includes('Business Analyst')) {
    structured = {
      schema: 'aeos.requirements-analysis/v1',
      request_summary: 'Make add() return the arithmetic sum of its arguments.',
      scope: 'Change src/math.mjs only; keep the export name.',
      requirements: [{ id: 'REQ-1', statement: 'add(a, b) returns a + b.', priority: 'must', source: 'requester' }],
      acceptance_criteria: [{ id: 'AC-1', statement: 'add(2, 3) equals 5.', requirement_ids: ['REQ-1'],
        verification: { method: 'automated_test', evidence: 'node --test test/math.test.mjs exits 0' } }],
      assumptions: [], constraints: [], out_of_scope: [], open_questions: [],
    };
  } else {
    structured = {
      summary: 'Replace subtraction with addition in src/math.mjs.',
      targets: [{ kind: 'file', ref: 'src/math.mjs' }],
      constraints: ['Keep the add export.'],
      invariants_at_risk: [{ id: 'INV-1', statement: 'add stays a named export.', source: 'api_contract' }],
      qa_checks: [{ ac_ids: ['AC-1'], command_index: 0, description: 'Unit test for add' }, { ac_ids: ['AC-1'], command_index: 9, description: 'invented' }],
    };
  }
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, structured_output: structured,
    session_id: 'plan', modelUsage: { 'claude-test-model': {} }, total_cost_usd: 0.001, usage }));
  process.exit(0);
}
if (process.env.FAKE_SESSION === 'crash') { process.stderr.write('not logged in\n'); process.exit(2); }
const out = (e) => process.stdout.write(JSON.stringify(e) + '\n');
out({ type: 'system', subtype: 'init', session_id: 'sess', model: 'claude-test-model' });
const target = join(process.cwd(), 'src/math.mjs');
out({ type: 'assistant', message: { model: 'claude-test-model', content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: target } }] } });
writeFileSync(target, 'export const add = (a, b) => a + b;\n');
out({ type: 'result', subtype: 'success', is_error: false, num_turns: 2, session_id: 'sess', result: 'Fixed add.', total_cost_usd: 0.002, usage });
`;

export function fakeClaude(mode: 'success' | 'crash' = 'success') {
  const dir = mkdtempSync(join(tmpdir(), 'aeos-worker-claude-'));
  const script = join(dir, 'claude.cjs');
  writeFileSync(script, FAKE_CLAUDE);
  const spawnFn = (_command: string, args: ReadonlyArray<string>, options: SpawnOptions) =>
    spawn(process.execPath, [script, ...args], { ...options, env: { ...(options.env as Record<string, string>), FAKE_SESSION: mode } });
  return { spawnFn, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export function claudeDescriptor(): ExecutionBackend {
  const [descriptor] = probeInstalledCliBackends({ probeFn: () => ({ status: 0, stdout: '2.1.311 (Claude Code)', stderr: '' }), verifiedAt: '2026-11-28' });
  if (!descriptor) throw new Error('no descriptor');
  return descriptor;
}

interface StoredRun {
  id: string;
  work_order_key: string;
  backend_key: string;
  agent_handle: string;
  status: string;
  standards_lock_digest: string;
  context_packet: unknown;
  completions: unknown[];
  cancel_reason?: string;
  impact_predictions: Array<{ prediction_id: string; digest: string; risk_level: string; recorded_at: string; received_at: string; payload: unknown }>;
}

/** In-memory stand-in for the core-api endpoints the worker calls, validating payloads like the real API. */
export function fakeCoreApi(
  options: {
    risk?: 'low' | 'medium' | 'high' | 'critical';
    claudeAvailability?: 'unverified' | 'available' | 'unavailable' | 'unregistered';
    state?: string;
    /** Extra registered CLI backends (ADR-0022 routing). */
    extraBackends?: ExecutionBackend[];
    /** Active AI connections served by GET /api/v1/ai_connections; undefined mimics a control plane without the endpoint. */
    connections?: ConnectionRecord[];
  } = {},
) {
  const enterpriseId = randomUUID();
  // Mirrors core-api serializers: company_ref has no id; GET /companies/:key does.
  const company = { id: randomUUID(), key: 'software', name: 'Software' };
  const companyRef = { key: company.key, name: company.name };
  const workOrder = {
    id: randomUUID(), key: 'WO-1', title: 'Fix add()', description: 'add() subtracts instead of adding.', state: options.state ?? 'queued', company: companyRef,
    risk_classification: options.risk ?? 'low',
    requirements: [{ id: 'REQ-1', statement: 'add(a, b) returns a + b.' }],
    acceptance_criteria: [{ id: 'AC-1', statement: 'add(2, 3) equals 5.' }],
  };
  const agents = Object.fromEntries(
    Object.values(HANDLES).map((handle) => [handle, { id: randomUUID(), handle, display_name: handle, status: 'active', role: { key: handle.split('.').pop(), title: handle }, company: companyRef }]),
  );
  const claude = claudeDescriptor();
  if (options.claudeAvailability === 'available') {
    claude.availability = { ...claude.availability, status: 'available' };
    claude.terms = { ...claude.terms, unattended_use: 'permitted' };
  }
  if (options.claudeAvailability === 'unavailable') claude.availability = { ...claude.availability, status: 'unavailable' };
  const registered = [...(options.claudeAvailability === 'unregistered' ? [] : [claude]), ...(options.extraBackends ?? []), DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR];
  const backends = registered.map((d) => ({
    key: d.key, availability_status: d.availability.status, unattended_use: d.terms.unattended_use, descriptor: d,
  }));
  const registryDigest = `sha256:${'a'.repeat(64)}`;
  const runs = new Map<string, StoredRun>();
  const episodes: Array<{ episode_id: string; version: number; digest: string; payload: unknown }> = [];
  const problems: string[] = [];
  const transitions: Array<{ event: string; from: string; to: string; reason: string }> = [];
  const lifecycle: Record<string, Record<string, string>> = {
    enqueue: { approved: 'queued' },
    start: { queued: 'running' },
    submit_for_review: { running: 'review' },
    fail: { running: 'failed' },
  };

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const problem = (status: number, title: string) => json(status, { type: `https://aeos.dev/problems/${title}`, title, status });

  const fetchFn: FetchFn = async (url, init) => {
    const { pathname } = new URL(url);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if ((init.headers as Record<string, string>)['Authorization'] !== 'Bearer aeos_test') return problem(401, 'unauthenticated');
    if (method === 'GET' && pathname === '/api/v1/enterprise') return json(200, { data: { id: enterpriseId, key: 'aeos', name: 'AEOS' } });
    if (method === 'GET' && pathname === '/api/v1/registry') return json(200, { data: { digest: registryDigest, registry_version: '0.3.1' } });
    if (method === 'GET' && pathname === `/api/v1/work_orders/${workOrder.key}`) return json(200, { data: workOrder });
    if (method === 'GET' && pathname === `/api/v1/companies/${company.key}`) return json(200, { data: company });
    if (method === 'POST' && pathname === `/api/v1/work_orders/${workOrder.key}/transitions`) {
      const to = lifecycle[body.event]?.[workOrder.state];
      if (!to) return problem(422, 'invalid-transition');
      transitions.push({ event: body.event, from: workOrder.state, to, reason: body.reason });
      workOrder.state = to;
      return json(200, { data: { work_order: { key: workOrder.key, state: to } } });
    }
    if (method === 'GET' && pathname.startsWith('/api/v1/agents/')) {
      const agent = agents[decodeURIComponent(pathname.split('/').pop() as string)];
      return agent ? json(200, { data: agent }) : problem(404, 'not-found');
    }
    if (method === 'GET' && pathname === '/api/v1/execution_backends') return json(200, { data: backends });
    if (method === 'GET' && pathname === '/api/v1/ai_connections' && options.connections) return json(200, { data: options.connections });
    if (pathname === '/api/v1/agent_runs' && method === 'POST') {
      if (runs.has(body.id)) return problem(422, 'agent-run-error');
      const run: StoredRun = {
        id: body.id, work_order_key: body.work_order_key, backend_key: body.backend_key, agent_handle: body.agent_handle,
        status: 'running', standards_lock_digest: body.standards_lock_digest ?? registryDigest, context_packet: body.context_packet ?? {}, completions: [], impact_predictions: [],
      };
      runs.set(run.id, run);
      return json(201, { data: run });
    }
    const runMatch = pathname.match(/^\/api\/v1\/agent_runs\/([^/]+)(?:\/(complete|cancel|impact_predictions))?$/);
    if (runMatch) {
      const run = runs.get(runMatch[1] as string);
      if (!run) return problem(404, 'not-found');
      if (method === 'GET' && !runMatch[2]) return json(200, { data: run });
      if (['completed', 'failed', 'cancelled', 'blocked', 'timed_out'].includes(run.status)) return problem(422, 'agent-run-error');
      if (runMatch[2] === 'impact_predictions') {
        const prediction = body.prediction;
        const errors = [...validateImpactPrediction(prediction), ...checkPrediction(prediction).map((p) => p.code)];
        if (errors.length > 0 || prediction.scope.execution_id !== run.id) {
          problems.push(`prediction ${run.id}: ${errors.join('; ') || 'execution_id mismatch'}`);
          return problem(422, 'agent-run-error');
        }
        const receivedAt = new Date(Math.max(Date.now(), Date.parse(prediction.recorded_at))).toISOString().replace(/\.\d+Z$/, 'Z');
        const record = { prediction_id: prediction.id, digest: prediction.seal.digest, risk_level: prediction.risk_level, recorded_at: prediction.recorded_at, received_at: receivedAt, payload: prediction };
        run.impact_predictions.push(record);
        return json(201, { data: record });
      }
      if (runMatch[2] === 'complete') {
        const metaErrors = validateExecutionMetadata(body.execution_metadata);
        if (metaErrors.length > 0 || body.execution_metadata.execution_id !== run.id) {
          problems.push(`complete ${run.id}: ${metaErrors.join('; ') || 'execution_id mismatch'}`);
          return problem(422, 'agent-run-error');
        }
        if (body.result_payload && validateAgentRunResult(body.result_payload).length > 0) return problem(422, 'agent-run-error');
        run.status = body.status;
        run.completions.push(body);
        return json(200, { data: run });
      }
      run.status = 'cancelled';
      run.cancel_reason = body.reason;
      return json(200, { data: run });
    }
    if (pathname === '/api/v1/experience/episodes') {
      if (method === 'GET') return json(200, { data: episodes });
      const errors = validateExperienceEpisode(body.episode);
      if (errors.length > 0) {
        problems.push(`episode: ${errors.join('; ')}`);
        return problem(422, 'invalid-episode');
      }
      const recorded = { episode_id: body.episode.id, version: body.episode.provenance?.version ?? 1, digest: `sha256:${'b'.repeat(64)}`, payload: body.episode };
      episodes.push(recorded);
      return json(201, { data: recorded });
    }
    return problem(404, 'not-found');
  };

  return { fetchFn, runs, episodes, problems, transitions, workOrder, enterpriseId };
}

export function startInput(repoDir: string, overrides: Partial<SoftwareWorkOrderInput> = {}): SoftwareWorkOrderInput {
  return {
    workOrderKey: 'WO-1',
    businessAnalystHandle: HANDLES.ba,
    architectHandle: HANDLES.architect,
    engineerHandle: HANDLES.engineer,
    qaHandle: HANDLES.qa,
    repoDir,
    repositoryRef: 'github.com/aeos-test/math',
    verificationCommands: [[process.execPath, '--test', 'test/math.test.mjs']],
    dataOrigin: 'production',
    supervised: true,
    engineerRunId: randomUUID(),
    qaRunId: randomUUID(),
    businessAnalystRunId: randomUUID(),
    architectRunId: randomUUID(),
    ...overrides,
  };
}
