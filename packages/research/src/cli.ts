import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  CLAUDE_CODE_BACKEND_KEY,
  ClaudeCodeSessionAdapter,
  DockerCommandSandbox,
  HostCommandSandbox,
  predictImpactWithClaude,
  probeInstalledCliBackends,
  repoRoot,
  type CommandSandbox,
} from '@aeos/execution';
import { DATASETS_ROOT, hiddenRoots, loadDataset } from './dataset.ts';
import {
  codeRevisionStatus,
  fileDigest,
  lockExperimentManifest,
  PROTOCOL_PATH,
  registrySnapshotDigest,
  verifyManifestForRun,
  type ExperimentManifest,
  type ManifestDraft,
} from './manifest.ts';
import { verifyTaskConsequences } from './oracle.ts';
import { requiredDiscordantPairs, requiredPairedTasks } from './power.ts';
import { renderReport } from './report.ts';
import { buildExperimentResult, readJsonFile, verifyResultSeal, writeBundle, type ExperimentResult } from './result.ts';
import { runExperiment } from './runner.ts';
import { validateResearchDocument } from './schemas.ts';

const USAGE = `Usage (pnpm --filter @aeos/research cli <command>):
  dataset verify [--dataset DIR] [--isolation container|host]
      Loads the dataset, prints its digest and proves every task's consequences with executed
      checks (oracle fails at the start state, passes on the reference, probes fail as declared).
  manifest lock --draft FILE --out FILE [--dataset DIR]
      Pins dataset digest, code revision (HEAD; runner code must be committed), registry digest
      and protocol digest, checks the protocol rules and writes the sealed manifest.
  run --manifest FILE --out DIR --supervised [--dataset DIR]
      Executes a locked claude_code_cli manifest through the software Work Order pipeline
      (agent-written commands in Docker) and writes manifest.json, result.json, runs.jsonl,
      runs.csv and report.md. A person must watch the run (--supervised).
  report --bundle DIR
      Verifies the bundle's seals and re-renders report.md from manifest.json and result.json.
  power --p-discordant P --p-favor P [--alpha A] [--target-power P]
      Plans the number of independent paired tasks for McNemar's exact test from stated
      assumptions (share of tasks whose arms disagree; share of disagreements favouring the
      treatment). Exact binomial power; reports the stable and the first sufficient size.`;

const DEFAULT_DATASET = join(DATASETS_ROOT, 'ceb-ledger-v1');
const PREDICTION_MAX_TURNS = 8;
const PREDICTION_TIMEOUT_MS = 10 * 60_000;

function sandboxFor(isolation: 'container' | 'host', image: string | null, reason: string): CommandSandbox {
  if (isolation === 'container') {
    if (!image) throw new Error('Container isolation needs an image');
    return new DockerCommandSandbox({ image, labels: { 'aeos.research': 'ceb' } });
  }
  return new HostCommandSandbox({ reason });
}

async function datasetVerify(values: Record<string, unknown>): Promise<number> {
  const dataset = loadDataset(typeof values['dataset'] === 'string' ? values['dataset'] : DEFAULT_DATASET);
  const isolation = values['isolation'] === 'host' ? 'host' : 'container';
  console.log(`${dataset.name}@${dataset.version} ${dataset.digest} (${dataset.files.length} files, ${dataset.tasks.length} tasks)`);
  const sandbox = sandboxFor(isolation, dataset.repository.image, 'Operator ran dataset verification with --isolation host.');
  await sandbox.prepare();
  let ok = true;
  for (const id of dataset.streamOrder) {
    const verification = await verifyTaskConsequences({ dataset, taskId: id, sandbox });
    ok &&= verification.verified;
    const probes = verification.probes.map((p) => `${p.id}: visible ${p.visiblePassed ? 'pass' : 'fail'}, oracle fails [${p.failingChecks.join(', ')}]`).join('; ');
    console.log(`${id} (${isolation}): start oracle ${verification.start.oracle.passed ? 'pass' : 'fail'}, reference oracle ${verification.reference.oracle.passed ? 'pass' : 'fail'}; ${probes} => ${verification.verified ? 'verified' : 'NOT VERIFIED'}`);
    for (const problem of verification.problems) console.log(`  problem: ${problem}`);
  }
  return ok ? 0 : 1;
}

function manifestLock(values: Record<string, unknown>): number {
  const draftPath = values['draft'];
  const out = values['out'];
  if (typeof draftPath !== 'string' || typeof out !== 'string') throw new Error(`--draft and --out are required\n\n${USAGE}`);
  const status = codeRevisionStatus();
  if (status.dirtyPaths.length > 0) throw new Error(`Commit the runner code before locking; uncommitted:\n${status.dirtyPaths.join('\n')}`);
  const dataset = loadDataset(typeof values['dataset'] === 'string' ? values['dataset'] : DEFAULT_DATASET);
  const manifest = lockExperimentManifest(readJsonFile<ManifestDraft>(resolve(draftPath)), {
    dataset,
    codeRevision: status.revision,
    registryDigest: registrySnapshotDigest(),
    protocolDigest: fileDigest(PROTOCOL_PATH),
  });
  writeFileSync(resolve(out), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Locked ${manifest.experiment_id} v${manifest.version} ${manifest.seal.digest} at ${manifest.code_revision} (dataset ${manifest.dataset.digest})`);
  return 0;
}

async function run(values: Record<string, unknown>): Promise<number> {
  const manifestPath = values['manifest'];
  const out = values['out'];
  if (typeof manifestPath !== 'string' || typeof out !== 'string') throw new Error(`--manifest and --out are required\n\n${USAGE}`);
  if (values['supervised'] !== true) throw new Error('Live runs need --supervised: a person watches every agent session (unattended use of the CLI backend is unverified).');
  const manifest = readJsonFile<ExperimentManifest>(resolve(manifestPath));
  if (manifest.run_plan?.executor !== 'claude_code_cli') throw new Error('The CLI runs claude_code_cli manifests only; deterministic fixtures run in the test suite.');
  const outDir = resolve(out);
  if (existsSync(join(outDir, 'result.json'))) throw new Error(`${outDir} already holds a result; results are never overwritten.`);
  const dataset = loadDataset(typeof values['dataset'] === 'string' ? values['dataset'] : DEFAULT_DATASET);
  const status = codeRevisionStatus();
  if (status.dirtyPaths.length > 0) throw new Error(`Runner code has uncommitted changes:\n${status.dirtyPaths.join('\n')}`);
  const registryDigest = registrySnapshotDigest();
  verifyManifestForRun(manifest, { dataset, registryDigest, codeRevision: status.revision });

  const descriptor = probeInstalledCliBackends().find((backend) => backend.key === CLAUDE_CODE_BACKEND_KEY);
  if (!descriptor || descriptor.availability.status === 'unavailable') throw new Error(`${CLAUDE_CODE_BACKEND_KEY} is not available on this machine.`);
  const model = manifest.model_config.model_id;
  const commandSandbox = sandboxFor(manifest.run_plan.command_isolation, manifest.run_plan.container_image, 'not used');
  const denyRead = [...hiddenRoots(dataset), resolve(repoRoot, 'packages/research/experiments')];

  const execution = await runExperiment({
    manifest,
    dataset,
    commandSandbox,
    registryRoot: repoRoot,
    registryDigest,
    codeRevision: status.revision,
    planningCallOptions: { cwd: repoRoot, model, maxTurns: PREDICTION_MAX_TURNS, timeoutMs: PREDICTION_TIMEOUT_MS },
    engineerFactory: ({ suppliedContext }) =>
      new ClaudeCodeSessionAdapter({
        descriptor,
        model,
        maxTurns: manifest.run_plan.max_turns,
        modelContext: suppliedContext,
        sandboxDenyReadPaths: denyRead,
        predictor: async (input) => {
          const { prediction, call } = await predictImpactWithClaude(input, { model, maxTurns: PREDICTION_MAX_TURNS, timeoutMs: PREDICTION_TIMEOUT_MS });
          return { prediction, usage: call.usage };
        },
      }),
    onProgress: (event) => {
      const outcome = event.phase === 'finished' ? ` -> ${event.status} (oracle ${event.oraclePassed === null ? 'n/a' : event.oraclePassed ? 'pass' : 'fail'})` : '';
      console.log(`[${event.sequence + 1}/${event.total}] ${event.taskId} × ${event.condition} ${event.phase}${outcome}`);
    },
  });
  const result = buildExperimentResult(execution, { dataset, codeRevision: status.revision });
  const files = writeBundle(outDir, manifest, result);
  console.log(`Wrote ${files.join(', ')} to ${outDir}`);
  console.log(`Status: ${result.analysis.status} — ${result.analysis.status_rationale}`);
  return 0;
}

function probability(values: Record<string, unknown>, name: string, fallback?: number): number {
  const raw = values[name];
  if (raw === undefined && fallback !== undefined) return fallback;
  const value = typeof raw === 'string' ? Number(raw) : Number.NaN;
  if (!(value > 0 && value < 1)) throw new Error(`--${name} must be a number strictly between 0 and 1\n\n${USAGE}`);
  return value;
}

function power(values: Record<string, unknown>): number {
  const pDiscordant = probability(values, 'p-discordant');
  const pFavor = probability(values, 'p-favor');
  const alpha = probability(values, 'alpha', 0.05);
  const targetPower = probability(values, 'target-power', 0.8);
  const pairs = requiredDiscordantPairs(pFavor, { alpha, targetPower });
  const tasks = requiredPairedTasks(pDiscordant, pFavor, { alpha, targetPower });
  console.log(`Planning assumptions (not estimates): p(discordant) = ${pDiscordant}, p(favour | discordant) = ${pFavor}, alpha = ${alpha} two-sided, target power = ${targetPower}.`);
  console.log(pairs.n === null
    ? `Discordant pairs: target not reached stably within ${pairs.searchLimit}.`
    : `Discordant pairs: ${pairs.n} (power ${pairs.power?.toFixed(3)}; first reached at ${pairs.firstReached}).`);
  console.log(tasks.n === null
    ? `Tasks: target not reached stably within ${tasks.searchLimit} paired tasks.`
    : `Tasks: ${tasks.n} paired tasks (power ${tasks.power?.toFixed(3)}; first reached at ${tasks.firstReached}). Each task is one independent unit; extra seeds on a task do not add units.`);
  return 0;
}

function report(values: Record<string, unknown>): number {
  const bundle = values['bundle'];
  if (typeof bundle !== 'string') throw new Error(`--bundle is required\n\n${USAGE}`);
  const manifest = readJsonFile<ExperimentManifest>(join(resolve(bundle), 'manifest.json'));
  const result = readJsonFile<ExperimentResult>(join(resolve(bundle), 'result.json'));
  const problems = [...validateResearchDocument('manifest', manifest), ...validateResearchDocument('result', result)];
  if (!verifyResultSeal(result)) problems.push('result.json seal does not match its content');
  if (result.manifest_digest !== manifest.seal.digest) problems.push('result.json belongs to another manifest');
  if (problems.length > 0) throw new Error(`Bundle is not valid:\n- ${problems.join('\n- ')}`);
  writeFileSync(join(resolve(bundle), 'report.md'), renderReport(manifest, result));
  console.log(`Re-rendered report.md; status ${result.analysis.status} (${result.evidence_class}).`);
  return 0;
}

export async function main(argv: ReadonlyArray<string>): Promise<number> {
  const [command, sub, ...rest] = argv;
  const args = command === 'dataset' || command === 'manifest' ? rest : [sub ?? '', ...rest].filter((a) => a.length > 0);
  const { values } = parseArgs({
    args,
    options: {
      dataset: { type: 'string' },
      isolation: { type: 'string' },
      draft: { type: 'string' },
      out: { type: 'string' },
      manifest: { type: 'string' },
      bundle: { type: 'string' },
      supervised: { type: 'boolean' },
      'p-discordant': { type: 'string' },
      'p-favor': { type: 'string' },
      alpha: { type: 'string' },
      'target-power': { type: 'string' },
    },
    allowPositionals: false,
  });
  if (command === 'dataset' && sub === 'verify') return datasetVerify(values);
  if (command === 'manifest' && sub === 'lock') return manifestLock(values);
  if (command === 'run') return run(values);
  if (command === 'report') return report(values);
  if (command === 'power') return power(values);
  console.error(USAGE);
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
