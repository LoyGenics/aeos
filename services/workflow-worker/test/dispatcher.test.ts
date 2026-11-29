import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CoreApiClient, type ExecutionRequestRecord } from '../src/coreApi.ts';
import { createDispatcher, derivedUuid, inputForRequest, loadRepositoryRegistry, type RepositoryRegistry } from '../src/dispatcher.ts';
import type { SoftwareWorkOrderInput } from '../src/types.ts';
import { HANDLES } from './helpers.ts';

/** Minimal core-api stand-in for the execution request endpoints. */
function fakeRequests(initial: ExecutionRequestRecord[]) {
  const requests = new Map(initial.map((r) => [r.id, { ...r }]));
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const coreApi = new CoreApiClient({
    baseUrl: 'http://core-api.test',
    token: 'aeos_test',
    fetchFn: async (url, init) => {
      const { pathname, searchParams } = new URL(url);
      if (init.method === 'GET' && pathname === '/api/v1/execution_requests') {
        return json(200, { data: [...requests.values()].filter((r) => r.status === searchParams.get('status')) });
      }
      const match = pathname.match(/^\/api\/v1\/execution_requests\/([^/]+)\/(claim|start|reject)$/);
      const request = match ? requests.get(match[1] as string) : undefined;
      if (!match || !request) return json(404, { title: 'not found' });
      const allowed = { claim: ['queued'], start: ['claimed'], reject: ['queued', 'claimed'] }[match[2] as 'claim' | 'start' | 'reject'];
      if (!allowed.includes(request.status)) return json(422, { title: 'Execution request rejected' });
      if (match[2] === 'claim') Object.assign(request, { status: 'claimed', claimed_by_principal_id: 'worker', workflow_id: `execution-request-${request.id}` });
      if (match[2] === 'start') request.status = 'started';
      if (match[2] === 'reject') Object.assign(request, { status: 'rejected' });
      return json(200, { data: request });
    },
  });
  return { coreApi, requests };
}

function request(id: string, repositoryKey: string, status: ExecutionRequestRecord['status'] = 'queued'): ExecutionRequestRecord {
  return {
    id,
    work_order_key: 'WO-0002',
    status,
    repository_key: repositoryKey,
    agents: { business_analyst: HANDLES.ba, architect: HANDLES.architect, engineer: HANDLES.engineer, qa: HANDLES.qa },
    model: 'sonnet',
    skip_experience: false,
    claimed_by_principal_id: status === 'queued' ? null : 'worker',
    workflow_id: status === 'queued' ? null : `execution-request-${id}`,
  };
}

const registry: RepositoryRegistry = {
  'invoice-utils': { path: '/repos/invoice-utils', repositoryRef: 'localhost/sandbox/invoice-utils', verificationCommands: [['node', '--test', 'test/']] },
};

describe('execution request dispatcher', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
  });

  it('derives stable, distinct run ids from the request id', () => {
    const input = inputForRequest(request('r1', 'invoice-utils'), registry['invoice-utils'] as RepositoryRegistry[string]);
    expect(inputForRequest(request('r1', 'invoice-utils'), registry['invoice-utils'] as RepositoryRegistry[string])).toEqual(input);
    const ids = [input.businessAnalystRunId, input.architectRunId, input.engineerRunId, input.qaRunId];
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(derivedUuid('r1:engineer')).toBe(input.engineerRunId);
    expect(input).toMatchObject({ supervised: true, repoDir: '/repos/invoice-utils', verificationCommands: [['node', '--test', 'test/']] });
    expect(input.skipExperience).toBeUndefined();
  });

  it('passes the requester\'s skip_experience choice to the workflow input (memory "none")', () => {
    const repo = registry['invoice-utils'] as RepositoryRegistry[string];
    const skipped = inputForRequest({ ...request('r7', 'invoice-utils'), skip_experience: true }, repo);
    expect(skipped.skipExperience).toBe(true);
    expect(skipped.experienceArm).toBeUndefined(); // experiment arms stay a research-lab (CLI) decision
    expect(inputForRequest(request('r7', 'invoice-utils'), repo).skipExperience).toBeUndefined();
  });

  it('starts registered repositories, rejects unknown ones and never takes paths or commands from the request', async () => {
    const { coreApi, requests } = fakeRequests([request('r1', 'invoice-utils'), request('r2', 'not-registered')]);
    const started: Array<[string, SoftwareWorkOrderInput]> = [];
    const dispatcher = createDispatcher({ coreApi, repositories: () => registry, startWorkflow: async (id, input) => void started.push([id, input]) });

    const result = await dispatcher.tick();
    expect(result).toEqual({ started: ['r1'], rejected: ['r2'], errors: [] });
    expect(started.map(([id]) => id)).toEqual(['execution-request-r1']);
    expect(started[0]?.[1].repoDir).toBe('/repos/invoice-utils');
    expect(requests.get('r1')?.status).toBe('started');
    expect(requests.get('r2')?.status).toBe('rejected');

    expect(await dispatcher.tick()).toEqual({ started: [], rejected: [], errors: [] });
  });

  it('recovers a claimed request whose workflow start was not confirmed', async () => {
    const { coreApi, requests } = fakeRequests([request('r3', 'invoice-utils')]);
    let fail = true;
    const started: string[] = [];
    const dispatcher = createDispatcher({
      coreApi,
      repositories: () => registry,
      startWorkflow: async (id) => {
        if (fail) throw new Error('temporal unavailable');
        started.push(id);
      },
    });
    const first = await dispatcher.tick();
    expect(first.errors[0]).toMatch(/temporal unavailable/);
    expect(requests.get('r3')?.status).toBe('claimed');

    fail = false;
    expect((await dispatcher.tick()).started).toEqual(['r3']);
    expect(started).toEqual(['execution-request-r3']);
    expect(requests.get('r3')?.status).toBe('started');
  });

  it('validates the operator registry file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aeos-registry-'));
    dirs.push(dir);
    const file = join(dir, 'repositories.local.json');
    expect(loadRepositoryRegistry(file)).toEqual({});
    writeFileSync(file, JSON.stringify(registry));
    expect(loadRepositoryRegistry(file)).toEqual(registry);
    writeFileSync(file, JSON.stringify({ 'Bad Key': registry['invoice-utils'] }));
    expect(() => loadRepositoryRegistry(file)).toThrow(/Invalid repository registry entry/);
    writeFileSync(file, JSON.stringify({ relative: { ...registry['invoice-utils'], path: 'repos/x' } }));
    expect(() => loadRepositoryRegistry(file)).toThrow(/Invalid repository registry entry/);
  });

  it('takes the container policy only from the operator registry, validated (ADR-0021)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aeos-registry-'));
    dirs.push(dir);
    const file = join(dir, 'repositories.local.json');
    const sandbox = { image: 'node:22-bookworm-slim', allowNetworkEgress: false, memory: '1g', cpus: '1', pidsLimit: 256, commandTimeoutMinutes: 5 };
    writeFileSync(file, JSON.stringify({ 'invoice-utils': { ...registry['invoice-utils'], sandbox } }));
    const loaded = loadRepositoryRegistry(file);
    expect(loaded['invoice-utils']?.sandbox).toEqual(sandbox);
    expect(inputForRequest(request('r9', 'invoice-utils'), loaded['invoice-utils'] as RepositoryRegistry[string]).sandbox).toEqual(sandbox);
    for (const bad of [{ image: '--privileged' }, { allowNetworkEgress: 'yes' }, { memory: 'lots' }, { pidsLimit: 0 }, { privileged: true }]) {
      writeFileSync(file, JSON.stringify({ 'invoice-utils': { ...registry['invoice-utils'], sandbox: bad } }));
      expect(() => loadRepositoryRegistry(file), JSON.stringify(bad)).toThrow(/Invalid repository registry entry/);
    }
  });
});
