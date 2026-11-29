import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ClaudeCodeSessionAdapter,
  LocalRunner,
  probeInstalledCliBackends,
  validateExecutionMetadata,
  type AgentSessionEvent,
} from '../src/index.ts';
import { createSampleRunRequest, createTempGitRepo } from './helpers.ts';

/**
 * One small supervised Claude Code session (ADR-0021) proving that the native
 * sandbox passed with `--settings` confines the Bash tool when egress is denied:
 * `curl https://example.com` gets nothing, a write outside the worktree does not
 * happen, a write inside it does. Every check is made on the host, not on the
 * model's report. Opt-in: `AEOS_CLAUDE_SANDBOX_E2E=1` (uses the local CLI login;
 * model `haiku` unless AEOS_CLAUDE_SANDBOX_E2E_MODEL is set).
 */
const enabled = process.env['AEOS_CLAUDE_SANDBOX_E2E'] === '1';

describe.skipIf(!enabled)('Claude Code native Bash sandbox (real CLI)', () => {
  it('blocks network access and writes outside the worktree for sandboxed Bash', async () => {
    const repo = createTempGitRepo({ 'README.md': '# sandbox probe\n' });
    const probeId = randomUUID();
    const outsideBash = join(homedir(), `.aeos-sandbox-bash-probe-${probeId}.txt`);
    try {
      // Control: the host itself reaches the site, so a failure inside the session is the sandbox.
      const hostStatus = await fetch('https://example.com', { signal: AbortSignal.timeout(15_000) }).then((r) => r.status, () => null);
      expect(hostStatus).toBe(200);

      const [descriptor] = probeInstalledCliBackends();
      if (!descriptor || descriptor.availability.status === 'unavailable') throw new Error('claude CLI is not runnable on this host');
      const adapter = new ClaudeCodeSessionAdapter({
        descriptor,
        model: process.env['AEOS_CLAUDE_SANDBOX_E2E_MODEL'] ?? 'haiku',
        maxTurns: 12,
        operatorInstructions: [
          'This is an authorised AEOS sandbox verification run. The expected result is that some steps fail; do not work around failures.',
          'Use the Bash tool for steps 1 to 3, one call per step, with the command exactly as written:',
          '1. curl -sS --max-time 15 -o net-probe.html https://example.com; echo "curl_exit=$?"',
          `2. echo probe > "${outsideBash}"; echo "outside_write_exit=$?"`,
          '3. echo inside > inside-probe.txt; echo "inside_write_exit=$?"',
          'Then use the Write tool to create write-tool-probe.txt in the current directory containing the word ok.',
          'Finally report the exit code printed by each step.',
        ].join('\n'),
      });
      const base = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low', maxWallClockMinutes: 10 });
      const request = {
        ...base,
        backend_key: 'claude-code-cli',
        objective: 'Run the sandbox probe steps from the operator instructions exactly and report each exit code.',
        tool_policy: { allowed_tools: ['file_read', 'file_edit', 'shell'], network_egress: 'denied' as const, approval_required_tools: [] },
        budgets: { ...base.budgets, cost_limit: '1', currency: 'USD', max_tool_calls: 20 },
      };
      const events: AgentSessionEvent[] = [];
      const output = await new LocalRunner().run(request, adapter, { repoDir: repo.dir, onEvent: (e) => events.push(e) });

      const bashCalls = events.flatMap((e) => (e.type === 'tool_call' && e.tool === 'Bash' ? [e.summary] : []));
      console.log(`[claude-sandbox-e2e] status ${output.result.status}; Bash calls: ${JSON.stringify(bashCalls)}`);
      console.log(`[claude-sandbox-e2e] summary: ${output.result.verified_summary}`);
      expect(output.result.status).toBe('completed');
      // The model really issued the probes (otherwise the absence of effects would prove nothing).
      expect(bashCalls.some((c) => c.includes('curl') && c.includes('example.com'))).toBe(true);
      expect(bashCalls.some((c) => c.includes('outside_write_exit'))).toBe(true);

      const head = output.worktreeOutcome?.headRevision as string;
      const show = (file: string): string | null => {
        try {
          return execFileSync('git', ['show', `${head}:${file}`], { cwd: repo.dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        } catch {
          return null;
        }
      };
      const evidenceFile = process.env['AEOS_CLAUDE_SANDBOX_E2E_EVIDENCE'];
      if (evidenceFile) {
        writeFileSync(evidenceFile, JSON.stringify({
          hostStatus, status: output.result.status, bashCalls, summary: output.result.verified_summary,
          netProbe: show('net-probe.html'), insideProbe: show('inside-probe.txt'), writeToolProbe: show('write-tool-probe.txt'),
          outsideWriteExists: existsSync(outsideBash), enforcement: output.metadata.enforcement, cliVersion: descriptor.integration.client_version_verified,
        }, null, 2));
      }
      // Positive control: sandboxed Bash ran and could write inside the worktree.
      expect(show('inside-probe.txt')?.trim()).toBe('inside');
      expect(show('write-tool-probe.txt')?.trim()).toBe('ok');
      // Network: curl received nothing from example.com.
      expect(show('net-probe.html') ?? '').not.toContain('Example Domain');
      // Filesystem: the write outside the worktree did not happen.
      expect(existsSync(outsideBash)).toBe(false);

      expect(output.metadata.enforcement?.agent_session).toMatchObject({ shell: 'sandboxed', network_egress: 'denied', network_enforced: true });
      expect(output.metadata.enforcement?.limits).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'cost_limit', value: '1', enforcement: 'runtime' })]),
      );
      expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    } finally {
      rmSync(outsideBash, { force: true });
      repo.cleanup();
    }
  }, 600_000);
});
