import { afterEach, describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import type { ContextPacket } from '@aeos/context-intelligence';
import { probeCliBackends, type ConnectionRecord, type ExecutionBackend } from '@aeos/execution';
import { createActivities } from '../src/activities.ts';
import { CoreApiClient, type LessonRecord } from '../src/coreApi.ts';
import { createLessonDisclosureCheck } from '../src/lessonDisclosure.ts';
import { createRepo, fakeClaude, fakeCoreApi, startInput, SUPERVISED_HOST_ISOLATION } from './helpers.ts';

/**
 * ADR-0040: a Work Order's data classification drives every routing decision of its run,
 * its episodes take it, and lesson retrieval never serves a lesson whose source evidence is
 * classified above it or has passed its retention date. Fake core-api and fake CLIs only.
 */

const REPOSITORY_REF = 'github.com/aeos-test/math';

function geminiDescriptor(): ExecutionBackend {
  const probe = probeCliBackends({ probeFn: () => ({ status: 0, stdout: '0.46.0\n', stderr: '' }), verifiedAt: '2026-11-29' }).find((p) => p.descriptor.key === 'gemini-cli');
  if (!probe) throw new Error('no gemini descriptor');
  return probe.descriptor;
}

function connection(overrides: Partial<ConnectionRecord>): ConnectionRecord {
  return {
    key: 'claude-login', provider: 'anthropic', status: 'active', auth_method: 'official_cli_login', execution_backend_key: 'claude-code-cli',
    capabilities: ['coding_agent_session', 'structured_text'], health_status: 'healthy', quota_status: 'available', max_data_classification: 'internal',
    data_residency: 'us', max_risk: 'high', billing_mode: 'subscription', pricing: null, model_defaults: {}, backend_performance: null, ...overrides,
  };
}

describe('data classification in routing, episodes and lesson retrieval (ADR-0040)', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  function setup(options: Parameters<typeof fakeCoreApi>[0]) {
    const repo = createRepo();
    const claude = fakeClaude('success');
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi(options);
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      isolation: SUPERVISED_HOST_ISOLATION,
      spawnFn: claude.spawnFn,
    });
    const input = startInput(repo.dir, { repositoryRef: REPOSITORY_REF });
    return { repo, api, claude, activities, input, env: new MockActivityEnvironment() };
  }

  it('refuses a Work Order whose classification exceeds the only connection, before any run or model call', async () => {
    // The only connection may receive internal data; the Work Order is confidential.
    const onlyInternal = setup({
      claudeAvailability: 'unregistered', extraBackends: [geminiDescriptor()], dataClassification: 'confidential',
      connections: [connection({ key: 'gemini-login', provider: 'google', execution_backend_key: 'gemini-cli', max_data_classification: 'internal' })],
    });
    await expect(onlyInternal.env.run(onlyInternal.activities.prepareSoftwareWorkOrder, onlyInternal.input)).rejects.toMatchObject({
      type: 'DataClassificationNotPermitted',
      nonRetryable: true,
      message: expect.stringContaining('"confidential" data exceeds the connection\'s maximum "internal"'),
    });
    expect(onlyInternal.api.runs.size).toBe(0);
    expect(onlyInternal.api.transitions).toEqual([]);
    expect(onlyInternal.claude.takeInvocations()).toEqual([]);

    // A backend without a connection record was never classified: internal data only.
    const descriptorOnly = setup({ dataClassification: 'confidential' });
    await expect(descriptorOnly.env.run(descriptorOnly.activities.prepareSoftwareWorkOrder, descriptorOnly.input)).rejects.toMatchObject({
      type: 'DataClassificationNotPermitted',
    });
    expect(descriptorOnly.api.runs.size).toBe(0);

    // Restricted data never leaves for a CLI backend, whatever its connection says.
    const restricted = setup({ dataClassification: 'restricted', connections: [connection({ max_data_classification: 'restricted' })] });
    await expect(restricted.env.run(restricted.activities.prepareSoftwareWorkOrder, restricted.input)).rejects.toMatchObject({
      type: 'DataClassificationNotPermitted',
      message: expect.stringContaining('restricted data requires internal_runtime or local_model'),
    });
  });

  it('refuses a Work Order without a valid classification instead of routing it as internal', async () => {
    const { api, activities, input, env } = setup({ dataClassification: 'public' });
    await expect(env.run(activities.prepareSoftwareWorkOrder, input)).rejects.toMatchObject({ type: 'DataClassificationInvalid', nonRetryable: true });
    expect(api.runs.size).toBe(0);
  });

  it('routes a confidential Work Order to a connection that may receive it and records the classification on its episode', async () => {
    const { api, activities, input, env } = setup({ dataClassification: 'confidential', connections: [connection({ max_data_classification: 'confidential' })] });
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(prepared.dataClassification).toBe('confidential');
    expect(prepared.engineerBackend).toMatchObject({ key: 'claude-code-cli', connectionKey: 'claude-login' });
    expect(prepared.planningBackend).toMatchObject({ key: 'claude-code-cli', connectionKey: 'claude-login' });

    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
    expect(api.episodes).toHaveLength(1);
    expect(api.episodes[0]?.payload.access).toEqual({ classification: 'confidential', visibility: 'company', shareable_across_companies: false });
  });

  it('retrieves only lessons whose source evidence the Work Order may receive', async () => {
    const lessons = (api: ReturnType<typeof fakeCoreApi>) => {
      const applicable = { repository_refs: [REPOSITORY_REF], tags: ['add', 'subtracts', 'adding'] };
      const make = (key: string, facts: Partial<LessonRecord>) => {
        const lesson = api.addLesson({ key, title: `${key}: add() subtracts instead of adding`, mechanism: 'The operator was inverted.', applicability: applicable, ...facts });
        api.fixtureVerifyLesson(lesson.id);
        return lesson;
      };
      return {
        internal: make('internal-lesson', {}),
        confidential: make('confidential-lesson', { source_classification: 'confidential' }),
        expired: make('expired-lesson', { evidence_retain_until: '2026-01-01', evidence_expired: true }),
      };
    };

    const internalRun = setup({});
    const internal = lessons(internalRun.api);
    const prepared = await internalRun.env.run(internalRun.activities.prepareSoftwareWorkOrder, internalRun.input);
    expect(internalRun.api.requests.filter((r) => r.path === '/api/v1/experience/lessons' && r.method === 'GET').map((r) => r.query)).toEqual(['?for_work_order=WO-1']);
    const packet = internalRun.api.runs.get(internalRun.input.engineerRunId)?.context_packet as ContextPacket;
    expect(prepared.memory.mode).toBe('consequence_aware');
    expect(packet.experience_decision.selected_refs.map((ref) => ref.id)).toEqual([internal.internal.id]);

    const confidentialRun = setup({ dataClassification: 'confidential', connections: [connection({ max_data_classification: 'confidential' })] });
    const confidential = lessons(confidentialRun.api);
    await confidentialRun.env.run(confidentialRun.activities.prepareSoftwareWorkOrder, confidentialRun.input);
    const confidentialPacket = confidentialRun.api.runs.get(confidentialRun.input.engineerRunId)?.context_packet as ContextPacket;
    expect(confidentialPacket.experience_decision.selected_refs.map((ref) => ref.id).sort()).toEqual([confidential.internal.id, confidential.confidential.id].sort());
  });

  it('stops before a model call once a pinned lesson relies only on expired evidence', async () => {
    const lesson = { id: 'l1', version: 1, digest: `sha256:${'a'.repeat(64)}`, status: 'verified', stale: false, review_by: '2099-01-01T00:00:00Z', registry_ref: null,
      distillation_level: 'L1', company_id: 'c1', data_origin: 'production', open_contradiction_count: 0, applicability: {}, evaluation_evidence: {},
      source_classification: 'internal', evidence_retain_until: '2027-01-01', evidence_expired: false } as unknown as LessonRecord;
    const queries: Array<string | undefined> = [];
    const check = createLessonDisclosureCheck({
      coreApi: { listLessons: async (key?: string) => { queries.push(key); return [lesson]; } },
      pins: [{ kind: 'lesson', id: 'l1', version: 1, digest: lesson.digest, disclosure_level: 'insight' }],
      scope: { companyId: 'c1', dataOrigin: 'production', workOrderKey: 'WO-7', dataClassification: 'internal' },
      now: () => new Date('2026-12-01T10:00:00Z'),
    });
    await expect(check('slice_start')).resolves.toBeUndefined();
    expect(queries).toEqual(['WO-7']);
    lesson.evidence_expired = true;
    await expect(check('engineer_session')).rejects.toMatchObject({ type: 'LessonPinUnavailable', message: expect.stringContaining('retention date') });
  });
});
