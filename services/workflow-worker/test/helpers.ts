import { execFileSync, spawn, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  checkConsequenceChains,
  checkEpisode,
  checkPrediction,
  digestOf,
  evaluateConsequenceApplicability,
  LESSON_REVIEW_DEFAULT_DAYS,
  lessonReviewDecision,
  outcomeAssociation,
  type ConsequenceClaim,
} from '@aeos/contracts';
import {
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  probeInstalledCliBackends,
  standardsRegistryDigest,
  validateAgentRunResult,
  validateExecutionMetadata,
  validateExperienceEpisode,
  validateImpactPrediction,
  validateSchema,
  type ConnectionRecord,
  type ExecutionBackend,
  type ExecutionMetadata,
  type ExperienceEpisode,
} from '@aeos/execution';
import { DEFAULT_COMMAND_ISOLATION, type CommandIsolationConfig } from '../src/config.ts';
import type { FetchFn, LessonDetailRecord, LessonOutcomeRecord, LessonOutcomeResponse, LessonRecord, LessonVersionDocument, WorkOrderDetail } from '../src/coreApi.ts';
import type { SoftwareWorkOrderInput } from '../src/types.ts';

/**
 * Fixture verification commands invoke the host node binary (process.execPath), so
 * activity tests run supervised with Docker unavailable and the operator's host
 * opt-in set: the path recorded as `isolation: host` (ADR-0021).
 */
export const SUPERVISED_HOST_ISOLATION: CommandIsolationConfig = {
  ...DEFAULT_COMMAND_ISOLATION,
  dockerBinary: '/nonexistent/aeos-docker',
  allowSupervisedHost: true,
};

/** Digest of this repository's standards registry (what core-api imports from the committed snapshot). */
export const REGISTRY_DIGEST = standardsRegistryDigest(new URL('../../..', import.meta.url).pathname);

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
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const argv = process.argv.slice(2);
if (process.env.FAKE_CAPTURE_DIR) {
  let stdin = '';
  try { stdin = readFileSync(0, 'utf8'); } catch { stdin = ''; }
  const name = Date.now() + '-' + process.pid + '-' + Math.random().toString(16).slice(2) + '.json';
  writeFileSync(join(process.env.FAKE_CAPTURE_DIR, name), JSON.stringify({ argv, stdin, cwd: process.cwd() }));
}
const prompt = argv[argv.indexOf('-p') + 1] || '';
const mode = process.env.FAKE_SESSION || 'success';
const noUsage = mode === 'no_usage';
const usage = noUsage ? undefined : { input_tokens: 100, cache_creation_input_tokens: 10, cache_read_input_tokens: 50, output_tokens: 20 };
const cost = (amount) => (noUsage ? {} : { total_cost_usd: amount });
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
if (argv.includes('--json-schema')) {
  if (mode === 'slow_architect' && prompt.includes('Solution Architect')) sleep(4000);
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
    // 'clarify' (ADR-0032): a blocking question until the requester's answer to Q-1 is in the prompt.
    const answered = prompt.includes('Q-1 answer:');
    const nonBlocking = { question: 'Is overflow beyond Number.MAX_SAFE_INTEGER in scope?', blocking: false, answer: null };
    const openQuestions = mode !== 'clarify' ? [] : answered
      ? [nonBlocking, { question: 'Should add() also accept numeric strings such as "2"?', blocking: true, answer: 'Requester: numbers only (Q-1).' }]
      : [{ question: 'Should add() also accept numeric strings such as "2"?', blocking: true, answer: null }, nonBlocking];
    structured = {
      schema: 'aeos.requirements-analysis/v1',
      request_summary: 'Make add() return the arithmetic sum of its arguments.',
      scope: 'Change src/math.mjs only; keep the export name.',
      requirements: [{ id: 'REQ-1', statement: 'add(a, b) returns a + b.', priority: 'must', source: 'requester' }],
      acceptance_criteria: [{ id: 'AC-1', statement: mode === 'vague' ? 'add() is fast and returns 5 for add(2, 3).' : 'add(2, 3) equals 5.', requirement_ids: ['REQ-1'],
        verification: { method: 'automated_test', evidence: 'node --test test/math.test.mjs exits 0' } }],
      assumptions: [], constraints: [], out_of_scope: [], open_questions: openQuestions,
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
    session_id: 'plan', modelUsage: { 'claude-test-model': {} }, ...cost(0.001), ...(usage ? { usage } : {}) }));
  process.exit(0);
}
if (mode === 'crash') { process.stderr.write('not logged in\n'); process.exit(2); }
const out = (e) => process.stdout.write(JSON.stringify(e) + '\n');
out({ type: 'system', subtype: 'init', session_id: 'sess', model: 'claude-test-model' });
const target = join(process.cwd(), 'src/math.mjs');
out({ type: 'assistant', message: { model: 'claude-test-model', content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: target } }] } });
writeFileSync(target, 'export const add = (a, b) => a + b;\n');
if (mode === 'slow_session') { if (process.env.FAKE_CAPTURE_DIR) writeFileSync(join(process.env.FAKE_CAPTURE_DIR, '..', 'session-started'), ''); sleep(30000); }
out({ type: 'result', subtype: 'success', is_error: false, num_turns: 2, session_id: 'sess', result: 'Fixed add.', ...cost(0.002), ...(usage ? { usage } : {}) });
`;

export interface CapturedInvocation {
  argv: string[];
  stdin: string;
  cwd: string;
  /** The `-p` prompt as the CLI received it. */
  prompt: string;
  kind: 'business_analyst' | 'solution_architect' | 'impact_prediction' | 'engineer_session';
}

export type FakeClaudeMode = 'success' | 'crash' | 'no_usage' | 'slow_session' | 'slow_architect' | 'vague' | 'clarify';

/** A fake `claude` CLI process; `source` replaces the default script (scenario tests script their own sessions). */
export function fakeClaude(mode: FakeClaudeMode = 'success', source: string = FAKE_CLAUDE) {
  const dir = mkdtempSync(join(tmpdir(), 'aeos-worker-claude-'));
  const captureDir = join(dir, 'captured');
  mkdirSync(captureDir);
  const script = join(dir, 'claude.cjs');
  writeFileSync(script, source);
  const spawnFn = (_command: string, args: ReadonlyArray<string>, options: SpawnOptions) =>
    spawn(process.execPath, [script, ...args], { ...options, env: { ...(options.env as Record<string, string>), FAKE_SESSION: mode, FAKE_CAPTURE_DIR: captureDir } });
  /** Invocations recorded by the fake CLI process itself (argv and stdin), oldest first; clears them. */
  const takeInvocations = (): CapturedInvocation[] => {
    const files = readdirSync(captureDir).sort();
    const invocations = files.map((file) => {
      const raw = JSON.parse(readFileSync(join(captureDir, file), 'utf8')) as { argv: string[]; stdin: string; cwd: string };
      const prompt = raw.argv[raw.argv.indexOf('-p') + 1] ?? '';
      const kind: CapturedInvocation['kind'] = !raw.argv.includes('--json-schema')
        ? 'engineer_session'
        : prompt.includes('predict the impact')
          ? 'impact_prediction'
          : prompt.includes('Business Analyst')
            ? 'business_analyst'
            : 'solution_architect';
      return { ...raw, prompt, kind };
    });
    for (const file of files) rmSync(join(captureDir, file));
    return invocations;
  };
  /** True once a `slow_session` engineer session is running. */
  const sessionStarted = () => existsSync(join(dir, 'session-started'));
  return { spawnFn, takeInvocations, sessionStarted, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export function claudeDescriptor(): ExecutionBackend {
  const [descriptor] = probeInstalledCliBackends({ probeFn: () => ({ status: 0, stdout: '2.1.311 (Claude Code)', stderr: '' }), verifiedAt: '2026-11-28' });
  if (!descriptor) throw new Error('no descriptor');
  return descriptor;
}

interface StoredRun {
  id: string;
  /** Heartbeats received while active (POST /agent_runs/:id/heartbeat). */
  heartbeats?: number;
  work_order_key: string;
  backend_key: string;
  agent_handle: string;
  status: string;
  standards_lock_digest: string;
  context_packet: unknown;
  context_packet_digest: string | null;
  execution_metadata_digest?: string | null;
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
    budget?: Record<string, unknown>;
    /** Extra registered CLI backends (ADR-0022 routing). */
    extraBackends?: ExecutionBackend[];
    /** Active AI connections served by GET /api/v1/ai_connections; undefined mimics a control plane without the endpoint. */
    connections?: ConnectionRecord[];
    /** Registry digest core-api serves and records on runs (default: this repository's registry). */
    registryDigest?: string;
    /** Refuse every clarification post (e.g. a registry without the requirements-analysis evaluator, ADR-0032). */
    refuseClarifications?: boolean;
    /** WO-1's data classification (ADR-0040; core-api's default is internal). */
    dataClassification?: string;
  } = {},
) {
  const enterpriseId = randomUUID();
  // Mirrors core-api serializers: company_ref has no id; GET /companies/:key does.
  const company = { id: randomUUID(), key: 'software', name: 'Software' };
  const companyRef = { key: company.key, name: company.name };
  type FakeWorkOrder = {
    id: string; key: string; title: string; description: string | null; state: string; company: typeof companyRef;
    risk_classification: 'low' | 'medium' | 'high' | 'critical'; data_classification: string; required_capabilities: string[];
    requirements: Array<{ id: string; statement: string }>; acceptance_criteria: Array<{ id: string; statement: string }>;
    budget: Record<string, unknown>;
    academy_practice?: WorkOrderDetail['academy_practice'];
  };
  const workOrder: FakeWorkOrder = {
    id: randomUUID(), key: 'WO-1', title: 'Fix add()', description: 'add() subtracts instead of adding.', state: options.state ?? 'queued', company: companyRef,
    risk_classification: options.risk ?? 'low', data_classification: options.dataClassification ?? 'internal', required_capabilities: [],
    requirements: [{ id: 'REQ-1', statement: 'add(a, b) returns a + b.' }],
    acceptance_criteria: [{ id: 'AC-1', statement: 'add(2, 3) equals 5.' }],
    // Mirrors WorkManagement::WorkOrder::DEFAULT_BUDGET.
    budget: options.budget ?? { currency: 'USD', limit: '50', token_limit: null, max_retries: 2, max_rework_cycles: 3, max_delegation_depth: 3, max_wall_clock_minutes: 60 },
  };
  const workOrders = new Map<string, FakeWorkOrder>([[workOrder.key, workOrder]]);
  /** Adds another work order of the same company (e.g. a related task). */
  const addWorkOrder = (overrides: Partial<FakeWorkOrder> & { key: string }): FakeWorkOrder => {
    const added: FakeWorkOrder = { ...structuredClone(workOrder), id: randomUUID(), state: 'queued', ...overrides };
    workOrders.set(added.key, added);
    return added;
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
  // Like core-api after bin/rails aeos:standards:import of this repository's committed snapshot.
  const registryDigest = options.registryDigest ?? REGISTRY_DIGEST;
  const runs = new Map<string, StoredRun>();
  /** Recorded like Execution::InteractionRecorder (ADR-0026 amendment). */
  const interactions: Array<{ id: string; kind: string; source_agent_run_id: string; target_agent_run_id: string; artifact_digests: string[] }> = [];
  /** Mirrors IntelligenceSerializer.episode (id is the core-api record id; episode_id the document id). */
  type StoredEpisode = { id: string; episode_id: string; version: number; company_id: string | null; data_origin: string; digest: string; payload: ExperienceEpisode };
  const episodes: StoredEpisode[] = [];
  const lessons: LessonRecord[] = [];
  /** Per lesson: source episodes, immutable version documents and recorded outcomes. */
  const lessonHistory = new Map<string, { sourceEpisodeIds: string[]; versions: LessonDetailRecord['versions']; outcomes: LessonOutcomeRecord[] }>();
  const requests: Array<{ method: string; path: string; query?: string; body?: unknown }> = [];
  const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const workerPrincipalId = randomUUID();

  /** Experience::LessonManager.normalized_applicability. */
  const normalizedApplicability = (value: unknown): Record<string, unknown> => {
    const applicability = value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
    const list = (v: unknown) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
    const technologies = list(applicability['technologies']).flatMap((entry) => {
      if (entry && typeof entry === 'object') {
        const tech = entry as Record<string, unknown>;
        return [{ name: tech['name'] ?? null, range: tech['range'] ?? null }];
      }
      return entry === '' || entry === null || entry === undefined ? [] : [{ name: String(entry), range: null }];
    });
    return { ...applicability, technologies, conditions: list(applicability['conditions']), not_applicable_when: list(applicability['not_applicable_when']) };
  };
  /** Experience::LessonManager.build_document — the verbatim aeos.experience-lesson-version/v1 document. */
  const lessonDocument = (lesson: LessonRecord, sourceEpisodeIds: string[], change: Record<string, unknown>): LessonVersionDocument => ({
    schema: 'aeos.experience-lesson-version/v1',
    lesson_id: lesson.id,
    enterprise_id: enterpriseId,
    company_id: lesson.company_id,
    key: lesson.key,
    version: lesson.version,
    distillation_level: lesson.distillation_level,
    evidence_level: lesson.evidence_level,
    data_origin: lesson.data_origin,
    title: lesson.title,
    mechanism: lesson.mechanism,
    applicability: lesson.applicability,
    limitations: lesson.limitations,
    recommendation: lesson.recommendation,
    source_episodes: episodes
      .filter((e) => sourceEpisodeIds.includes(e.id))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((e) => ({ id: e.id, digest: e.digest })),
    registry_ref: null,
    change,
  });
  const appendVersion = (lesson: LessonRecord, changeKind: string, change: Record<string, unknown>) => {
    const history = lessonHistory.get(lesson.id);
    if (!history) throw new Error(`no lesson ${lesson.id}`);
    const document = lessonDocument(lesson, history.sourceEpisodeIds, change);
    lesson.digest = digestOf(document);
    history.versions.push({
      version: lesson.version, distillation_level: lesson.distillation_level, change_kind: changeKind, rolled_back_to_version: null,
      registry_item_version_id: null, created_by_principal_id: lesson.author_principal_id, digest: lesson.digest, document, created_at: now(),
    });
  };
  /** Adds a lesson as another actor would have (tests only), with its version-1 document and served digest. */
  const addLesson = (overrides: Partial<LessonRecord>, sourceEpisodeIds: string[] = []): LessonRecord => {
    const lesson: LessonRecord = {
      id: randomUUID(), company_id: company.id, source_episode_id: sourceEpisodeIds[0] ?? null, key: `lesson-${lessons.length + 1}`, version: 1, digest: '',
      distillation_level: 'L1', status: 'candidate', evidence_level: 'hypothesis', data_origin: 'production', title: 'Untitled lesson',
      mechanism: 'Unknown mechanism.', applicability: normalizedApplicability({}), limitations: [], recommendation: null, evaluation_evidence: {}, evaluation: null,
      promoted_registry_item_key: null, registry_ref: null, author_principal_id: randomUUID(), verified_by_principal_id: null, verified_at: null,
      review_by: null, stale: false, source_classification: 'internal', evidence_retain_until: null, evidence_expired: false,
      open_contradiction_count: 0, created_at: now(), updated_at: now(), ...overrides,
    };
    lessons.push(lesson);
    lessonHistory.set(lesson.id, { sourceEpisodeIds, versions: [], outcomes: [] });
    appendVersion(lesson, 'created', { kind: 'created', supersedes_version: null, rolled_back_to_version: null });
    return lesson;
  };
  /**
   * TEST FIXTURE ONLY: stands in for the human lesson lifecycle (a held-out evaluation recorded by
   * one person, verification by another) so a later run can retrieve the lesson. The worker never does this.
   */
  const fixtureVerifyLesson = (id: string): LessonRecord => {
    const lesson = lessons.find((l) => l.id === id);
    if (!lesson) throw new Error(`no lesson ${id}`);
    lesson.status = 'verified';
    lesson.verified_by_principal_id = randomUUID();
    lesson.verified_at = now();
    // Like LessonManager.verify!: a bounded review date (ADR-0031).
    lesson.review_by = new Date(Date.now() + LESSON_REVIEW_DEFAULT_DAYS * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');
    lesson.evaluation = {
      id: randomUUID(), lesson_version: lesson.version, lesson_digest: lesson.digest, evaluator_principal_id: randomUUID(), passed: true,
      case_count: 1, passed_case_count: 1, regression_count: 0, applied_case_count: 0, outcome_problems: [], learning_cost: [],
      digest: digestOf({ fixture: 'test-only stand-in for a recorded held-out evaluation', id }), evaluated_at: now(),
    };
    lesson.updated_at = now();
    return lesson;
  };
  /** TEST FIXTURE ONLY: a person's revision (LessonManager.revise!): appends a version and restarts at candidate. */
  const fixtureReviseLesson = (id: string, content: Partial<Pick<LessonRecord, 'title' | 'mechanism' | 'limitations' | 'recommendation'>>): LessonRecord => {
    const lesson = lessons.find((l) => l.id === id);
    if (!lesson) throw new Error(`no lesson ${id}`);
    const previous = lesson.version;
    Object.assign(lesson, content, { version: previous + 1, status: 'candidate', verified_by_principal_id: null, verified_at: null, review_by: null, updated_at: now() });
    appendVersion(lesson, 'revised', { kind: 'revised', supersedes_version: previous, rolled_back_to_version: null });
    return lesson;
  };
  const serializeLessonDetail = (lesson: LessonRecord): LessonDetailRecord => {
    const history = lessonHistory.get(lesson.id) as NonNullable<ReturnType<typeof lessonHistory.get>>;
    return { ...lesson, source_episode_ids: history.sourceEpisodeIds, versions: history.versions, evaluations: [], events: [], contradictions: [], outcomes: history.outcomes };
  };
  /** Aeos::LessonGates.monitor_decision. */
  const monitorDecision = (regressed: boolean[]) => {
    const total = regressed.length;
    const regressions = regressed.filter(Boolean).length;
    let consecutive = 0;
    for (const flag of [...regressed].reverse()) {
      if (!flag) break;
      consecutive += 1;
    }
    const reason = consecutive >= 2 ? 'consecutive_regressions' : total >= 3 && regressions * 4 > total ? 'regression_rate' : null;
    return { flagged: reason !== null, reason, total, regressions, consecutive } as LessonOutcomeResponse['decision'];
  };
  const problems: string[] = [];
  const transitions: Array<{ event: string; from: string; to: string; reason: string; reason_code?: string }> = [];
  const lifecycle: Record<string, Record<string, string>> = {
    enqueue: { approved: 'queued' },
    start: { queued: 'running' },
    submit_for_review: { running: 'review' },
    fail: { running: 'failed' },
    block: { running: 'blocked' },
  };

  /** Mirrors work_order_clarifications and WorkManagement::Clarifications (ADR-0032): append-only revisions. */
  type StoredClarification = {
    id: string; work_order_key: string; sequence: number; revision: number; supersedes_clarification_id: string | null;
    question: string; blocking: boolean; asked_by_agent_run_id: string; analysis_digest: string; asked_at: string;
    answer: string | null; answered_at: string | null;
  };
  const clarificationRows: StoredClarification[] = [];
  const currentClarifications = (key: string) =>
    clarificationRows.filter((row) => row.work_order_key === key && !clarificationRows.some((other) => other.supersedes_clarification_id === row.id))
      .sort((a, b) => a.sequence - b.sequence);
  const serializeClarification = (row: StoredClarification) => {
    const run = runs.get(row.asked_by_agent_run_id);
    const agent = run ? agents[run.agent_handle] : undefined;
    return {
      id: row.id, work_order_key: row.work_order_key, sequence: row.sequence, label: `Q-${row.sequence}`, revision: row.revision,
      supersedes_clarification_id: row.supersedes_clarification_id, status: row.answer === null ? 'open' : 'answered', question: row.question,
      blocking: row.blocking, asked_by: { agent_run_id: row.asked_by_agent_run_id, agent }, analysis_digest: row.analysis_digest, asked_at: row.asked_at,
      answer: row.answer, answered_by: row.answer === null ? null : { principal_id: requesterPrincipalId, display_name: 'Requester' },
      answered_at: row.answered_at, history: [],
    };
  };
  const requesterPrincipalId = randomUUID();
  /** TEST FIXTURE ONLY: stands in for a person answering on the Work Order page (the worker never answers). */
  const fixtureAnswerClarification = (id: string, answer: string) => {
    const row = clarificationRows.find((r) => r.id === id);
    if (!row) throw new Error(`no clarification ${id}`);
    const next: StoredClarification = { ...row, id: randomUUID(), revision: row.revision + 1, supersedes_clarification_id: row.id, answer, answered_at: now() };
    clarificationRows.push(next);
    return next;
  };
  /** Mirrors WorkManagement::Clarifications.record_questions!. */
  const recordClarifications = (wo: { key: string; state: string }, body: { agent_run_id?: unknown; requirements_analysis?: unknown }) => {
    const refuse = (slug: string, detail: string) => {
      problems.push(`clarifications: ${slug}`);
      return json(422, { type: `urn:aeos:problem:${slug}`, title: 'Clarification rejected', status: 422, detail });
    };
    if (options.refuseClarifications) return refuse('clarification-analysis-not-recorded', 'no requirements_analysis evaluation recorded');
    const run = runs.get(String(body.agent_run_id));
    if (!run) return refuse('invalid-parameters', 'agent_run_id must identify a visible agent run');
    if (run.work_order_key !== wo.key || run.status !== 'completed') return refuse('clarification-run-invalid', 'not a completed run of this Work Order');
    const doc = body.requirements_analysis as { open_questions?: Array<{ question: string; blocking: boolean; answer?: string | null }> };
    const schemaErrors = validateSchema('requirementsAnalysis', doc);
    if (schemaErrors.length > 0) return refuse('contract-validation-failed', schemaErrors.join('; '));
    const digest = digestOf(doc);
    const metadata = (run.completions.at(-1) as { execution_metadata?: ExecutionMetadata } | undefined)?.execution_metadata;
    if (!(metadata?.skill_evaluations ?? []).some((e) => e.subject === 'requirements_analysis' && e.subject_digest === digest)) {
      return refuse('clarification-analysis-not-recorded', `no requirements_analysis evaluation with digest ${digest}`);
    }
    if (!['draft', 'clarifying', 'running', 'blocked'].includes(wo.state)) return refuse('clarification-closed', wo.state);
    const asked = (doc.open_questions ?? []).filter((q) => (q.answer ?? '').trim().length === 0)
      .map((q) => ({ question: q.question.trim(), blocking: q.blocking === true }));
    if (asked.some((q) => q.question.length < 5 || q.question.length > 1000)) return refuse('clarification-invalid', 'question length');
    const ordered = [...asked.filter((q) => q.blocking), ...asked.filter((q) => !q.blocking)].slice(0, 10);
    const existing = currentClarifications(wo.key);
    let created = 0;
    const result = ordered.map((q) => {
      const found = existing.find((row) => row.question === q.question && row.blocking === q.blocking && (row.asked_by_agent_run_id === run.id || row.answer === null));
      if (found) return found;
      created += 1;
      const row: StoredClarification = {
        id: randomUUID(), work_order_key: wo.key, sequence: Math.max(0, ...clarificationRows.filter((r) => r.work_order_key === wo.key).map((r) => r.sequence)) + 1,
        revision: 1, supersedes_clarification_id: null, question: q.question, blocking: q.blocking, asked_by_agent_run_id: run.id,
        analysis_digest: digest, asked_at: now(), answer: null, answered_at: null,
      };
      clarificationRows.push(row);
      return row;
    });
    return json(created > 0 ? 201 : 200, { data: result.map(serializeClarification), meta: { created_count: created, omitted_count: Math.max(0, asked.length - 10), analysis_digest: digest } });
  };

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const problem = (status: number, title: string) => json(status, { type: `https://aeos.dev/problems/${title}`, title, status });

  const fetchFn: FetchFn = async (url, init) => {
    const { pathname, search, searchParams } = new URL(url);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if ((init.headers as Record<string, string>)['Authorization'] !== 'Bearer aeos_test') return problem(401, 'unauthenticated');
    requests.push({ method, path: pathname, ...(search ? { query: search } : {}), ...(body === null ? {} : { body }) });
    if (method === 'GET' && pathname === '/api/v1/enterprise') return json(200, { data: { id: enterpriseId, key: 'aeos', name: 'AEOS' } });
    if (method === 'GET' && pathname === '/api/v1/registry') return json(200, { data: { digest: registryDigest, registry_version: '0.3.1' } });
    const clarificationsMatch = pathname.match(/^\/api\/v1\/work_orders\/([^/]+)\/clarifications$/);
    if (clarificationsMatch) {
      const wo = workOrders.get(decodeURIComponent(clarificationsMatch[1] as string));
      if (!wo) return problem(404, 'not-found');
      if (method === 'GET') return json(200, { data: currentClarifications(wo.key).map(serializeClarification) });
      return recordClarifications(wo, body ?? {});
    }
    const woMatch = pathname.match(/^\/api\/v1\/work_orders\/([^/]+)(\/transitions)?$/);
    const woFound = woMatch ? workOrders.get(decodeURIComponent(woMatch[1] as string)) : undefined;
    if (method === 'GET' && woFound && !woMatch?.[2]) return json(200, { data: woFound });
    if (method === 'GET' && pathname === `/api/v1/companies/${company.key}`) return json(200, { data: company });
    if (method === 'POST' && woFound && woMatch?.[2]) {
      const to = lifecycle[body.event]?.[woFound.state];
      if (!to) return problem(422, 'invalid-transition');
      // Like WorkManagement::Lifecycle (ADR-0032): the reason code needs event block and an open blocking question.
      if (body.reason_code !== undefined) {
        const backed = currentClarifications(woFound.key).some((row) => row.blocking && row.answer === null);
        if (body.reason_code !== 'clarification_required' || body.event !== 'block' || !backed) return problem(422, 'work-order-transition-invalid');
      }
      transitions.push({ event: body.event, from: woFound.state, to, reason: body.reason, ...(body.reason_code ? { reason_code: body.reason_code } : {}) });
      woFound.state = to;
      return json(200, { data: { work_order: { key: woFound.key, state: to } } });
    }
    if (method === 'GET' && pathname.startsWith('/api/v1/agents/')) {
      const agent = agents[decodeURIComponent(pathname.split('/').pop() as string)];
      return agent ? json(200, { data: agent }) : problem(404, 'not-found');
    }
    if (method === 'GET' && pathname === '/api/v1/execution_backends') return json(200, { data: backends });
    if (method === 'GET' && pathname === '/api/v1/ai_connections' && options.connections) return json(200, { data: options.connections });
    if (pathname === '/api/v1/agent_runs' && method === 'POST') {
      if (runs.has(body.id)) return problem(422, 'agent-run-error');
      // Like core-api: the packet is stored verbatim and pinned by its canonical digest.
      const run: StoredRun = {
        id: body.id, work_order_key: body.work_order_key, backend_key: body.backend_key, agent_handle: body.agent_handle,
        status: 'running', standards_lock_digest: body.standards_lock_digest ?? registryDigest, context_packet: body.context_packet ?? {},
        context_packet_digest: body.context_packet ? digestOf(body.context_packet) : null, completions: [], impact_predictions: [],
      };
      runs.set(run.id, run);
      return json(201, { data: run });
    }
    const runMatch = pathname.match(/^\/api\/v1\/agent_runs\/([^/]+)(?:\/(complete|cancel|impact_predictions|heartbeat|interactions))?$/);
    if (runMatch) {
      const run = runs.get(runMatch[1] as string);
      if (!run) return problem(404, 'not-found');
      if (method === 'GET' && !runMatch[2]) return json(200, { data: run });
      if (runMatch[2] === 'interactions') {
        const source = runs.get(body.source_agent_run_id);
        if (!source) return problem(422, 'invalid-parameters');
        const digests: string[] = body.artifact_digests;
        const existing = interactions.find((i) => i.target_agent_run_id === run.id && i.source_agent_run_id === source.id && i.kind === body.kind);
        if (existing) {
          return [...existing.artifact_digests].sort().join() === [...digests].sort().join() ? json(200, { data: existing }) : problem(422, 'interaction-conflict');
        }
        const refused = !['handoff', 'review'].includes(body.kind) || source.id === run.id || source.work_order_key !== run.work_order_key ||
          source.agent_handle === run.agent_handle || source.status !== 'completed' || ['queued', 'cancelled'].includes(run.status) ||
          !source.execution_metadata_digest || !digests.includes(source.execution_metadata_digest);
        if (refused) return problem(422, 'interaction-rejected');
        const record = { id: randomUUID(), kind: body.kind, source_agent_run_id: source.id, target_agent_run_id: run.id, artifact_digests: digests };
        interactions.push(record);
        return json(201, { data: record });
      }
      if (['completed', 'failed', 'cancelled', 'blocked', 'timed_out'].includes(run.status)) return problem(422, 'agent-run-error');
      if (runMatch[2] === 'heartbeat') {
        run.heartbeats = (run.heartbeats ?? 0) + 1;
        return json(200, { data: run });
      }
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
        run.execution_metadata_digest = digestOf(body.execution_metadata);
        run.completions.push(body);
        return json(200, { data: run });
      }
      run.status = 'cancelled';
      run.cancel_reason = body.reason;
      return json(200, { data: run });
    }
    if (pathname === '/api/v1/experience/episodes') {
      // Like EpisodesController#index: newest first, optionally one Work Order's episodes.
      const workOrderFilter = new URL(url).searchParams.get('work_order_id');
      if (method === 'GET') {
        const listed = workOrderFilter ? episodes.filter((e) => e.payload.scope.work_order_id === workOrderFilter) : episodes;
        return json(200, { data: [...listed].reverse().map((e) => ({ ...e, work_order_id: e.payload.scope.work_order_id, recorded_at: e.payload.recorded_at })) });
      }
      // Like Experience::EpisodeRecorder: schema, then the invariants against the stored metadata and receipted predictions.
      const errors = validateExperienceEpisode(body.episode);
      if (errors.length > 0) {
        problems.push(`episode: ${errors.join('; ')}`);
        return problem(422, 'invalid-episode');
      }
      const episode = body.episode as ExperienceEpisode;
      const executionRuns = episode.executions.map((e) => runs.get(e.execution_id)).filter((r): r is StoredRun => r !== undefined);
      const metadata = executionRuns.flatMap((r) => r.completions.map((c) => (c as { execution_metadata: Record<string, unknown> }).execution_metadata));
      const predictions = executionRuns.flatMap((r) => r.impact_predictions.map((p) => p.payload as Record<string, unknown>));
      const invariantProblems = checkEpisode(episode, { metadata, predictions });
      if (invariantProblems.length > 0) {
        problems.push(`episode invariants: ${invariantProblems.map((p) => p.code).join(', ')}`);
        return problem(422, 'invalid-episode');
      }
      // Like EpisodeRecorder (ADR-0040): an episode of a Work Order takes at least its data classification.
      const governing = [...workOrders.values()].find((wo) => wo.id === episode.scope.work_order_id);
      const levels = ['internal', 'confidential', 'restricted'];
      if (governing && levels.indexOf(governing.data_classification) > levels.indexOf(episode.access.classification)) {
        problems.push(`episode classification ${episode.access.classification} below ${governing.data_classification}`);
        return problem(422, 'invalid-episode');
      }
      const recorded: StoredEpisode = {
        id: randomUUID(), episode_id: episode.id, version: episode.provenance.version, company_id: episode.scope.company_id, data_origin: episode.data_origin,
        digest: episode.seal.digest, payload: episode,
      };
      episodes.push(recorded);
      return json(201, { data: recorded });
    }
    const lessonError = (title: string, codes: string[] = []) => {
      problems.push(`lesson: ${title}${codes.length > 0 ? ` (${codes.join(', ')})` : ''}`);
      return json(422, {
        type: 'https://aeos.dev/problems/experience-lesson-error', title: 'Experience lesson operation rejected', status: 422, detail: title,
        ...(codes.length > 0 ? { errors: { problems: codes } } : {}),
      });
    };
    // Like IntelligenceSerializer.lesson: `stale` (ADR-0031) and the source-evidence facts
    // (Experience::LessonReuse, ADR-0040) are evaluated at read; without recorded sources the stored facts apply.
    const served = (lesson: LessonRecord): LessonRecord => {
      const sources = episodes.filter((e) => lessonHistory.get(lesson.id)?.sourceEpisodeIds.includes(e.id));
      const order = ['internal', 'confidential', 'restricted'];
      const dates = sources.map((e) => e.payload.retention.retain_until);
      const retainUntil = sources.length > 0 && dates.every((d) => d !== null) ? (dates as string[]).sort().at(-1) ?? null : null;
      const evidence = sources.length === 0 ? {} : {
        source_classification: sources.map((e) => e.payload.access.classification).sort((a, b) => order.indexOf(a) - order.indexOf(b)).at(-1) as string,
        evidence_retain_until: retainUntil,
        evidence_expired: retainUntil !== null && retainUntil < now().slice(0, 10),
      };
      return {
        ...lesson,
        ...evidence,
        stale: lessonReviewDecision({ status: lesson.status, registry_ref: Boolean(lesson.registry_ref), review_by: lesson.review_by, now: now() }).stale,
      };
    };
    // Like Experience::LessonReuse.work_order_refusal for GET /experience/lessons?for_work_order= (404 when unknown).
    const permittedFor = (key: string | null) => {
      if (key === null) return () => true;
      const requesting = workOrders.get(key);
      if (!requesting) return null;
      const order = ['internal', 'confidential', 'restricted'];
      return (lesson: LessonRecord) => !lesson.evidence_expired && order.indexOf(lesson.source_classification) <= order.indexOf(requesting.data_classification) &&
        order.indexOf(lesson.source_classification) >= 0;
    };
    if (pathname === '/api/v1/experience/lessons') {
      if (method === 'GET') {
        const permitted = permittedFor(searchParams.get('for_work_order'));
        if (!permitted) return problem(404, 'not-found');
        return json(200, { data: lessons.map(served).filter(permitted) });
      }
      // Mirrors Experience::LessonManager.create!: always a candidate at version 1, built only from recorded episodes.
      const allowed = ['company_key', 'source_episode_id', 'source_episode_ids', 'key', 'version', 'distillation_level', 'evidence_level', 'data_origin', 'title', 'mechanism', 'applicability', 'limitations', 'recommendation', 'evaluation_evidence'];
      const unknown = Object.keys(body).filter((k) => !allowed.includes(k));
      if (unknown.length > 0) return lessonError(`LessonCreateRequest has no ${unknown.join(', ')}`);
      if (body.evaluation_evidence !== undefined && body.evaluation_evidence !== null && Object.keys(body.evaluation_evidence).length > 0) {
        return lessonError('evaluation evidence is never submitted with a lesson');
      }
      if (body.version !== undefined && body.version !== 1) return lessonError('a new lesson starts at version 1');
      if (!['L0', 'L1'].includes(body.distillation_level)) return lessonError('new lessons start at L0 or L1');
      if (!['hypothesis', 'supported'].includes(body.evidence_level) || !body.title || !body.mechanism) return lessonError('evidence_level, title and mechanism are required');
      if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(String(body.key))) return lessonError('key format');
      if (body.company_key !== company.key) return lessonError('Unknown company_key');
      if (body.recommendation !== undefined && body.recommendation !== null) {
        const rec = body.recommendation as Record<string, unknown>;
        if (!['prefer', 'require', 'avoid', 'forbid'].includes(String(rec['action'])) || typeof rec['subject'] !== 'string' || rec['subject'].length === 0) {
          return lessonError('recommendation needs a known action and a subject');
        }
      }
      const sourceIds = [...new Set([...(Array.isArray(body.source_episode_ids) ? body.source_episode_ids : []), body.source_episode_id].filter((id): id is string => typeof id === 'string' && id.length > 0))];
      const sources = episodes.filter((e) => sourceIds.includes(e.id));
      const missing = sourceIds.filter((id) => !sources.some((e) => e.id === id));
      if (missing.length > 0) return lessonError(`source episode(s) ${missing.join(', ')} are not recorded episodes of this enterprise`);
      if (sources.some((e) => e.company_id !== company.id)) return lessonError("every source episode must belong to the lesson's company");
      const origins = [...new Set(sources.map((e) => e.data_origin))];
      if (origins.length > 1) return lessonError('source episodes mix production and research data');
      const dataOrigin = origins[0] ?? body.data_origin ?? 'production';
      if (body.data_origin !== undefined && body.data_origin !== dataOrigin) return lessonError(`data_origin must match the source episodes (${dataOrigin})`);
      if (!['production', 'research'].includes(dataOrigin)) return lessonError('data_origin must be production or research');
      if (lessons.some((l) => l.key === body.key && l.status !== 'retired')) return lessonError(`lesson ${body.key} already exists; new content is appended with revise`);
      // Like LessonManager.check_consequence_claim!: the claim names a chain of a source episode and never exceeds its weakest link.
      const claim = (body.applicability as Record<string, unknown> | undefined)?.['consequence_chain'] as ConsequenceClaim | undefined;
      if (claim) {
        const [recordId, chainId] = String(claim.chain_ref).split('#');
        const source = sources.find((e) => e.id === recordId);
        if (!source || !chainId) return lessonError('consequence claim does not name a chain of a source episode', ['chain.unknown_reference']);
        const claimProblems = checkConsequenceChains({
          chains: (source.payload.consequence_chains ?? []).filter((chain) => chain.id === chainId), evidence: source.payload.evidence, steps: source.payload.timeline,
          candidateLessons: [{ id: 'lesson', consequence_chain: { ...claim, chain_ref: chainId } }],
        });
        if (claimProblems.length > 0) return lessonError('consequence claim rejected', [...new Set(claimProblems.map((p) => p.code))]);
      }
      const content: Partial<LessonRecord> = {
        key: body.key, distillation_level: body.distillation_level, evidence_level: body.evidence_level, data_origin: dataOrigin, title: body.title,
        mechanism: body.mechanism, applicability: normalizedApplicability(body.applicability), limitations: Array.isArray(body.limitations) ? body.limitations : [],
        recommendation: body.recommendation ? { action: body.recommendation.action, subject: body.recommendation.subject } : null,
        author_principal_id: workerPrincipalId,
      };
      // Like LessonManager.build_document: the version document must satisfy experience-lesson-version.v1.
      const draft = { id: randomUUID(), company_id: company.id, version: 1, ...content } as LessonRecord;
      const contractErrors = validateSchema('experienceLessonVersion', lessonDocument(draft, sources.map((e) => e.id), { kind: 'created', supersedes_version: null, rolled_back_to_version: null }));
      if (contractErrors.length > 0) {
        problems.push(`lesson contract: ${contractErrors.join('; ')}`);
        return json(422, { type: 'urn:aeos:problem:contract-validation-failed', title: 'Payload failed contract validation', status: 422, detail: contractErrors.join('; ') });
      }
      const lesson = addLesson({ ...content, id: draft.id }, sources.map((e) => e.id));
      return json(201, { data: lesson });
    }
    const lessonMatch = pathname.match(/^\/api\/v1\/experience\/lessons\/([^/]+)(?:\/(outcomes))?$/);
    if (lessonMatch) {
      const lesson = lessons.find((l) => l.id === lessonMatch[1]);
      if (!lesson) return problem(404, 'not-found');
      const history = lessonHistory.get(lesson.id) as NonNullable<ReturnType<typeof lessonHistory.get>>;
      if (method === 'GET' && !lessonMatch[2]) return json(200, { data: { ...serializeLessonDetail(lesson), ...served(lesson) } });
      if (method === 'POST' && lessonMatch[2] === 'outcomes') {
        // Mirrors Aeos::LessonGates.check_outcome_observation over the stored run and episode.
        if (typeof body.agent_run_id !== 'string' || typeof body.episode_id !== 'string') return lessonError('agent_run_id and episode_id are required');
        const codes: string[] = [];
        if (!['verified', 'promoted', 'monitored', 'stale', 'deprecated'].includes(lesson.status)) codes.push('outcome.lesson_not_monitorable');
        if (history.outcomes.some((o) => o.agent_run_id === body.agent_run_id)) codes.push('outcome.duplicate');
        const run = runs.get(body.agent_run_id);
        if (!run) codes.push('outcome.run_not_found');
        else {
          if (run.status !== 'completed') codes.push('outcome.run_not_completed');
          const metadata = (run.completions.at(-1) as { execution_metadata?: ExecutionMetadata } | undefined)?.execution_metadata;
          const pins = (metadata?.harness.experience_refs ?? []).filter((ref) => ref.kind === 'lesson' && ref.id === lesson.id);
          if (pins.length === 0) codes.push('outcome.lesson_not_applied');
          else if (!pins.some((pin) => history.versions.some((v) => v.version === pin.version && v.digest === pin.digest))) codes.push('outcome.pin_mismatch');
        }
        const episode = episodes.find((e) => e.id === body.episode_id);
        if (!episode) codes.push('outcome.episode_not_found');
        else {
          if (run && !episode.payload.executions.some((e) => e.execution_id === run.id)) codes.push('outcome.episode_run_mismatch');
          else if (run && !codes.includes('outcome.pin_mismatch') && !codes.includes('outcome.lesson_not_applied')) {
            // The episode's applied_experience must record the pinned version for the run (ADR-0031).
            const metadata = (run.completions.at(-1) as { execution_metadata?: ExecutionMetadata } | undefined)?.execution_metadata;
            const pins = (metadata?.harness.experience_refs ?? []).filter((ref) => ref.kind === 'lesson' && ref.id === lesson.id);
            const applied = (episode.payload.applied_experience ?? []).filter((a) => a.execution_id === run.id).flatMap((a) => a.refs);
            if (!pins.some((pin) => applied.some((ref) => ref.id === pin.id && ref.version === pin.version && ref.digest === pin.digest))) codes.push('outcome.applied_experience_mismatch');
          }
          if (episode.data_origin !== lesson.data_origin) codes.push('outcome.data_origin_mixed');
        }
        if (codes.length > 0) return lessonError(`outcome rejected: ${codes.join(', ')}`, [...new Set(codes)]);
        const runRecord = run as StoredRun;
        const episodeRecord = episode as StoredEpisode;
        if (lesson.status === 'verified' || lesson.status === 'promoted') lesson.status = 'monitored';
        const pin = ((runRecord.completions.at(-1) as { execution_metadata: ExecutionMetadata }).execution_metadata.harness.experience_refs).find(
          (ref) => ref.id === lesson.id && history.versions.some((v) => v.version === ref.version && v.digest === ref.digest),
        );
        const regressionCount = episodeRecord.payload.regressions.length;
        const decision = monitorDecision([...history.outcomes.map((o) => o.regressed), regressionCount > 0]);
        const deprecate = decision.flagged && ['verified', 'promoted', 'monitored', 'stale'].includes(lesson.status);
        // Like LessonManager.outcome_attribution: from records only, never causal (ADR-0031).
        const pinnedVersion = history.versions.find((v) => v.version === pin?.version);
        const claimed = (pinnedVersion?.document['applicability'] as Record<string, unknown> | undefined)?.['consequence_chain'] as ConsequenceClaim | undefined;
        const applicability = evaluateConsequenceApplicability(claimed ?? null, episodeRecord.payload);
        const supply = (runRecord.completions.at(-1) as { execution_metadata: ExecutionMetadata }).execution_metadata.harness.context_supply;
        const outcome: LessonOutcomeRecord = {
          id: randomUUID(), pinned_version: pin?.version ?? lesson.version, pinned_digest: pin?.digest ?? null, agent_run_id: runRecord.id, episode_id: episodeRecord.id,
          regressed: regressionCount > 0, regression_count: regressionCount, action: deprecate ? 'deprecated' : 'none', recorded_by_principal_id: workerPrincipalId, observed_at: now(),
          attribution: {
            lesson_version: pinnedVersion?.version ?? lesson.version, lesson_digest: pinnedVersion?.digest ?? lesson.digest, disclosure_level: pin?.disclosure_level ?? null,
            context_packet: supply?.context_packet ?? null, supplied_digest: supply?.supplied_digest ?? null, episode_digest: episodeRecord.digest,
            outcome_status: episodeRecord.payload.outcome.status, consequence: applicability,
            ...outcomeAssociation({ regression_count: regressionCount, outcome_status: episodeRecord.payload.outcome.status, applicability }),
          },
        };
        history.outcomes.push(outcome);
        if (deprecate) lesson.status = 'deprecated';
        lesson.updated_at = now();
        return json(201, { data: { outcome, decision, lesson } });
      }
    }
    return problem(404, 'not-found');
  };

  return {
    fetchFn, runs, interactions, episodes, problems, transitions, workOrder, workOrders, addWorkOrder, lessons, lessonHistory, addLesson, fixtureVerifyLesson, fixtureReviseLesson,
    requests, enterpriseId, company, clarificationRows, currentClarifications, fixtureAnswerClarification,
  };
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
