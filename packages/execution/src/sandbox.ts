import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { sha256Hex } from '@aeos/contracts';
import { redactSecrets } from './redactor.ts';
import {
  toUtcSecondTimestamp,
  type CommandsEnforcement,
  type LimitEnforcement,
  type LimitName,
} from './types.ts';

/**
 * Execution boundaries enforced outside the model (ADR-0021).
 *
 * Agent-written code reaches the runner through verification, regression and QA
 * commands. A git worktree is not a security boundary (threat model E5), so those
 * commands run through a `CommandSandbox`:
 *
 * - `DockerCommandSandbox` (default): `docker run --rm` with no network, a
 *   read-only root filesystem and tmpfs scratch, the worktree bind-mounted
 *   read-write (engineer checks) or read-only (regression, QA), memory / CPU /
 *   pids limits, all capabilities dropped, `no-new-privileges`, a non-root user,
 *   no host environment, and a wall-clock timeout that kills and removes the
 *   container. The image is pinned by id once inspected.
 * - `HostCommandSandbox`: runs on the host with a minimal environment. Only for
 *   explicitly supervised runs; it is always recorded as `isolation: host`.
 *
 * The Claude Code session itself keeps running on the host in its worktree; its
 * Bash tool is confined by Claude Code's native sandbox (`buildClaudeSandboxSettings`).
 */

// ------------------------------------------------------------------ Command results

export type WorkspaceAccess = 'read_write' | 'read_only';

/** Where a single command ran. */
export interface CommandRunIsolation {
  mode: 'container' | 'host';
  access: WorkspaceAccess;
  image: string | null;
  imageDigest: string | null;
  containerName: string | null;
  network: 'none' | 'egress' | 'host';
}

export interface WorkspaceCommandResult {
  command: string;
  binary: string;
  exitCode: number;
  passed: boolean;
  outputDigest: string;
  capturedAt: string;
  output: string;
  aborted: boolean;
  timedOut: boolean;
  durationMs: number;
  /** Boundary the command ran in (ADR-0021). */
  isolation?: CommandRunIsolation;
  /** True when output beyond the capture limit was dropped. */
  outputTruncated?: boolean;
}

export interface SandboxRunOptions {
  access: WorkspaceAccess;
  signal?: AbortSignal;
  /** Per-command wall-clock limit; defaults to the sandbox's command timeout. */
  timeoutMs?: number;
  clock?: () => Date;
}

/** Runs agent-written commands inside a boundary and describes that boundary for execution metadata. */
export interface CommandSandbox {
  readonly mode: 'container' | 'host';
  /** Checks the runtime (and image) are usable; throws `CommandSandboxUnavailableError` otherwise. */
  prepare(): Promise<void>;
  run(workspaceDir: string, argv: ReadonlyArray<string>, options: SandboxRunOptions): Promise<WorkspaceCommandResult>;
  /** `enforcement.commands` record for commands run with this access. */
  describe(access: WorkspaceAccess): CommandsEnforcement;
  /** Per-command timeout applied when the caller passes none (ms), or null. */
  readonly commandTimeoutMs: number | null;
}

export class CommandSandboxUnavailableError extends Error {
  constructor(message: string) {
    super(redactSecrets(message).slice(0, 800));
    this.name = 'CommandSandboxUnavailableError';
  }
}

/** The sandbox runtime itself failed (not the command under test). */
export class CommandSandboxError extends Error {
  constructor(message: string) {
    super(redactSecrets(message).slice(0, 800));
    this.name = 'CommandSandboxError';
  }
}

export const NO_COMMANDS_ENFORCEMENT: CommandsEnforcement = Object.freeze({
  isolation: 'none',
  network: null,
  workspace_mount: null,
  image: null,
  image_digest: null,
  resources: null,
  timeout_seconds: null,
  host_execution_reason: null,
}) as CommandsEnforcement;

const MAX_CAPTURED_OUTPUT_BYTES = 8 * 1024 * 1024;
const DEFAULT_COMMAND_TIMEOUT_MS = 10 * 60_000;
const STOP_GRACE_MS = 1_500;

type SpawnFn = (command: string, args: ReadonlyArray<string>, options: SpawnOptions) => ChildProcess;
const defaultSpawn: SpawnFn = (command, args, options) => spawn(command, [...args], options);

function formatArgvForLog(argv: ReadonlyArray<string>): string {
  return argv.map((arg) => (/[\s"'\\]/.test(arg) ? JSON.stringify(arg) : arg)).join(' ');
}

interface CapturedRun {
  exitCode: number | null;
  output: string;
  truncated: boolean;
  aborted: boolean;
  timedOut: boolean;
  durationMs: number;
}

function defaultStop(child: ChildProcess): Promise<void> {
  if (child.exitCode === null) child.kill('SIGTERM');
  const timer = setTimeout(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  }, STOP_GRACE_MS);
  timer.unref();
  return Promise.resolve();
}

/** Spawns without a shell, captures stdout+stderr (bounded), honours abort and timeout. */
function runCaptured(params: {
  binary: string;
  args: ReadonlyArray<string>;
  cwd?: string;
  env: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number | null;
  spawnFn?: SpawnFn;
  /** Stops the work on abort/timeout (default: SIGTERM, then SIGKILL). Awaited before resolving. */
  onStop?: (child: ChildProcess) => Promise<void>;
}): Promise<CapturedRun> {
  const spawnFn = params.spawnFn ?? defaultSpawn;
  return new Promise<CapturedRun>((resolvePromise, rejectPromise) => {
    const startMs = Date.now();
    let child: ChildProcess;
    try {
      child = spawnFn(params.binary, params.args, {
        ...(params.cwd ? { cwd: params.cwd } : {}),
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: params.env,
      });
    } catch (error) {
      rejectPromise(error);
      return;
    }

    const chunks: Buffer[] = [];
    let size = 0;
    let truncated = false;
    const collect = (chunk: Buffer) => {
      if (size >= MAX_CAPTURED_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      const room = MAX_CAPTURED_OUTPUT_BYTES - size;
      if (chunk.length > room) {
        chunks.push(chunk.subarray(0, room));
        size = MAX_CAPTURED_OUTPUT_BYTES;
        truncated = true;
      } else {
        chunks.push(chunk);
        size += chunk.length;
      }
    };

    let aborted = false;
    let timedOut = false;
    let settled = false;
    let stopping: Promise<void> | null = null;
    const stop = () => {
      if (stopping) return;
      stopping = (params.onStop ?? defaultStop)(child).catch(() => undefined);
    };
    const onAbort = () => {
      aborted = true;
      stop();
    };
    params.signal?.addEventListener('abort', onAbort, { once: true });
    const timer =
      params.timeoutMs !== undefined && params.timeoutMs !== null && params.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            stop();
          }, params.timeoutMs)
        : undefined;
    const cleanup = () => {
      params.signal?.removeEventListener('abort', onAbort);
      if (timer !== undefined) clearTimeout(timer);
    };

    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(error);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      const finish = () =>
        resolvePromise({
          exitCode: code,
          output: Buffer.concat(chunks).toString('utf8') + (truncated ? '\n[aeos: output truncated]\n' : ''),
          truncated,
          aborted,
          timedOut,
          durationMs: Math.max(0, Date.now() - startMs),
        });
      if (stopping) void stopping.then(finish);
      else finish();
    });
  });
}

function toCommandResult(
  argv: ReadonlyArray<string>,
  run: CapturedRun,
  clock: () => Date,
  isolation: CommandRunIsolation,
): WorkspaceCommandResult {
  const output = redactSecrets(run.output);
  const exitCode = run.exitCode ?? (run.aborted || run.timedOut ? -1 : 1);
  return {
    command: redactSecrets(formatArgvForLog(argv)),
    binary: argv[0] as string,
    exitCode,
    passed: !run.aborted && !run.timedOut && exitCode === 0,
    outputDigest: `sha256:${sha256Hex(output)}`,
    capturedAt: toUtcSecondTimestamp(clock()),
    output,
    aborted: run.aborted,
    timedOut: run.timedOut,
    durationMs: run.durationMs,
    isolation,
    ...(run.truncated ? { outputTruncated: true } : {}),
  };
}

function abortedBeforeStart(argv: ReadonlyArray<string>, clock: () => Date, isolation: CommandRunIsolation): WorkspaceCommandResult {
  return {
    command: redactSecrets(formatArgvForLog(argv)),
    binary: argv[0] as string,
    exitCode: -1,
    passed: false,
    outputDigest: `sha256:${sha256Hex('')}`,
    capturedAt: toUtcSecondTimestamp(clock()),
    output: '',
    aborted: true,
    timedOut: false,
    durationMs: 0,
    isolation,
  };
}

function assertArgv(argv: ReadonlyArray<string>): void {
  const binary = argv[0];
  if (!binary || binary.trim().length === 0) {
    throw new Error('Command argv must contain at least one element');
  }
}

// ------------------------------------------------------------------ Host (supervised only)

/** Environment for host commands: never the runner's full environment. */
export function minimalHostEnv(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const env: Record<string, string> = { PATH: process.env['PATH'] ?? '', LANG: process.env['LANG'] ?? 'C.UTF-8' };
  for (const key of ['HOME', 'TMPDIR', 'USER'] as const) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return { ...env, ...extra };
}

export interface HostCommandSandboxOptions {
  /** Why the run executes on the host (recorded verbatim in execution metadata). */
  reason: string;
  /** Exact environment for commands; defaults to `minimalHostEnv()`. */
  env?: Readonly<Record<string, string>>;
  commandTimeoutMs?: number | null;
  spawnFn?: SpawnFn;
}

/**
 * Runs commands on the host. No isolation: the worktree is writable, the network
 * is the host's. Use only for explicitly supervised runs; metadata says `host`.
 */
export class HostCommandSandbox implements CommandSandbox {
  readonly mode = 'host' as const;
  readonly commandTimeoutMs: number | null;
  private readonly reason: string;
  private readonly env: Record<string, string>;
  private readonly spawnFn: SpawnFn | undefined;

  constructor(options: HostCommandSandboxOptions) {
    if (!options.reason || options.reason.trim().length === 0) {
      throw new Error('HostCommandSandbox requires a reason that is recorded in execution metadata');
    }
    this.reason = redactSecrets(options.reason.trim()).slice(0, 500);
    this.env = options.env ? { ...options.env } : minimalHostEnv();
    this.commandTimeoutMs = options.commandTimeoutMs ?? null;
    this.spawnFn = options.spawnFn;
  }

  prepare(): Promise<void> {
    return Promise.resolve();
  }

  async run(workspaceDir: string, argv: ReadonlyArray<string>, options: SandboxRunOptions): Promise<WorkspaceCommandResult> {
    assertArgv(argv);
    const clock = options.clock ?? (() => new Date());
    const isolation: CommandRunIsolation = {
      mode: 'host',
      access: 'read_write',
      image: null,
      imageDigest: null,
      containerName: null,
      network: 'host',
    };
    if (options.signal?.aborted) return abortedBeforeStart(argv, clock, isolation);
    const run = await runCaptured({
      binary: argv[0] as string,
      args: argv.slice(1),
      cwd: workspaceDir,
      env: this.env,
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? this.commandTimeoutMs,
      spawnFn: this.spawnFn,
    });
    return toCommandResult(argv, run, clock, isolation);
  }

  describe(): CommandsEnforcement {
    return {
      isolation: 'host',
      network: 'host',
      // Nothing on the host prevents writes; read-only worktrees are only checked afterwards.
      workspace_mount: 'read_write',
      image: null,
      image_digest: null,
      resources: null,
      timeout_seconds: this.commandTimeoutMs ? Math.max(1, Math.ceil(this.commandTimeoutMs / 1000)) : null,
      host_execution_reason: this.reason,
    };
  }
}

// ------------------------------------------------------------------ Docker

export interface DockerCommandSandboxOptions {
  /** Image reference, e.g. `node:22-bookworm-slim` (official images may be pulled). */
  image: string;
  dockerBinary?: string;
  /** `none` (default) or `egress` (bridge network) — only when policy explicitly allows egress. */
  network?: 'none' | 'egress';
  /** Memory limit (docker syntax, e.g. `2g`); swap is disabled. */
  memory?: string;
  cpus?: string;
  pidsLimit?: number;
  /** Size of the /tmp tmpfs (docker syntax, e.g. `512m`). */
  tmpfsSize?: string;
  /** `uid:gid`; defaults to the runner's non-root ids (65534 when the runner is root). */
  user?: string;
  /** The only variables set in the container besides HOME, TMPDIR and LANG. */
  env?: Readonly<Record<string, string>>;
  commandTimeoutMs?: number;
  /** Pull the image when missing (`missing`, default) or require it locally (`never`). */
  pull?: 'missing' | 'never';
  labels?: Readonly<Record<string, string>>;
  spawnFn?: SpawnFn;
}

const IMAGE_REF_PATTERN = /^[a-z0-9][a-z0-9._/:@-]{0,254}$/i;
const MEMORY_PATTERN = /^[1-9][0-9]*[bkmg]$/i;
const CPUS_PATTERN = /^(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$/;
const USER_PATTERN = /^[1-9][0-9]*:[0-9]+$/;
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LABEL_KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const RESERVED_ENV = new Set(['HOME', 'TMPDIR', 'LANG']);
const CONTAINER_WORKDIR = '/workspace';
const DOCKER_CLI_ENV_KEYS = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY'];

/** Converts docker memory syntax (`512m`, `2g`) to bytes. */
export function parseMemoryBytes(memory: string): number {
  if (!MEMORY_PATTERN.test(memory)) throw new Error(`Invalid memory limit "${memory}" (expected e.g. 512m or 2g)`);
  const unit = memory.slice(-1).toLowerCase();
  const amount = Number(memory.slice(0, -1));
  const factor = unit === 'g' ? 1024 ** 3 : unit === 'm' ? 1024 ** 2 : unit === 'k' ? 1024 : 1;
  return amount * factor;
}

/** Non-root `uid:gid` of the runner (65534:65534 when it is root or ids are unavailable). */
export function defaultContainerUser(): string {
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  const gid = typeof process.getgid === 'function' ? process.getgid() : undefined;
  if (uid === undefined || gid === undefined || uid === 0) return '65534:65534';
  return `${uid}:${gid}`;
}

function dockerCliEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of DOCKER_CLI_ENV_KEYS) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}

export interface DockerRunSpec {
  containerName: string;
  /** Image id (`sha256:…`) or reference. */
  imageRef: string;
  workspaceDir: string;
  access: WorkspaceAccess;
  network: 'none' | 'egress';
  memory: string;
  cpus: string;
  pidsLimit: number;
  tmpfsSize: string;
  user: string;
  env: Readonly<Record<string, string>>;
  labels: Readonly<Record<string, string>>;
  /** Mount `<workspace>/.git` read-only over a writable workspace. */
  protectGitMetadata: boolean;
  argv: ReadonlyArray<string>;
}

/** Builds the `docker run` argv (exported for audit logs and tests). */
export function buildDockerRunArgs(spec: DockerRunSpec): string[] {
  const readOnly = spec.access === 'read_only' ? ',readonly' : '';
  const args = [
    'run',
    '--rm',
    '--init',
    '--name',
    spec.containerName,
    '--pull',
    'never',
    '--network',
    spec.network === 'egress' ? 'bridge' : 'none',
    '--read-only',
    '--tmpfs',
    `/tmp:rw,nosuid,nodev,size=${spec.tmpfsSize}`,
    '--mount',
    `type=bind,source=${spec.workspaceDir},target=${CONTAINER_WORKDIR}${readOnly}`,
  ];
  if (spec.protectGitMetadata && spec.access === 'read_write') {
    args.push('--mount', `type=bind,source=${join(spec.workspaceDir, '.git')},target=${CONTAINER_WORKDIR}/.git,readonly`);
  }
  args.push(
    '--workdir',
    CONTAINER_WORKDIR,
    '--memory',
    spec.memory,
    '--memory-swap',
    spec.memory,
    '--cpus',
    spec.cpus,
    '--pids-limit',
    String(spec.pidsLimit),
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--user',
    spec.user,
  );
  for (const [key, value] of Object.entries(spec.labels)) args.push('--label', `${key}=${value}`);
  const env: Record<string, string> = { HOME: '/tmp', TMPDIR: '/tmp', LANG: 'C.UTF-8', ...spec.env };
  for (const [key, value] of Object.entries(env)) args.push('--env', `${key}=${value}`);
  args.push(spec.imageRef, ...spec.argv);
  return args;
}

interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

function execCapture(binary: string, args: ReadonlyArray<string>, timeoutMs: number, spawnFn: SpawnFn = defaultSpawn): Promise<ExecResult> {
  return new Promise<ExecResult>((resolvePromise) => {
    let child: ChildProcess;
    try {
      child = spawnFn(binary, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: dockerCliEnv() });
    } catch (error) {
      resolvePromise({ code: null, stdout: '', stderr: '', error: error as Error });
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (stdout.length < 1_000_000) stdout += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      if (stderr.length < 1_000_000) stderr += chunk;
    });
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, timeoutMs);
    let done = false;
    child.on('error', (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolvePromise({ code: null, stdout, stderr, error });
    });
    child.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolvePromise({ code, stdout, stderr });
    });
  });
}

export interface DockerProbeResult {
  available: boolean;
  serverVersion: string | null;
  reason: string;
}

/** Checks that the Docker CLI can reach a daemon (`docker version`). Never throws. */
export async function probeDocker(dockerBinary = 'docker', timeoutMs = 15_000, spawnFn?: SpawnFn): Promise<DockerProbeResult> {
  const result = await execCapture(dockerBinary, ['version', '--format', '{{.Server.Version}}'], timeoutMs, spawnFn);
  const version = result.stdout.trim();
  if (result.code === 0 && version.length > 0) {
    return { available: true, serverVersion: version, reason: `Docker daemon ${version} reachable through ${dockerBinary}.` };
  }
  const detail = result.error
    ? (result.error as NodeJS.ErrnoException).code ?? result.error.message
    : (result.stderr || result.stdout).trim().split(/\r?\n/).slice(-2).join(' | ') || `exit ${String(result.code)}`;
  return { available: false, serverVersion: null, reason: redactSecrets(`Docker is not usable through ${dockerBinary}: ${detail}`).slice(0, 500) };
}

/**
 * Runs each command in a fresh, throw-away container (see module comment).
 * The host environment is never forwarded; only `env` from the policy is set.
 */
export class DockerCommandSandbox implements CommandSandbox {
  readonly mode = 'container' as const;
  readonly commandTimeoutMs: number;
  readonly image: string;
  private readonly dockerBinary: string;
  private readonly network: 'none' | 'egress';
  private readonly memory: string;
  private readonly cpus: string;
  private readonly pidsLimit: number;
  private readonly tmpfsSize: string;
  private readonly user: string;
  private readonly env: Readonly<Record<string, string>>;
  private readonly pull: 'missing' | 'never';
  private readonly labels: Readonly<Record<string, string>>;
  private readonly spawnFn: SpawnFn | undefined;
  private imageId: string | null = null;
  private preparing: Promise<void> | null = null;

  constructor(options: DockerCommandSandboxOptions) {
    if (!IMAGE_REF_PATTERN.test(options.image)) throw new Error(`Invalid container image reference "${options.image}"`);
    this.image = options.image;
    this.dockerBinary = options.dockerBinary ?? 'docker';
    this.network = options.network ?? 'none';
    this.memory = options.memory ?? '2g';
    parseMemoryBytes(this.memory);
    this.tmpfsSize = options.tmpfsSize ?? '512m';
    parseMemoryBytes(this.tmpfsSize);
    this.cpus = options.cpus ?? '2';
    if (!CPUS_PATTERN.test(this.cpus) || Number(this.cpus) <= 0) throw new Error(`Invalid cpus limit "${this.cpus}"`);
    this.pidsLimit = options.pidsLimit ?? 512;
    if (!Number.isInteger(this.pidsLimit) || this.pidsLimit < 16 || this.pidsLimit > 65_536) {
      throw new Error(`Invalid pids limit ${String(this.pidsLimit)} (16–65536)`);
    }
    this.user = options.user ?? defaultContainerUser();
    if (!USER_PATTERN.test(this.user)) throw new Error(`Container user must be a non-root uid:gid, got "${this.user}"`);
    for (const key of Object.keys(options.env ?? {})) {
      if (!ENV_KEY_PATTERN.test(key) || RESERVED_ENV.has(key)) throw new Error(`Invalid or reserved container environment variable "${key}"`);
    }
    this.env = { ...(options.env ?? {}) };
    this.commandTimeoutMs = options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    if (!Number.isFinite(this.commandTimeoutMs) || this.commandTimeoutMs <= 0) throw new Error('commandTimeoutMs must be positive');
    this.pull = options.pull ?? 'missing';
    const labels = { 'aeos.sandbox': 'command', ...(options.labels ?? {}) };
    for (const key of Object.keys(labels)) {
      if (!LABEL_KEY_PATTERN.test(key)) throw new Error(`Invalid container label "${key}"`);
    }
    this.labels = labels;
    this.spawnFn = options.spawnFn;
  }

  /** Image id (`sha256:…`) the commands run on, once prepared. */
  get imageDigest(): string | null {
    return this.imageId;
  }

  prepare(): Promise<void> {
    if (this.imageId) return Promise.resolve();
    this.preparing ??= this.doPrepare().finally(() => {
      this.preparing = null;
    });
    return this.preparing;
  }

  private async doPrepare(): Promise<void> {
    const probe = await probeDocker(this.dockerBinary, 15_000, this.spawnFn);
    if (!probe.available) throw new CommandSandboxUnavailableError(probe.reason);
    const inspect = () => execCapture(this.dockerBinary, ['image', 'inspect', '--format', '{{.Id}}', this.image], 30_000, this.spawnFn);
    let found = await inspect();
    if (found.code !== 0) {
      if (this.pull === 'never') {
        throw new CommandSandboxUnavailableError(`Container image ${this.image} is not present locally and pulling is disabled.`);
      }
      const pulled = await execCapture(this.dockerBinary, ['pull', '--quiet', this.image], 15 * 60_000, this.spawnFn);
      if (pulled.code !== 0) {
        throw new CommandSandboxUnavailableError(
          `Could not pull container image ${this.image}: ${(pulled.stderr || pulled.stdout).trim().split(/\r?\n/).slice(-2).join(' | ')}`,
        );
      }
      found = await inspect();
    }
    const id = found.stdout.trim();
    if (found.code !== 0 || !/^sha256:[0-9a-f]{64}$/.test(id)) {
      throw new CommandSandboxUnavailableError(`Could not resolve the id of container image ${this.image}.`);
    }
    this.imageId = id;
  }

  async run(workspaceDir: string, argv: ReadonlyArray<string>, options: SandboxRunOptions): Promise<WorkspaceCommandResult> {
    assertArgv(argv);
    const clock = options.clock ?? (() => new Date());
    const containerName = `aeos-cmd-${randomUUID()}`;
    const isolation = (): CommandRunIsolation => ({
      mode: 'container',
      access: options.access,
      image: this.image,
      imageDigest: this.imageId,
      containerName,
      network: this.network,
    });
    if (options.signal?.aborted) return abortedBeforeStart(argv, clock, isolation());
    await this.prepare();
    if (options.signal?.aborted) return abortedBeforeStart(argv, clock, isolation());
    if (!isAbsolute(workspaceDir) || /[,\n\r]/.test(workspaceDir) || !existsSync(workspaceDir) || !statSync(workspaceDir).isDirectory()) {
      throw new CommandSandboxError(`Workspace must be an existing absolute directory without commas: ${workspaceDir}`);
    }

    const args = buildDockerRunArgs({
      containerName,
      imageRef: this.imageId as string,
      workspaceDir,
      access: options.access,
      network: this.network,
      memory: this.memory,
      cpus: this.cpus,
      pidsLimit: this.pidsLimit,
      tmpfsSize: this.tmpfsSize,
      user: this.user,
      env: this.env,
      labels: { ...this.labels, 'aeos.workspace-access': options.access },
      protectGitMetadata: existsSync(join(workspaceDir, '.git')),
      argv,
    });

    const removeContainer = () => execCapture(this.dockerBinary, ['rm', '--force', containerName], 30_000, this.spawnFn);
    const run = await runCaptured({
      binary: this.dockerBinary,
      args,
      env: dockerCliEnv(),
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? this.commandTimeoutMs,
      spawnFn: this.spawnFn,
      // Killing the docker CLI does not stop the container: kill the container itself, then remove it.
      onStop: async (child) => {
        await execCapture(this.dockerBinary, ['kill', '--signal', 'KILL', containerName], 30_000, this.spawnFn);
        await defaultStop(child);
      },
    });
    if (run.aborted || run.timedOut) {
      await removeContainer();
    } else if (run.exitCode === 125) {
      await removeContainer();
      throw new CommandSandboxError(`docker run failed before the command started: ${run.output.trim().split(/\r?\n/).slice(-3).join(' | ')}`);
    }
    return toCommandResult(argv, run, clock, isolation());
  }

  describe(access: WorkspaceAccess): CommandsEnforcement {
    if (!this.imageId) throw new Error('DockerCommandSandbox.describe() requires prepare() first');
    return {
      isolation: 'container',
      network: this.network,
      workspace_mount: access,
      image: this.image,
      image_digest: this.imageId,
      resources: {
        memory_bytes: parseMemoryBytes(this.memory),
        cpus: this.cpus,
        pids_limit: this.pidsLimit,
        read_only_root: true,
        capabilities_dropped: true,
        no_new_privileges: true,
        non_root_user: true,
        host_environment_forwarded: false,
      },
      timeout_seconds: Math.max(1, Math.ceil(this.commandTimeoutMs / 1000)),
      host_execution_reason: null,
    };
  }
}

// ------------------------------------------------------------------ Image per stack

/** Default images per detected stack (official slim images); the operator registry overrides them. */
export const DEFAULT_STACK_IMAGES: Readonly<Record<'node' | 'ruby', string>> = {
  node: 'node:22-bookworm-slim',
  ruby: 'ruby:3.3-slim',
};

/** Picks an image for a repository: Node (`package.json`) or Ruby (`Gemfile`); null when unknown. */
export function defaultImageForRepository(
  repoDir: string,
  images: Readonly<Partial<Record<'node' | 'ruby', string>>> = DEFAULT_STACK_IMAGES,
): string | null {
  if (existsSync(join(repoDir, 'package.json'))) return images.node ?? DEFAULT_STACK_IMAGES.node;
  if (existsSync(join(repoDir, 'Gemfile'))) return images.ruby ?? DEFAULT_STACK_IMAGES.ruby;
  return null;
}

// ------------------------------------------------------------------ Limit records

export function runtimeLimit(name: LimitName, value: string, mechanism: string): LimitEnforcement {
  return { name, value, enforcement: 'runtime', mechanism };
}

/** Configured but not enforced (or `not_set` when there is no value). */
export function advisoryLimit(name: LimitName, value: string | number | null): LimitEnforcement {
  if (value === null) return { name, value: null, enforcement: 'not_set', mechanism: null };
  return { name, value: String(value), enforcement: 'advisory', mechanism: null };
}

/** Later entries replace earlier ones with the same name; order of first appearance is kept. */
export function mergeLimits(...groups: ReadonlyArray<ReadonlyArray<LimitEnforcement>>): LimitEnforcement[] {
  const byName = new Map<LimitName, LimitEnforcement>();
  for (const group of groups) {
    for (const limit of group) byName.set(limit.name, limit);
  }
  return [...byName.values()];
}

export function commandTimeoutLimit(sandbox: CommandSandbox): LimitEnforcement {
  const ms = sandbox.commandTimeoutMs;
  if (!ms) return advisoryLimit('command_timeout_seconds', null);
  return runtimeLimit(
    'command_timeout_seconds',
    String(Math.max(1, Math.ceil(ms / 1000))),
    sandbox.mode === 'container'
      ? 'aeos command sandbox: docker kill and remove the container on timeout'
      : 'aeos host runner: SIGTERM then SIGKILL on timeout',
  );
}

// ------------------------------------------------------------------ Claude Code native sandbox settings

/** Credential locations sandboxed Bash may not read (no built-in deny list exists in Claude Code). */
export const CLAUDE_SANDBOX_CREDENTIAL_PATHS: ReadonlyArray<string> = [
  '~/.ssh',
  '~/.aws',
  '~/.azure',
  '~/.config/gcloud',
  '~/.config/gh',
  '~/.kube',
  '~/.docker',
  '~/.gnupg',
  '~/.netrc',
  '~/.npmrc',
  '~/.pypirc',
  '~/.git-credentials',
  '~/.gem/credentials',
  '~/.claude.json',
  '~/.claude/.credentials.json',
  '~/Library/Keychains',
];

/** Variables unset before every sandboxed Bash command. */
export const CLAUDE_SANDBOX_DENIED_ENV: ReadonlyArray<string> = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'AEOS_API_TOKEN',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'NPM_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
];

export interface ClaudeSandboxSettingsInput {
  networkEgress: 'denied' | 'allowlist' | 'unrestricted';
  allowedHosts?: ReadonlyArray<string>;
  /** Extra paths sandboxed commands may not read (e.g. the worker's `.env.local`). */
  denyReadPaths?: ReadonlyArray<string>;
  /** Paths inside the workspace sandboxed commands may not write (e.g. the worktree `.git` pointer). */
  denyWritePaths?: ReadonlyArray<string>;
}

/**
 * Settings passed with `claude --settings` so the Bash tool runs inside Claude
 * Code's native sandbox (Seatbelt on macOS, bubblewrap on Linux). Keys verified
 * against https://code.claude.com/docs/en/sandboxing and the settings reference:
 * - `failIfUnavailable`: the CLI refuses to start instead of running unsandboxed;
 * - `allowUnsandboxedCommands: false`: no `dangerouslyDisableSandbox` escape;
 * - `autoAllowBashIfSandboxed: false`: the tool allow-list still decides;
 * - writes: working directory and `$TMPDIR` only (defaults), minus `denyWrite`;
 * - `network.strictAllowlist` (honoured from `--settings`): hosts outside
 *   `allowedDomains` are refused, so egress `denied` blocks all Bash network.
 */
export function buildClaudeSandboxSettings(input: ClaudeSandboxSettingsInput): { sandbox: Record<string, unknown> } {
  const denyRead = [...new Set([...CLAUDE_SANDBOX_CREDENTIAL_PATHS, ...(input.denyReadPaths ?? [])])];
  const sandbox: Record<string, unknown> = {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    autoAllowBashIfSandboxed: false,
    excludedCommands: [],
    filesystem: {
      allowWrite: [],
      denyWrite: [...(input.denyWritePaths ?? [])],
    },
    credentials: {
      files: denyRead.map((path) => ({ path, mode: 'deny' })),
      envVars: CLAUDE_SANDBOX_DENIED_ENV.map((name) => ({ name, mode: 'deny' })),
    },
  };
  if (input.networkEgress !== 'unrestricted') {
    sandbox['network'] = {
      allowedDomains: input.networkEgress === 'allowlist' ? [...(input.allowedHosts ?? [])] : [],
      strictAllowlist: true,
      allowLocalBinding: false,
      allowAllUnixSockets: false,
    };
  }
  return { sandbox };
}
