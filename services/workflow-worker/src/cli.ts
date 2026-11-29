import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client, Connection } from '@temporalio/client';
import { CLAUDE_CODE_BACKEND_KEY, probeInstalledCliBackends, type ExecutionBackend } from '@aeos/execution';
import { loadConfig } from './config.ts';
import { CoreApiClient } from './coreApi.ts';
import type { SoftwareWorkOrderInput, SoftwareWorkOrderResult } from './types.ts';
import { SOFTWARE_WORK_ORDER_WORKFLOW, workflowIdFor } from './names.ts';

const USAGE = `Usage:
  cli probe-backends [--out FILE] [--verified-run RUN_ID]
      Honest local probe of the Claude Code / Codex CLIs (execution-backend.v1 JSON).
      --verified-run marks claude-code-cli "available" only when core-api shows that run
      completed on claude-code-cli; unattended-use terms always stay "unverified".
  cli start-run --work-order KEY --repo DIR --repository-ref REF
                --business-analyst HANDLE --architect HANDLE --engineer HANDLE --qa HANDLE
                --verify "CMD ARGS" [--verify ...] [--supervised] [--model ALIAS] [--max-turns N]
                [--problem TEXT] [--constraint TEXT ...] [--data-origin production|research]
                [--skip-experience] [--experience-arm baseline|with_experience]
                [--sandbox-image IMAGE] [--wait]
      Starts the softwareWorkOrderWorkflow. --verify values are split on whitespace (no shell)
      and run in a container (--sandbox-image, default per stack: node or ruby slim image).
      --skip-experience runs without prior experience (memory "none"); research runs need an
      explicit --experience-arm to receive experience (ADR-0019).`;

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
    skipExperience: values['skip-experience'] === true,
    experienceArm,
    ...(typeof values['sandbox-image'] === 'string' ? { sandbox: { image: values['sandbox-image'] } } : {}),
    engineerRunId: ids?.engineerRunId ?? randomUUID(),
    qaRunId: ids?.qaRunId ?? randomUUID(),
    businessAnalystRunId: ids?.businessAnalystRunId ?? randomUUID(),
    architectRunId: ids?.architectRunId ?? randomUUID(),
  };
}

async function probeBackends(values: Record<string, string | boolean | string[] | undefined>): Promise<void> {
  const descriptors: ExecutionBackend[] = probeInstalledCliBackends();
  const runId = values['verified-run'];
  if (typeof runId === 'string') {
    const config = loadConfig();
    const run = await new CoreApiClient({ baseUrl: config.coreApiUrl, token: config.apiToken }).findAgentRun(runId);
    if (!run || run.backend_key !== CLAUDE_CODE_BACKEND_KEY || run.status !== 'completed') {
      throw new Error(`Run ${runId} is not a completed ${CLAUDE_CODE_BACKEND_KEY} run in core-api; availability stays unverified.`);
    }
    const claude = descriptors.find((d) => d.key === CLAUDE_CODE_BACKEND_KEY);
    if (!claude || claude.availability.status === 'unavailable') throw new Error('claude binary is not runnable on this host');
    claude.availability = {
      status: 'available',
      reason: `Headless dispatch verified end to end: agent run ${runId} completed through \`claude -p --output-format stream-json\` with provider token telemetry. Unattended-use terms are not verified.`,
      verified_at: new Date().toISOString().slice(0, 10),
      evidence: [...claude.availability.evidence, `core-api agent_run ${runId} status completed (execution_metadata_digest recorded)`],
    };
    claude.usage_telemetry = { tokens: 'actual', cost: 'estimated', quota_visibility: 'none' };
    claude.limits = claude.limits.filter((limit) => limit.kind !== 'verification');
  }
  const json = `${JSON.stringify(descriptors, null, 2)}\n`;
  if (typeof values['out'] === 'string') {
    writeFileSync(values['out'], json);
    console.log(`wrote ${descriptors.length} descriptors to ${values['out']}`);
  } else {
    process.stdout.write(json);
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

export async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    allowPositionals: false,
    options: {
      out: { type: 'string' },
      'verified-run': { type: 'string' },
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
      'sandbox-image': { type: 'string' },
      wait: { type: 'boolean' },
    },
  });
  if (command === 'probe-backends') return probeBackends(values);
  if (command === 'start-run') return startRun(values);
  console.log(USAGE);
  if (command !== undefined && command !== 'help') process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
