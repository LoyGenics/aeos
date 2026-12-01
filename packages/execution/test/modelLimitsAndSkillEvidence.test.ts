import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CLAUDE_CODE_CLI_CONTEXT_CAP,
  loadSkillOutputEvaluator,
  modelContextLimits,
  UNKNOWN_MODEL_CONTEXT_WINDOW,
  validateExecutionMetadata,
} from '../src/index.ts';

const skillFixture = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../../skills/${path}`, import.meta.url), 'utf8'));

describe('context limits of the routed backend and model (ADR-0030)', () => {
  it('uses the model table for known Claude models, capped for Claude Code', () => {
    expect(modelContextLimits('claude-code-cli', 'claude-sonnet-5-5')).toMatchObject({ contextWindow: CLAUDE_CODE_CLI_CONTEXT_CAP, maxOutputTokens: 128_000, basis: 'model_table' });
    expect(modelContextLimits('claude-code-cli', 'claude-haiku-4-5')).toMatchObject({ contextWindow: 200_000, maxOutputTokens: 64_000, basis: 'model_table' });
    expect(modelContextLimits('anthropic-messages-api', 'claude-opus-5-5')).toMatchObject({ contextWindow: 1_000_000, maxOutputTokens: 128_000, basis: 'model_table' });
  });

  it('uses the Claude Code floor when the CLI chooses the model (no model or an alias)', () => {
    for (const model of [null, undefined, '', 'sonnet', 'opus[1m]']) {
      expect(modelContextLimits('claude-code-cli', model)).toMatchObject({ contextWindow: CLAUDE_CODE_CLI_CONTEXT_CAP, basis: 'backend_floor', maxOutputTokens: null });
    }
  });

  it('marks unknown models and backends as unknown with the small conservative window', () => {
    for (const [backend, model] of [
      ['claude-code-cli', 'claude-test-model'],
      ['anthropic-messages-api', 'claude-made-up-9'],
      ['anthropic-messages-api', null],
      ['codex-cli', 'gpt-5-codex'],
      ['gemini-cli', 'gemini-3-pro'],
      ['gemini-cli', null],
      ['some-future-backend', 'model-x'],
    ] as const) {
      const limits = modelContextLimits(backend, model);
      expect(limits, `${backend} ${model}`).toMatchObject({ contextWindow: UNKNOWN_MODEL_CONTEXT_WINDOW, basis: 'unknown_model', maxOutputTokens: null });
      expect(limits.source).toMatch(/conservative/);
    }
  });
});

describe('skill evaluators on real outputs (ADR-0030)', () => {
  const evaluate = loadSkillOutputEvaluator();

  it('grades a requirements analysis with the requirements-analysis skill and records it as advisory evidence', () => {
    const [pass] = evaluate('requirements_analysis', skillFixture('requirements-analysis/evals/complete.json'));
    expect(pass).toMatchObject({ skill_key: 'requirements-analysis', skill_status: 'candidate', evaluator: 'requirements-analysis/v1', verdict: 'pass', findings: [], effect: 'advisory' });
    expect(pass?.skill_digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    const [fail] = evaluate('requirements_analysis', skillFixture('requirements-analysis/evals/vague-criterion.json'));
    expect(fail).toMatchObject({ verdict: 'fail', findings: [expect.stringContaining('unmeasurable wording')] });
  });

  it('grades impact predictions and QA reports with their skills', () => {
    expect(evaluate('impact_prediction', skillFixture('impact-analysis/evals/valid-medium-risk.json'))).toMatchObject([{ skill_key: 'impact-analysis', verdict: 'pass' }]);
    expect(evaluate('impact_prediction', skillFixture('impact-analysis/evals/untested-effect.json'))).toMatchObject([{ verdict: 'fail' }]);
    expect(evaluate('verification_report', skillFixture('independent-verification/evals/accepted.json'))).toMatchObject([{ skill_key: 'independent-verification', verdict: 'pass' }]);
    expect(evaluate('verification_report', skillFixture('independent-verification/evals/self-review.json'))).toMatchObject([
      { verdict: 'fail', findings: ['reviewer must not be the author of the work'] },
    ]);
  });

  it('produces records the execution-metadata contract accepts', () => {
    const records = [
      ...evaluate('requirements_analysis', skillFixture('requirements-analysis/evals/vague-criterion.json')),
      ...evaluate('verification_report', skillFixture('independent-verification/evals/accepted.json')),
    ];
    const metadata = {
      schema: 'aeos.execution-metadata/v1', execution_id: '0193f3a0-0000-7000-8000-0000000000e1', started_at: '2026-12-01T00:00:00Z', ended_at: '2026-12-01T00:00:01Z',
      scope: { enterprise_id: '0193f3a0-0000-7000-8000-0000000000aa', company_id: null, company_key: null, agent_handle: 'a', agent_id: null, work_order_id: null },
      backend: { key: 'claude-code-cli', contract: 'agent_session', client_version: null },
      model: { provider: 'anthropic', requested: 'm', resolved: null, pinned: false },
      harness: { name: 'h', version: '1', tools: [], memory_mode: 'none', experience_refs: [], skip_experience: true, standards_lock_digest: null },
      repository: { ref: 'github.com/a/b', revision: 'abcdef1', dirty: false },
      environment: { os: 'darwin', arch: 'arm64', runtimes: [] },
      budgets: { token_limit: null, cost_limit: '1', currency: 'USD', max_wall_clock_minutes: 15, max_retries: 0 },
      usage: [],
      research: { data_origin: 'production', experiment_id: null, condition: null, track: null, seed: null },
      skill_evaluations: records,
    };
    expect(validateExecutionMetadata(metadata)).toEqual([]);
  });
});
