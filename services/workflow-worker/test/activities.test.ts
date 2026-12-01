import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { createActivities } from '../src/activities.ts';
import { buildStartInput, splitCommand } from '../src/cli.ts';
import { DEFAULT_COMMAND_ISOLATION, type CommandIsolationConfig } from '../src/config.ts';
import { CoreApiClient } from '../src/coreApi.ts';
import { runBudgetsFromWorkOrder } from '../src/executionPolicy.ts';
import { reportSliceInteractions } from '../src/interactions.ts';
import { createRepo, fakeClaude, fakeCoreApi, HANDLES, startInput } from './helpers.ts';

/**
 * The fixture's verification commands invoke the host node binary (process.execPath),
 * so these tests run supervised with Docker made unavailable and the operator's host
 * opt-in set — exactly the path that is recorded as `isolation: host`.
 */
const SUPERVISED_HOST: CommandIsolationConfig = { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker', allowSupervisedHost: true };
const DOCKER_MISSING: CommandIsolationConfig = { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker' };

describe('workflow-worker activities', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  function setup(
    options: Parameters<typeof fakeCoreApi>[0] = {},
    mode: 'success' | 'crash' = 'success',
    isolation: CommandIsolationConfig = SUPERVISED_HOST,
  ) {
    const repo = createRepo();
    const claude = fakeClaude(mode);
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi(options);
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false, sandboxDenyReadPaths: ['/srv/aeos/services/workflow-worker/.env.local'] },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      isolation,
      spawnFn: claude.spawnFn,
    });
    return { repo, api, activities, claude, env: new MockActivityEnvironment() };
  }

  it('fails closed before any run or transition when commands cannot run in a container', async () => {
    // Unattended (backend available and permitted): never falls back to the host.
    const unattended = setup({ claudeAvailability: 'available', state: 'approved' }, 'success', SUPERVISED_HOST);
    await expect(
      unattended.env.run(unattended.activities.prepareSoftwareWorkOrder, startInput(unattended.repo.dir, { supervised: false })),
    ).rejects.toMatchObject({ type: 'CommandIsolationUnavailable', nonRetryable: true, message: expect.stringContaining('Unattended runs never fall back') });
    expect(unattended.api.runs.size).toBe(0);
    expect(unattended.api.transitions).toEqual([]);

    // Supervised without the operator's host opt-in: also refused.
    const supervised = setup({ state: 'approved' }, 'success', DOCKER_MISSING);
    await expect(supervised.env.run(supervised.activities.prepareSoftwareWorkOrder, startInput(supervised.repo.dir))).rejects.toMatchObject({
      type: 'CommandIsolationUnavailable',
      message: expect.stringContaining('AEOS_ALLOW_SUPERVISED_HOST_EXECUTION=1'),
    });
    expect(supervised.api.runs.size).toBe(0);
    expect(supervised.api.transitions).toEqual([]);
  });

  it('records supervised host execution honestly and passes the sandbox, the remaining workflow budget and limits to the engineer', async () => {
    const { repo, api, activities, claude, env } = setup({
      budget: { currency: 'USD', limit: '12.50', token_limit: null, max_retries: 2, max_rework_cycles: 3, max_delegation_depth: 3, max_wall_clock_minutes: 45 },
    });
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(prepared.commandIsolation).toMatchObject({ mode: 'host', image: null, network: 'host' });
    expect(prepared.commandIsolation?.reason).toContain('AEOS_ALLOW_SUPERVISED_HOST_EXECUTION=1');
    expect(prepared.budgets).toEqual({ currency: 'USD', cost_limit: '12.5', token_limit: null, max_wall_clock_minutes: 45, max_retries: 2 });

    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    if (outcome.kind !== 'completed') return;
    const enforcement = outcome.engineer.metadata.enforcement;
    expect(enforcement?.commands).toMatchObject({ isolation: 'host', image: null, resources: null });
    expect(enforcement?.agent_session).toMatchObject({ shell: 'sandboxed', network_egress: 'denied', network_enforced: true });
    // ADR-0030: the session is capped at what the BA, architect and prediction calls left (0.001 USD each in the fake CLI).
    expect(enforcement?.limits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'cost_limit', value: '12.497', enforcement: 'runtime' }),
        expect.objectContaining({ name: 'max_wall_clock_minutes', enforcement: 'runtime' }),
        expect.objectContaining({ name: 'max_retries', value: '2', enforcement: 'runtime' }),
      ]),
    );
    const wallClock = Number(enforcement?.limits.find((l) => l.name === 'max_wall_clock_minutes')?.value);
    expect(wallClock).toBeGreaterThan(44);
    expect(wallClock).toBeLessThanOrEqual(45);
    expect(enforcement?.workflow_budget).toMatchObject({
      limits: { token_limit: null, cost_limit: '12.5', currency: 'USD' },
      state: 'open',
      totals: { charged_cost: '0.005', cost_by_measurement: { estimated: '0.005', unknown: '0' }, unknown_cost_calls: 0 },
    });
    expect(enforcement?.workflow_budget?.entries.map((e) => [e.stage, e.status, e.cost_cap])).toEqual([
      ['business_analyst', 'reconciled', '12.5'],
      ['solution_architect', 'reconciled', '12.499'],
      ['impact_prediction', 'reconciled', '12.498'],
      ['engineer_session', 'reconciled', '12.497'],
    ]);
    expect(outcome.qaMetadata.enforcement?.commands).toMatchObject({ isolation: 'host', workspace_mount: 'read_write' });

    const invocations = claude.takeInvocations();
    const planning = invocations.filter((i) => i.kind === 'business_analyst' || i.kind === 'solution_architect');
    expect(planning).toHaveLength(2);
    for (const call of planning) {
      expect(call.cwd).toBe(planning[0]?.cwd);
      expect(call.cwd).not.toBe(repo.dir);
      expect(call.argv).toContain('--restricted');
      expect(existsSync(call.cwd)).toBe(false);
    }
    // GAP E6 (ADR-0038): the prediction reads only the engineer's worktree, with the session's sandbox
    // settings (egress denied, worktree write-denied, worker secrets unreadable), Read deny rules and its ledger cap.
    const session = invocations.find((i) => i.kind === 'engineer_session');
    const prediction = invocations.find((i) => i.kind === 'impact_prediction');
    expect(prediction?.cwd).toBe(session?.cwd);
    expect(prediction?.cwd).not.toBe(repo.dir);
    const predictionArgv = prediction?.argv ?? [];
    expect(predictionArgv).toContain('--restricted');
    expect(predictionArgv[predictionArgv.indexOf('--tools') + 1]).toBe('Read,Glob,Grep');
    expect(predictionArgv[predictionArgv.indexOf('--max-budget-usd') + 1]).toBe('12.498');
    expect((predictionArgv[predictionArgv.indexOf('--disallowedTools') + 1] ?? '').split(',')).toEqual(expect.arrayContaining([
      'Bash', 'Edit', 'Write', 'Read(~/.ssh/**)', 'Read(//srv/aeos/services/workflow-worker/.env.local)', 'Read(//srv/aeos/services/workflow-worker/.env.local/**)',
    ]));
    const predictionSettings = JSON.parse(predictionArgv[predictionArgv.indexOf('--settings') + 1] as string) as {
      sandbox: { failIfUnavailable: boolean; network: { allowedDomains: string[] }; filesystem: { denyWrite: string[] }; credentials: { files: Array<{ path: string }> } };
    };
    expect(predictionSettings.sandbox).toMatchObject({ failIfUnavailable: true, network: { allowedDomains: [] }, filesystem: { denyWrite: [prediction?.cwd] } });
    expect(predictionSettings.sandbox.credentials.files.map((f) => f.path)).toContain('/srv/aeos/services/workflow-worker/.env.local');
    // Planning calls (scratch directory, no repository) are unchanged.
    for (const call of planning) expect(call.argv).not.toContain('--settings');

    const argv = session?.argv ?? [];
    expect(argv).toContain('--restricted');
    expect(argv[argv.indexOf('--max-budget-usd') + 1]).toBe('12.497');
    expect(planning.map((call) => call.argv[call.argv.indexOf('--max-budget-usd') + 1])).toEqual(['12.5', '12.499']);
    const settings = JSON.parse(argv[argv.indexOf('--settings') + 1] as string) as { sandbox: { failIfUnavailable: boolean; credentials: { files: Array<{ path: string }> } } };
    expect(settings.sandbox.failIfUnavailable).toBe(true);
    expect(settings.sandbox.credentials.files.map((f) => f.path)).toContain('/srv/aeos/services/workflow-worker/.env.local');

    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
    // Real handoffs and the QA review, each bound to the source run's recorded metadata digest.
    const edges = api.interactions.map((i) => [i.kind, i.source_agent_run_id, i.target_agent_run_id]);
    expect(edges).toEqual([
      ['handoff', prepared.businessAnalystRunId, prepared.architectRunId],
      ['handoff', prepared.businessAnalystRunId, prepared.engineerRunId],
      ['handoff', prepared.architectRunId, prepared.engineerRunId],
      ['review', prepared.engineerRunId, prepared.qaRunId],
    ]);
    for (const interaction of api.interactions) {
      expect(interaction.artifact_digests).toEqual([api.runs.get(interaction.source_agent_run_id)?.execution_metadata_digest]);
    }
    // A retried activity replays the same reports without new records.
    await expect(reportSliceInteractions(new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }), prepared))
      .resolves.toSatisfy((reports: Array<{ status: string }>) => reports.every((r) => r.status === 'recorded'));
    expect(api.interactions).toHaveLength(4);
  });

  it('maps Work Order budgets to run budgets and ignores invalid fields', () => {
    expect(runBudgetsFromWorkOrder({ currency: 'USD', limit: '050.2500', token_limit: 1000, max_wall_clock_minutes: 5000, max_retries: 3 })).toEqual({
      currency: 'USD', cost_limit: '50.25', token_limit: 1000, max_wall_clock_minutes: 1440, max_retries: 3,
    });
    expect(runBudgetsFromWorkOrder({ currency: 'usd', limit: '1e9', max_wall_clock_minutes: 0, max_retries: 99 })).toEqual({});
    expect(runBudgetsFromWorkOrder(undefined)).toEqual({});
  });

  it('blocks unattended dispatch to an unverified backend', async () => {
    const { repo, api, activities, env } = setup();
    await expect(env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir, { supervised: false }))).rejects.toMatchObject({
      type: 'UnattendedDispatchBlocked',
      nonRetryable: true,
    });
    expect(api.runs.size).toBe(0);
  });

  it('binds direct practice workflow starts to the recorded active Academy learner', async () => {
    const { repo, api, activities, env } = setup();
    const coreApi = new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn });
    const learner = await coreApi.getAgent(HANDLES.engineer);
    const assignment = { assignment_id: 'test-assignment', learner, learner_eligible: true };
    api.workOrder.academy_practice = assignment;
    const wrongEngineer = startInput(repo.dir, { engineerHandle: HANDLES.ba, businessAnalystHandle: HANDLES.engineer });

    await expect(env.run(activities.prepareSoftwareWorkOrder, wrongEngineer))
      .rejects.toMatchObject({ type: 'AcademyLearnerMismatch', nonRetryable: true });
    api.workOrder.academy_practice = { ...assignment, learner_eligible: false };
    const eligibleInput = startInput(repo.dir);
    await expect(env.run(activities.prepareSoftwareWorkOrder, eligibleInput))
      .rejects.toMatchObject({ type: 'AcademyLearnerMismatch', nonRetryable: true });
    expect(api.runs.size).toBe(0);
    expect(api.transitions).toEqual([]);

    api.workOrder.academy_practice = assignment;
    await expect(env.run(activities.prepareSoftwareWorkOrder, eligibleInput)).resolves.toMatchObject({
      agents: { engineer: { agentId: learner.id } },
    });
  });

  it('refuses critical-risk work orders', async () => {
    const { repo, api, activities, env } = setup({ risk: 'critical' });
    await expect(env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir))).rejects.toMatchObject({ type: 'RiskNotSupported' });
    expect(api.runs.size).toBe(0);
  });

  it('runs a high-risk work order only after core-api receipts the sealed impact prediction', async () => {
    const { repo, api, activities, env } = setup({ risk: 'high' });
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    const engineerRun = api.runs.get(input.engineerRunId);
    expect(engineerRun?.impact_predictions).toHaveLength(1);
    expect(engineerRun?.impact_predictions[0]).toMatchObject({ risk_level: 'high' });
    expect((engineerRun?.impact_predictions[0]?.payload as { depth: string }).depth).toBe('deep');
    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
    expect(api.workOrder.state).toBe('review');
  });

  it('requires an independent QA agent', async () => {
    const { repo, activities, env } = setup();
    await expect(env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir, { qaHandle: HANDLES.engineer }))).rejects.toMatchObject({
      type: 'InvalidInput',
    });
  });

  it('runs the vertical slice end to end and reports runs and the episode to core-api', async () => {
    const { repo, api, activities, env } = setup();
    const input = startInput(repo.dir);

    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const again = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(again.contextPacketRef).toEqual(prepared.contextPacketRef);
    expect([...api.runs.values()].map((r) => [r.id, r.backend_key, r.agent_handle])).toEqual([
      [input.engineerRunId, 'claude-code-cli', HANDLES.engineer],
      [input.businessAnalystRunId, 'claude-code-cli', HANDLES.ba],
      [input.architectRunId, 'claude-code-cli', HANDLES.architect],
      [input.qaRunId, 'deterministic-local-runner', HANDLES.qa],
    ]);

    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    if (outcome.kind !== 'completed') return;
    expect(outcome.verdict).toBe('accepted');
    expect(outcome.engineer.result.workspace_outcome?.changed_files).toEqual(['src/math.mjs']);
    expect(outcome.planningCalls.map((c) => c.stage)).toEqual(['business_analyst', 'solution_architect']);

    const result = await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
    expect(result).toMatchObject({ engineerStatus: 'completed', qaStatus: 'completed', verdict: 'accepted', regressionsDetected: 0 });
    expect(result.episode?.episodeId).toBe(outcome.episode.id);
    expect(api.runs.get(input.engineerRunId)?.status).toBe('completed');
    expect(api.runs.get(input.qaRunId)?.status).toBe('completed');
    for (const id of [input.businessAnalystRunId, input.architectRunId]) {
      const run = api.runs.get(id);
      expect(run?.status).toBe('completed');
      const metadata = (run?.completions[0] as { execution_metadata: { usage: Array<{ kind: string; amount: string | null }> } }).execution_metadata;
      expect(metadata.usage).toEqual(expect.arrayContaining([{ kind: 'input_tokens', amount: '110', unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' }]));
    }
    expect(api.episodes).toHaveLength(1);
    expect(api.transitions.map((t) => [t.event, t.to])).toEqual([['start', 'running'], ['submit_for_review', 'review']]);
    expect(api.workOrder.state).toBe('review');

    // Recording again is a no-op: completed runs and the existing episode are left alone.
    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.episodes).toHaveLength(1);
  });

  it('records a crashed engineer session as failed, cancels QA and learns from it through an abandoned episode', async () => {
    const { repo, api, activities, env } = setup({}, 'crash');
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('engineer_unsuccessful');
    if (outcome.kind !== 'engineer_unsuccessful') return;
    expect(outcome.episodeProblems).toEqual([]);

    const result = await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
    expect(result).toMatchObject({ engineerStatus: 'failed', qaStatus: 'cancelled', verdict: null, episodeNotRecordedReason: null, lessonOutcomes: [] });
    expect(result.failure?.code).toBe('backend.process_failed');
    expect(api.runs.get(input.qaRunId)?.cancel_reason).toMatch(/not executed/);
    expect(api.workOrder.state).toBe('failed');
    // The failed engineer still consumed the planning handoffs; no review is claimed for the cancelled QA run.
    expect(api.interactions.map((i) => i.kind)).toEqual(['handoff', 'handoff', 'handoff']);
    expect(api.interactions.some((i) => i.target_agent_run_id === input.qaRunId)).toBe(false);

    // The episode records only what exists: the failed engineer execution and the runner's result; no QA, no verifier.
    expect(api.episodes).toHaveLength(1);
    const episode = api.episodes[0]?.payload;
    expect(result.episode?.episodeId).toBe(episode?.id);
    expect(episode?.outcome).toMatchObject({ status: 'abandoned', verified_by: null, verification: [{ criterion_ref: 'AC-1', result: 'not_verified', evidence_refs: [] }] });
    expect(episode?.executions.map((e) => e.execution_id)).toEqual([input.engineerRunId]);
    expect(api.transitions.at(-1)?.reason).toContain(`experience episode ${episode?.id}`);

    // One candidate distilled from the failure, created through the real LessonCreateRequest shape.
    expect(result.candidateLessons).toHaveLength(1);
    const lesson = api.lessons[0];
    expect(lesson).toMatchObject({ status: 'candidate', distillation_level: 'L1', data_origin: 'production', recommendation: null, source_episode_id: api.episodes[0]?.id });
    expect(lesson?.title).toContain('ended failed (backend.process_failed)');
    expect(lesson?.applicability).toMatchObject({ source: { outcome: 'abandoned', execution_id: input.engineerRunId } });

    // Recording again (activity retry) reuses the episode and the lesson.
    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.episodes).toHaveLength(1);
    expect(api.lessons).toHaveLength(1);
  });

  // ADR-0031: the recheck runs before every model call that discloses the context, not only at slice start.
  it.each([
    { after: 'business_analyst', change: 'retired', reached: ['business_analyst'], next: 'solution architect' },
    { after: 'solution_architect', change: 'expired', reached: ['business_analyst', 'solution_architect'], next: 'impact prediction' },
    { after: 'impact_prediction', change: 'contradicted', reached: ['business_analyst', 'solution_architect', 'impact_prediction'], next: 'engineer session' },
  ] as const)('stops before the $next call when the pinned lesson is $change during the $after call', async ({ after, change, reached, next }) => {
    const repo = createRepo();
    const claude = fakeClaude();
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi({ risk: 'medium' });
    const lesson = api.addLesson({
      key: 'math-add-lesson', title: 'add() in the math module must sum its arguments',
      applicability: { technologies: [], conditions: [], not_applicable_when: [], repository_refs: ['github.com/aeos-test/math'], tags: ['add', 'math', 'sum'] },
    });
    api.fixtureVerifyLesson(lesson.id);
    const stageOf = (args: ReadonlyArray<string>) => {
      const prompt = args[args.indexOf('-p') + 1] ?? '';
      if (!args.includes('--json-schema')) return 'engineer_session';
      return prompt.includes('predict the impact') ? 'impact_prediction' : prompt.includes('Business Analyst') ? 'business_analyst' : 'solution_architect';
    };
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      isolation: SUPERVISED_HOST,
      // A person changes the lesson while the `after` call is running.
      spawnFn: (command, args, options) => {
        if (stageOf(args) === after) {
          const stored = api.lessons.find((record) => record.id === lesson.id);
          if (stored && change === 'retired') stored.status = 'retired';
          if (stored && change === 'expired') stored.review_by = '2026-01-01T00:00:00Z';
          if (stored && change === 'contradicted') stored.open_contradiction_count = 1;
        }
        return claude.spawnFn(command, args, options);
      },
    });
    const env = new MockActivityEnvironment();
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    await expect(env.run(activities.executeVerticalSlice, input, prepared)).rejects.toMatchObject({
      type: 'LessonPinUnavailable', nonRetryable: true, message: expect.stringContaining(`before the ${next} call`),
    });
    // Every call before the change received the lesson; no call after it did.
    expect(claude.takeInvocations().map((invocation) => invocation.kind)).toEqual(reached);
  });

  it.each(['retired', 'revised', 'contradicted', 'hidden'] as const)('refuses a prepared lesson made %s before any model receives it', async (change) => {
    const { repo, api, activities, claude, env } = setup({ risk: 'medium' });
    const lesson = api.addLesson({
      key: 'math-add-lesson', title: 'add() in the math module must sum its arguments',
      applicability: { technologies: [], conditions: [], not_applicable_when: [], repository_refs: ['github.com/aeos-test/math'], tags: ['add', 'math', 'sum'] },
    });
    api.fixtureVerifyLesson(lesson.id);
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(prepared.contextSupply.packet.experience_decision.selected_refs).toEqual([
      expect.objectContaining({ id: lesson.id, version: lesson.version, digest: lesson.digest }),
    ]);

    const stored = api.lessons.find((record) => record.id === lesson.id);
    if (!stored) throw new Error(`Missing lesson ${lesson.id}`);
    if (change === 'retired') stored.status = 'retired';
    if (change === 'revised') stored.version += 1;
    if (change === 'contradicted') stored.open_contradiction_count = 1;
    if (change === 'hidden') api.lessons.splice(api.lessons.indexOf(stored), 1);

    await expect(env.run(activities.executeVerticalSlice, input, prepared)).rejects.toMatchObject({
      type: 'LessonPinUnavailable', nonRetryable: true,
    });
    expect(claude.takeInvocations()).toEqual([]);
  });

  it('reports a refused lesson outcome as evidence and never fails the workflow', async () => {
    const { repo, api, activities, env } = setup({ risk: 'medium' }, 'crash');
    // A verified lesson the engineer run will pin (as a person would have verified it).
    const seeded = api.addLesson({
      key: 'math-add-lesson', title: 'add() in the math module must sum its arguments', mechanism: 'The add export subtracted instead of adding.',
      applicability: { technologies: [], conditions: [], not_applicable_when: [], repository_refs: ['github.com/aeos-test/math'], tags: ['add', 'math', 'sum'] },
      recommendation: { action: 'prefer', subject: 'unit tests for add() in the math module' },
    });
    api.fixtureVerifyLesson(seeded.id);
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(prepared.memory.mode).toBe('consequence_aware');
    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('engineer_unsuccessful');
    if (outcome.kind !== 'engineer_unsuccessful') return;
    expect(outcome.engineer.metadata.harness.experience_refs).toEqual([
      { kind: 'lesson', id: seeded.id, version: 1, digest: seeded.digest, disclosure_level: 'insight' },
    ]);

    const result = await env.run(activities.recordSliceOutcome, prepared, outcome);
    // core-api decides: a failed run is not a monitoring observation. The refusal is kept with its problem code.
    expect(result.lessonOutcomes).toEqual([
      expect.objectContaining({ lessonId: seeded.id, pinnedVersion: 1, pinnedDigest: seeded.digest, status: 'refused', problems: ['outcome.run_not_completed'] }),
    ]);
    expect(result.episode).not.toBeNull();
    expect(api.workOrder.state).toBe('failed');
    expect(api.lessons.find((l) => l.id === seeded.id)?.status).toBe('verified');
    expect(api.lessonHistory.get(seeded.id)?.outcomes).toEqual([]);
    // The abandoned episode says which lesson the failed run had received.
    expect(api.episodes[0]?.payload.applied_experience?.[0]?.refs.map((r) => r.id)).toEqual([seeded.id]);
  });

  it('refuses work orders a person has not approved', async () => {
    for (const state of ['draft', 'ready']) {
      const { repo, api, activities, env } = setup({ state });
      await expect(env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir))).rejects.toMatchObject({ type: 'WorkOrderNotApproved' });
      expect(api.runs.size).toBe(0);
    }
  });

  it('enqueues and starts an approved work order', async () => {
    const { repo, api, activities, env } = setup({ state: 'approved' });
    await env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir));
    expect(api.transitions.map((t) => t.event)).toEqual(['enqueue', 'start']);
    expect(api.workOrder.state).toBe('running');
  });

  it('abandons active runs without deleting them', async () => {
    const { repo, api, activities, env } = setup();
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    await env.run(activities.abandonRuns, prepared, 'Workflow cancelled by an operator.');
    expect([...api.runs.values()].map((r) => r.status)).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled']);
    expect(api.workOrder.state).toBe('failed');
  });
});

describe('start-run CLI input', () => {
  it('splits verification commands without a shell and allocates run ids', () => {
    expect(splitCommand('  bin/rails   test test/models ')).toEqual(['bin/rails', 'test', 'test/models']);
    const input = buildStartInput(
      {
        'work-order': 'WO-1', repo: '/tmp/repo', 'repository-ref': 'github.com/a/b',
        'business-analyst': 'a', architect: 'b', engineer: 'c', qa: 'd', verify: ['node --test'], supervised: true,
      },
      { engineerRunId: 'e', qaRunId: 'q', businessAnalystRunId: 'b', architectRunId: 'a' },
    );
    expect(input).toMatchObject({ verificationCommands: [['node', '--test']], supervised: true, dataOrigin: 'production', engineerRunId: 'e' });
    expect(() => buildStartInput({ 'work-order': 'WO-1' })).toThrow(/--verify|--repo/);
  });
});
