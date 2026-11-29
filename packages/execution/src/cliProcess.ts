import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { redactSecrets } from './redactor.ts';

/**
 * Process plumbing shared by the official-CLI adapters (Codex, Gemini): no
 * shell, a minimal environment, line-by-line stdout parsing, abort and timeout
 * handling, and a redacted stderr tail for diagnostics.
 */

export type SpawnFn = (command: string, args: ReadonlyArray<string>, options: SpawnOptions) => ChildProcess;

/**
 * The only variables an official CLI receives besides `extra`: the parent
 * environment (and any credential in it) is never forwarded.
 */
export function minimalCliEnv(extra?: Readonly<Record<string, string>>): Record<string, string> {
  const env: Record<string, string> = { LANG: process.env['LANG'] ?? 'C.UTF-8', PATH: process.env['PATH'] ?? '' };
  for (const key of ['HOME', 'TMPDIR', 'USER'] as const) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return { ...env, ...(extra ?? {}) };
}

export interface CliProcessResult {
  exitCode: number | null;
  stdout: string;
  /** Last lines of stderr, redacted. */
  stderrTail: string;
  timedOut: boolean;
}

export interface RunCliOptions {
  binary: string;
  args: ReadonlyArray<string>;
  cwd: string;
  env: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
  spawnFn?: SpawnFn;
  /** Called for each complete stdout line; stdout is then not accumulated. */
  onLine?: (line: string) => void;
}

export function runCliProcess(options: RunCliOptions): Promise<CliProcessResult> {
  const spawnFn = options.spawnFn ?? ((cmd, argv, opts) => spawn(cmd, [...argv], opts));
  return new Promise<CliProcessResult>((resolvePromise, rejectPromise) => {
    let child: ChildProcess;
    try {
      child = spawnFn(options.binary, options.args, {
        cwd: options.cwd,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: options.env,
      });
    } catch (error) {
      rejectPromise(error);
      return;
    }
    let stdout = '';
    let buffer = '';
    let stderr = '';
    let timedOut = false;
    const kill = () => {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      const hard = setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
      }, 2000);
      hard.unref();
    };
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          kill();
        }, options.timeoutMs)
      : undefined;
    if (options.signal?.aborted) kill();
    options.signal?.addEventListener('abort', kill, { once: true });

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (!options.onLine) {
        stdout += chunk;
        return;
      }
      buffer += chunk;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        options.onLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
      }
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    const finish = () => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', kill);
    };
    child.on('error', (error) => {
      finish();
      rejectPromise(error);
    });
    child.on('close', (code) => {
      finish();
      if (options.onLine && buffer.length > 0) options.onLine(buffer);
      resolvePromise({
        exitCode: code,
        stdout,
        stderrTail: redactSecrets(stderr.trim().split(/\r?\n/).slice(-3).join(' | ')).slice(0, 500),
        timedOut,
      });
    });
  });
}

/** Parses one JSONL line; non-JSON noise is ignored, never interpreted. */
export function parseJsonLine(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (trimmed.length === 0 || !trimmed.startsWith('{')) return null;
  try {
    const value: unknown = JSON.parse(trimmed);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Extracts a JSON value from model text: a bare JSON document or one fenced ```json block. */
export function extractJsonDocument(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed);
  return JSON.parse(fenced ? (fenced[1] ?? '') : trimmed);
}
