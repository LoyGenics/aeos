import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  contractsRoot,
  SCHEMAS,
  validateAgentRunRequest,
  validateAgentRunResult,
  validateExecutionBackend,
  validateExecutionMetadata,
  validateExperienceEpisode,
  validateImpactPrediction,
  validateRequirementsAnalysis,
  validateSchema,
  validateVerificationReport,
  type SchemaKey,
} from '../src/index.ts';

function readExample(relPath: string): unknown {
  return JSON.parse(readFileSync(resolve(contractsRoot, 'examples', relPath), 'utf8')) as unknown;
}

describe('Schema validators (Ajv2020 strict)', () => {
  it('compiles all 8 registered schemas and validates official contract examples', () => {
    const schemaKeys = Object.keys(SCHEMAS) as SchemaKey[];
    expect(schemaKeys).toEqual(
      expect.arrayContaining([
        'executionBackend',
        'agentRunRequest',
        'agentRunResult',
        'impactPrediction',
        'executionMetadata',
        'experienceEpisode',
        'requirementsAnalysis',
        'verificationReport',
      ]),
    );

    expect(validateExecutionBackend(readExample('execution-backend.v1/claude-code-cli.json'))).toEqual([]);
    expect(validateAgentRunRequest(readExample('agent-run-request.v1/medium-risk-rails-run.json'))).toEqual([]);
    expect(validateAgentRunRequest(readExample('agent-run-request.v1/low-risk-handoff-run.json'))).toEqual([]);
    expect(validateAgentRunResult(readExample('agent-run-result.v1/completed-with-test-evidence.json'))).toEqual([]);
    expect(validateAgentRunResult(readExample('agent-run-result.v1/blocked-missing-approval.json'))).toEqual([]);
    expect(validateImpactPrediction(readExample('impact-prediction.v1/medium-risk-scope-change.json'))).toEqual([]);
    expect(validateExecutionMetadata(readExample('execution-metadata.v1/claude-code-session.json'))).toEqual([]);
    expect(validateExperienceEpisode(readExample('experience-episode.v1/chain-a-b-c.json'))).toEqual([]);
  });

  it('rejects official invalid contract examples cleanly', () => {
    expect(
      validateAgentRunRequest(readExample('invalid/agent-run-request.v1/concurrent-writers-true.json')).length,
    ).toBeGreaterThan(0);
    expect(
      validateAgentRunRequest(readExample('invalid/agent-run-request.v1/medium-risk-without-prediction-required.json'))
        .length,
    ).toBeGreaterThan(0);
    expect(
      validateAgentRunResult(readExample('invalid/agent-run-result.v1/completed-with-failure.json')).length,
    ).toBeGreaterThan(0);
    expect(
      validateExecutionMetadata(readExample('invalid/execution-metadata.v1/actual-cost-from-runner.json')).length,
    ).toBeGreaterThan(0);
    expect(
      validateExperienceEpisode(readExample('invalid/experience-episode.v1/production-without-redaction.json')).length,
    ).toBeGreaterThan(0);
    expect(validateRequirementsAnalysis({ schema: 'aeos.requirements-analysis/v1' }).length).toBeGreaterThan(0);
    expect(validateVerificationReport({ schema: 'aeos.verification-report/v1' }).length).toBeGreaterThan(0);
    expect(validateSchema('impactPrediction', { schema: 'aeos.impact-prediction/v1' }).length).toBeGreaterThan(0);
  });
});
