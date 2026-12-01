import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client, Connection } from '@temporalio/client';
import {
  CLAUDE_CODE_BACKEND_KEY,
  CODEX_CLI_BACKEND_KEY,
  GEMINI_CLI_BACKEND_KEY,
  probeCliBackends,
  redactSecrets,
  type ExecutionBackend,
} from '@aeos/execution';
import { loadConfig } from './config.ts';
import { CoreApiClient } from './coreApi.ts';
import { HTTP_PLANNING_PROVIDERS, httpPlanningDescriptor } from './httpPlanning.ts';
import { structuredCallerFor } from './routing.ts';
import type { SoftwareWorkOrderInput, SoftwareWorkOrderResult } from './types.ts';
import { SOFTWARE_WORK_ORDER_WORKFLOW, workflowIdFor } from './names.ts';
import { createRadarScanner, resolveRepositoryDir, runRadarScan, summarizeScan } from './radar/scan.ts';
import { createScheduler } from './scheduler.ts';

const USAGE = `Usage:
  cli probe-backends [--out FILE] [--verified-run RUN_ID] [--http-planning]
      Honest local probe of the Claude Code / Codex / Gemini CLIs (execution-backend.v1 JSON);
      login state only from official status commands (printed to stderr, never account ids).
      --http-planning emits only the HTTP planning descriptors (Anthropic Messages, OpenAI, DeepSeek and
      Kimi chat completions, Gemini generateContent), each "unavailable" until its dedicated
      AEOS_HTTP_PLANNING_*_API_KEY is set; makes no provider call.
      --verified-run marks that run's CLI backend "available" only when core-api shows the run
      completed on it; unattended-use terms always stay "unverified".
  cli smoke-backend --backend codex-cli|gemini-cli|claude-code-cli --supervised [--model NAME]
      One tiny read-only structured call through the AEOS adapter in an empty temporary
      directory, as evidence that headless invocation and token telemetry work. Never logs in:
      a CLI that is not already authenticated fails. Prints the evidence JSON.
  cli start-run --work-order KEY --repo DIR --repository-ref REF
                --business-analyst HANDLE --architect HANDLE --engineer HANDLE --qa HANDLE
                --verify "CMD ARGS" [--verify ...] [--supervised] [--model ALIAS] [--max-turns N]
                [--backend KEY] [--problem TEXT] [--constraint TEXT ...] [--data-origin production|research]
                [--skip-experience] [--experience-arm baseline|with_experience] [--strategy full|compact]
                [--sandbox-image IMAGE] [--wait]
      Starts the softwareWorkOrderWorkflow. --verify values are split on whitespace (no shell)
      and run in a container (--sandbox-image, default per stack: node or ruby slim image).
      --backend is a preference for the capability router; it never forces an unqualified backend.
      --skip-experience runs without prior experience (memory "none"); research runs need an
      explicit --experience-arm to receive experience (ADR-0019).
      --strategy compact skips the separate architect call for low-risk Work Orders with 1-3 acceptance
      criteria (prediction, regression check and independent QA unchanged; default full, ADR-0030).
  cli scheduler [--once]
      Claims due schedule occurrences from core-api and fires them (ADR-0023); no Temporal needed.
      --once runs one tick and prints the result; otherwise ticks every AEOS_SCHEDULER_INTERVAL_MS (30000).
  cli radar-scan --repository-key KEY --company KEY [--record]
      Runs a Technology Radar scan with the company's authorized sources and prints counts;
      --record stores it in core-api (without a schedule occurrence). KEY "aeos" is this monorepo.`;

export function splitCommand(value: string): string[] {
  return value.trim().split(/\s+/).filter((part) => part.length > 0);
}

/** Builds the workflow input from parsed CLI options (exported for tests). */
export function buildStartInput(
  values: Record<string, string | string[] | boolean | undefined>,
  ids?: { engineerRunId: string; qaRunId: string; businessAnalystRunId: string; architectRunId: string },
): SoftwareWorkOrderInput {
  const required = (name: string): string => {
    const value = values[name];
    if (typeof value !== 'string' || value.trim().length === 0) throw new Error(`--${name} is required\n\n${USAGE}`);
    return value.trim();
  };
  const verify = (values['verify'] as string[] | undefined) ?? [];
  if (verify.length === 0) throw new Error(`at least one --verify command is required\n\n${USAGE}`);
  const dataOrigin = (values['data-origin'] as string | undefined) ?? 'production';
  if (dataOrigin !== 'production' && dataOrigin !== 'research') throw new Error('--data-origin must be production or research');
  const experienceArm = (values['experience-arm'] as string | undefined) ?? null;
  if (experienceArm !== null && experienceArm !== 'baseline' && experienceArm !== 'with_experience') {
    throw new Error('--experience-arm must be baseline or with_experience');
  }
  const strategy = (values['strategy'] as string | undefined) ?? null;
  if (strategy !== null && strategy !== 'full' && strategy !== 'compact') throw new Error('--strategy must be full or compact');
  const maxTurns = values['max-turns'] ? Number(values['max-turns']) : null;
  if (maxTurns !== null && (!Number.isInteger(maxTurns) || maxTurns < 1)) throw new Error('--max-turns must be a positive integer');
  return {
    workOrderKey: required('work-order'),
    repoDir: resolve(required('repo')),
    repositoryRef: required('repository-ref'),
    businessAnalystHandle: required('business-analyst'),
    architectHandle: required('architect'),
    engineerHandle: required('engineer'),
    qaHandle: required('qa'),
    verificationCommands: verify.map(splitCommand),
    supervised: values['supervised'] === true,
    dataOrigin,
    problemStatement: (values['problem'] as string | undefined) ?? null,
    constraints: (values['constraint'] as string[] | undefined) ?? [],
    claude: { model: (values['model'] as string | undefined) ?? null, maxTurns },
    preferredBackendKey: (values['backend'] as string | undefined) ?? null,
    skipExperience: values['skip-experience'] === true,
    experienceArm,
    ...(strategy ? { orchestrationStrategy: strategy } : {}),
    ...(typeof values['sandbox-image'] === 'string' ? { sandbox: { image: values['sandbox-image'] } } : {}),
    engineerRunId: ids?.engineerRunId ?? randomUUID(),
    qaRunId: ids?.qaRunId ?? randomUUID(),
    businessAnalystRunId: ids?.businessAnalystRunId ?? randomUUID(),
    architectRunId: ids?.architectRunId ?? randomUUID(),
  };
}

/** Telemetry each CLI adapter actually records (cost only where the CLI computes an estimate). */
const VERIFIED_TELEMETRY: Readonly<Record<string, ExecutionBackend['usage_telemetry']>> = {
  [CLAUDE_CODE_BACKEND_KEY]: { tokens: 'actual', cost: 'estimated', quota_visibility: 'none' },
  [CODEX_CLI_BACKEND_KEY]: { tokens: 'actual', cost: 'none', quota_visibility: 'none' },
  [GEMINI_CLI_BACKEND_KEY]: { tokens: 'actual', cost: 'none', quota_visibility: 'none' },
};

async function probeBackends(values: Record<string, string | boolean | string[] | undefined>): Promise<void> {
  const httpPlanning = values['http-planning'] === true;
  if (httpPlanning && typeof values['verified-run'] === 'string') {
    throw new Error('--verified-run is available for CLI probes only.');
  }
  const probes = httpPlanning ? [] : probeCliBackends();
  for (const probe of probes) {
    console.error(`${probe.descriptor.key}: ${probe.descriptor.availability.status}; login ${probe.auth.status}${probe.auth.method ? ` (${probe.auth.method})` : ''} — ${probe.auth.evidence}`);
  }
  const descriptors: ExecutionBackend[] = probes.map((p) => p.descriptor);
  if (httpPlanning) {
    for (const provider of Object.values(HTTP_PLANNING_PROVIDERS)) {
      descriptors.push(httpPlanningDescriptor(provider.backendKey, Boolean(process.env[provider.keyEnv]?.trim())));
    }
  }
  const runId = values['verified-run'];
  if (typeof runId === 'string') {
    const config = loadConfig();
    const run = await new CoreApiClient({ baseUrl: config.coreApiUrl, token: config.apiToken }).findAgentRun(runId);
    const descriptor = run ? descriptors.find((d) => d.key === run.backend_key) : undefined;
    if (!run || !descriptor || run.status !== 'completed') {
      throw new Error(`Run ${runId} is not a completed run on a probed CLI backend in core-api; availability stays unverified.`);
    }
    if (descriptor.availability.status === 'unavailable') throw new Error(`${descriptor.integration.entrypoint ?? descriptor.key} is not runnable on this host`);
    descriptor.availability = {
      status: 'available',
      reason: `Headless dispatch verified end to end: agent run ${runId} completed on ${descriptor.key} with provider token telemetry. Unattended-use terms are not verified.`,
      verified_at: new Date().toISOString().slice(0, 10),
      evidence: [...descriptor.availability.evidence, `core-api agent_run ${runId} status completed (execution_metadata_digest recorded)`],
    };
    descriptor.usage_telemetry = VERIFIED_TELEMETRY[descriptor.key] ?? descriptor.usage_telemetry;
    descriptor.limits = descriptor.limits.filter((limit) => limit.kind !== 'verification');
  }
  const json = `${JSON.stringify(descriptors, null, 2)}\n`;
  if (typeof values['out'] === 'string') {
    writeFileSync(values['out'], json);
    console.log(`wrote ${descriptors.length} descriptors to ${values['out']}`);
  } else {
    process.stdout.write(json);
  }
}

/**
 * One tiny supervised structured call through the AEOS adapter (ADR-0022). Runs in
 * an empty temporary directory with read-only tools; never logs in (Gemini gets
 * NO_BROWSER, every CLI gets a minimal environment).
 */
export async function smokeBackend(
  values: Record<string, string | boolean | string[] | undefined>,
  env: NodeJS.ProcessEnv = process.env,
  spawnFn?: Parameters<typeof structuredCallerFor>[1]['spawnFn'],
): Promise<Record<string, unknown>> {
  const backend = values['backend'];
  if (typeof backend !== 'string' || ![CLAUDE_CODE_BACKEND_KEY, CODEX_CLI_BACKEND_KEY, GEMINI_CLI_BACKEND_KEY].includes(backend)) {
    throw new Error(`--backend must be one of ${CLAUDE_CODE_BACKEND_KEY}, ${CODEX_CLI_BACKEND_KEY}, ${GEMINI_CLI_BACKEND_KEY}`);
  }
  if (values['supervised'] !== true) throw new Error('smoke-backend spends a little provider quota: pass --supervised to confirm a person started it');
  // Only an API key the operator configured is passed on; a CLI login stays inside the CLI.
  const keyEnv = (name: string): Record<string, string> => {
    const value = env[name]?.trim();
    return value ? { [name]: value } : {};
  };
  const claudeEnv = keyEnv('ANTHROPIC_API_KEY');
  const deps = {
    claude: { binary: env['AEOS_CLAUDE_BINARY'] ?? 'claude', env: claudeEnv, bare: Object.keys(claudeEnv).length > 0 },
    codex: {
      binary: env['AEOS_CODEX_BINARY'] ?? 'codex',
      env: keyEnv('CODEX_API_KEY'),
      ...(env['AEOS_CODEX_ALLOW_UNCONFINED_READS'] === '1' ? { allowUnconfinedReads: true } : {}),
    },
    gemini: { binary: env['AEOS_GEMINI_BINARY'] ?? 'gemini', env: keyEnv('GEMINI_API_KEY') },
    ...(spawnFn ? { spawnFn } : {}),
  };
  const model = typeof values['model'] === 'string' ? values['model'] : undefined;
  const caller = structuredCallerFor(backend, deps, { ...(model ? { model } : {}), maxTurns: 2, timeoutMs: 180_000 });
  const dir = mkdtempSync(join(tmpdir(), 'aeos-smoke-'));
  const startedAt = new Date().toISOString();
  try {
    const result = await caller<{ ok: boolean }>(
      'This is a connectivity check. Do not read any files. Reply with the JSON object {"ok": true}.',
      { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } },
      { cwd: dir },
    );
    return {
      backend, started_at: startedAt, outcome: result.output.ok === true ? 'succeeded' : 'unexpected_output',
      requested_model: result.requestedModel, resolved_model: result.resolvedModel, duration_ms: result.durationMs, usage: result.usage,
    };
  } catch (error) {
    return { backend, started_at: startedAt, outcome: 'failed', error: redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 500) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function startRun(values: Record<string, string | boolean | string[] | undefined>): Promise<void> {
  const input = buildStartInput(values);
  const config = loadConfig();
  const connection = await Connection.connect({ address: config.temporalAddress });
  try {
    const client = new Client({ connection, namespace: config.temporalNamespace });
    const workflowId = workflowIdFor(input.engineerRunId);
    const handle = await client.workflow.start(SOFTWARE_WORK_ORDER_WORKFLOW, {
      taskQueue: config.taskQueue,
      workflowId,
      args: [input],
    });
    console.log(JSON.stringify({ workflowId, runId: handle.firstExecutionRunId, engineerRunId: input.engineerRunId, qaRunId: input.qaRunId }));
    if (values['wait'] === true) {
      const result: SoftwareWorkOrderResult = await handle.result();
      console.log(JSON.stringify(result, null, 2));
    }
  } finally {
    await connection.close();
  }
}

function schedulerFor(config: ReturnType<typeof loadConfig>, coreApi: CoreApiClient) {
  return createScheduler({
    coreApi,
    scanRadar: createRadarScanner({ coreApi, selfRoot: config.registryRoot, repositoriesFile: config.repositoriesFile }),
    leaseSeconds: config.schedulerLeaseSeconds,
    log: (message) => console.error(`[scheduler] ${message}`),
  });
}

async function runScheduler(values: Record<string, string | boolean | string[] | undefined>): Promise<void> {
  const config = loadConfig();
  const coreApi = new CoreApiClient({ baseUrl: config.coreApiUrl, token: config.apiToken });
  const scheduler = schedulerFor(config, coreApi);
  if (values['once'] === true) {
    console.log(JSON.stringify(await scheduler.tick(), null, 2));
    return;
  }
  const interval = config.schedulerIntervalMs > 0 ? config.schedulerIntervalMs : 30_000;
  console.error(`[scheduler] claiming every ${interval} ms from ${config.coreApiUrl}`);
  for (;;) {
    const result = await scheduler.tick();
    if (result.fired.length + result.failed.length + result.errors.length > 0) console.log(JSON.stringify(result));
    await new Promise((resolveTimer) => setTimeout(resolveTimer, interval));
  }
}

async function radarScan(values: Record<string, string | boolean | string[] | undefined>): Promise<void> {
  const repositoryKey = values['repository-key'];
  const company = values['company'];
  if (typeof repositoryKey !== 'string' || typeof company !== 'string') throw new Error(`--repository-key and --company are required\n\n${USAGE}`);
  const config = loadConfig();
  const coreApi = new CoreApiClient({ baseUrl: config.coreApiUrl, token: config.apiToken });
  const repoDir = resolveRepositoryDir(repositoryKey, { selfRoot: config.registryRoot, repositoriesFile: config.repositoriesFile });
  const scan = await runRadarScan({ repoDir, repositoryKey, sources: await coreApi.listRadarSources(company) });
  const summary: Record<string, unknown> = summarizeScan(scan);
  if (values['record'] === true) {
    const recorded = await coreApi.recordRadarScan(company, scan);
    summary['recorded'] = { id: recorded.id, status: recorded.status, entries_recorded: recorded.entries_recorded, ring_counts: recorded.ring_counts };
  }
  console.log(JSON.stringify(summary, null, 2));
}

export async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    allowPositionals: false,
    options: {
      out: { type: 'string' },
      'verified-run': { type: 'string' },
      'http-planning': { type: 'boolean' },
      'work-order': { type: 'string' },
      repo: { type: 'string' },
      'repository-ref': { type: 'string' },
      'business-analyst': { type: 'string' },
      architect: { type: 'string' },
      engineer: { type: 'string' },
      qa: { type: 'string' },
      verify: { type: 'string', multiple: true },
      supervised: { type: 'boolean' },
      model: { type: 'string' },
      'max-turns': { type: 'string' },
      problem: { type: 'string' },
      constraint: { type: 'string', multiple: true },
      'data-origin': { type: 'string' },
      'skip-experience': { type: 'boolean' },
      'experience-arm': { type: 'string' },
      strategy: { type: 'string' },
      'sandbox-image': { type: 'string' },
      wait: { type: 'boolean' },
      once: { type: 'boolean' },
      'repository-key': { type: 'string' },
      company: { type: 'string' },
      record: { type: 'boolean' },
      backend: { type: 'string' },
    },
  });
  if (command === 'probe-backends') return probeBackends(values);
  if (command === 'smoke-backend') {
    const evidence = await smokeBackend(values);
    console.log(JSON.stringify(evidence, null, 2));
    if (evidence['outcome'] !== 'succeeded') process.exitCode = 1;
    return;
  }
  if (command === 'start-run') return startRun(values);
  if (command === 'scheduler') return runScheduler(values);
  if (command === 'radar-scan') return radarScan(values);
  console.log(USAGE);
  if (command !== undefined && command !== 'help') process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
