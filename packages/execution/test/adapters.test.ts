import { describe, expect, it } from 'vitest';
import {
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  ExecutionBackendRegistry,
  probeInstalledCliBackends,
  SchemaValidationError,
  validateExecutionBackend,
  type ExecutionBackend,
  type ModelExecutionAdapter,
  type ModelExecutionRequest,
  type ModelExecutionResponse,
} from '../src/index.ts';

function makeDescriptor(overrides: Partial<ExecutionBackend>): ExecutionBackend {
  return {
    ...structuredClone(DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR),
    ...overrides,
  };
}

describe('ExecutionBackendRegistry and adapters', () => {
  it('validates the built-in deterministic-local-runner descriptor against execution-backend.v1', () => {
    expect(validateExecutionBackend(DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR)).toEqual([]);
    expect(DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.contract).toBe('agent_session');
    expect(DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.integration.kind).toBe('internal_runtime');
    expect(DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.availability.status).toBe('available');
    expect(DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.terms.unattended_use).toBe('permitted');
    expect(DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.workspace.concurrent_writers).toBe(false);
  });

  it('rejects descriptors that violate workspace.concurrent_writers=false', () => {
    const registry = new ExecutionBackendRegistry();
    const invalid = {
      ...structuredClone(DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR),
      key: 'bad-concurrent-backend',
      workspace: {
        required: true,
        isolation: ['git_worktree'],
        concurrent_writers: true,
      },
    } as unknown as ExecutionBackend;

    expect(() => registry.register(invalid)).toThrow(SchemaValidationError);
  });

  it('NEVER routes unattended work to backends with unverified terms or unavailable/unverified status', () => {
    const unverifiedTermsBackend = makeDescriptor({
      key: 'claude-code-cli',
      display_name: 'Claude Code CLI',
      provider: 'anthropic',
      integration: { kind: 'local_cli', entrypoint: 'claude', client_version_verified: '2.1.311' },
      availability: {
        status: 'available',
        reason: 'Hypothetical available CLI with unverified unattended terms.',
        verified_at: '2026-11-26',
        evidence: ['local check'],
      },
      terms: {
        unattended_use: 'unverified',
        notes: 'Terms not verified for unattended backend use.',
        source_urls: [],
      },
    });

    const notPermittedBackend = makeDescriptor({
      key: 'interactive-only-cli',
      display_name: 'Interactive Only CLI',
      integration: { kind: 'local_cli', entrypoint: 'interactive-cli', client_version_verified: '1.0.0' },
      terms: {
        unattended_use: 'not_permitted',
        notes: 'Interactive human sessions only.',
        source_urls: [],
      },
    });

    const unverifiedAvailabilityBackend = makeDescriptor({
      key: 'unverified-sandbox',
      display_name: 'Unverified Sandbox',
      availability: {
        status: 'unverified',
        reason: 'Not yet tested end-to-end.',
        verified_at: '2026-11-26',
        evidence: [],
      },
      terms: {
        unattended_use: 'permitted',
        notes: 'Permitted once verified.',
        source_urls: [],
      },
    });

    const registry = new ExecutionBackendRegistry([
      unverifiedTermsBackend,
      notPermittedBackend,
      unverifiedAvailabilityBackend,
      DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
    ]);

    // Unattended routing MUST skip unverifiedTerms, notPermitted, and unverifiedAvailability
    const unattendedResult = registry.selectBackend({
      contract: 'agent_session',
      unattended: true,
      dataSensitivity: 'internal',
      preferredKey: 'claude-code-cli',
    });

    expect(unattendedResult.selected?.key).toBe('deterministic-local-runner');
    expect(unattendedResult.eligible.map((b) => b.key)).toEqual(['deterministic-local-runner']);
    expect(unattendedResult.rejected.find((r) => r.key === 'claude-code-cli')?.reasons.join(' ')).toContain(
      'unattended_use is "unverified"',
    );
    expect(unattendedResult.rejected.find((r) => r.key === 'interactive-only-cli')?.reasons.join(' ')).toContain(
      'unattended_use is "not_permitted"',
    );
    expect(unattendedResult.rejected.find((r) => r.key === 'unverified-sandbox')?.reasons.join(' ')).toContain(
      'availability status is "unverified"',
    );

    // Interactive (unattended: false) CAN pick an available backend with unverified unattended terms
    const interactiveResult = registry.selectBackend({
      contract: 'agent_session',
      unattended: false,
      dataSensitivity: 'internal',
      preferredKey: 'claude-code-cli',
    });
    expect(interactiveResult.selected?.key).toBe('claude-code-cli');
  });

  it('separates model_execution and agent_session contracts and enforces data sensitivity & capabilities', async () => {
    const remoteModelDescriptor = makeDescriptor({
      key: 'anthropic-messages-api',
      display_name: 'Anthropic Messages API',
      contract: 'model_execution',
      provider: 'anthropic',
      integration: { kind: 'provider_api', entrypoint: 'https://api.anthropic.com/v1/messages', client_version_verified: null },
      authentication: { methods: ['api_key'], credential_boundary: 'control_plane_secret_store' },
      workspace: { required: false, isolation: ['none'], concurrent_writers: false },
      tools: [],
      events: { structured: true, format: 'sse', partial_messages: true },
      session: { continuity: 'none', interruption: 'api_cancel' },
      models: { selectable: true, pinned_versions_supported: true },
      usage_telemetry: { tokens: 'actual', cost: 'actual', quota_visibility: 'partial' },
      terms: { unattended_use: 'permitted', notes: 'Commercial API terms permit unattended calls.', source_urls: [] },
    });

    const localModelDescriptor = makeDescriptor({
      key: 'local-vllm-model',
      display_name: 'Local vLLM Model',
      contract: 'model_execution',
      provider: 'local',
      integration: { kind: 'local_model', entrypoint: 'http://127.0.0.1:8000/v1', client_version_verified: '0.6.0' },
      authentication: { methods: ['none'], credential_boundary: 'runner_local' },
      workspace: { required: false, isolation: ['none'], concurrent_writers: false },
      tools: [],
      events: { structured: true, format: 'json', partial_messages: false },
      session: { continuity: 'none', interruption: 'api_cancel' },
      models: { selectable: true, pinned_versions_supported: true },
      usage_telemetry: { tokens: 'actual', cost: 'none', quota_visibility: 'full' },
      terms: { unattended_use: 'permitted', notes: 'Self-hosted open weights.', source_urls: [] },
    });

    const registry = new ExecutionBackendRegistry([
      DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      remoteModelDescriptor,
      localModelDescriptor,
    ]);

    // Restricted data sensitivity MUST block remote provider_api and select local_model
    const restrictedModel = registry.selectBackend({
      contract: 'model_execution',
      unattended: true,
      dataSensitivity: 'restricted',
      requiredCapabilities: { pinnedModels: true },
    });
    expect(restrictedModel.selected?.key).toBe('local-vllm-model');
    expect(restrictedModel.rejected.find((r) => r.key === 'anthropic-messages-api')?.reasons.join(' ')).toContain(
      'restricted data requires internal_runtime or local_model',
    );

    // Distinct ModelExecutionAdapter interface contract compiles and runs cleanly
    const mockModelAdapter: ModelExecutionAdapter = {
      contract: 'model_execution',
      descriptor: localModelDescriptor,
      async invoke(req: ModelExecutionRequest): Promise<ModelExecutionResponse> {
        return {
          text: `echo:${req.messages[0]?.content ?? ''}`,
          structuredOutput: { ok: true },
          stopReason: 'end_turn',
          telemetry: {
            modelRequested: req.model,
            modelResolved: `${req.model}@sha256-pinned`,
            pinned: true,
            inputTokens: 12,
            outputTokens: 6,
            cachedInputTokens: 0,
            providerCost: null,
          },
        };
      },
    };
    const response = await mockModelAdapter.invoke({
      executionId: 'exec-1',
      model: 'qwen-2.5-coder-32b',
      messages: [{ role: 'user', content: 'analyze' }],
      outputSchema: { type: 'object' },
    });
    expect(response.stopReason).toBe('end_turn');
    expect(response.telemetry.pinned).toBe(true);
  });

  it('probes local CLI backends honestly without touching credentials and marks unattended_use unverified', () => {
    const probed = probeInstalledCliBackends({
      verifiedAt: '2026-11-26',
      probeFn: (command) => {
        if (command === 'claude') {
          return { status: 0, stdout: '2.1.311 (Claude Code)\n', stderr: '' };
        }
        const err = new Error('spawn codex ENOENT') as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        return { status: null, stdout: '', stderr: '', error: err };
      },
    });

    expect(probed).toHaveLength(3);
    const claude = probed.find((d) => d.key === 'claude-code-cli');
    const codex = probed.find((d) => d.key === 'codex-cli');
    const gemini = probed.find((d) => d.key === 'gemini-cli');

    expect(claude).toBeDefined();
    expect(codex).toBeDefined();
    expect(gemini?.availability.status).toBe('unavailable');

    for (const descriptor of probed) {
      expect(validateExecutionBackend(descriptor)).toEqual([]);
      expect(descriptor.authentication.credential_boundary).toBe('runner_local');
      expect(descriptor.terms.unattended_use).toBe('unverified');
      expect(descriptor.workspace.concurrent_writers).toBe(false);
      expect(descriptor.availability.status).not.toBe('available');
    }

    expect(claude?.availability.status).toBe('unverified');
    expect(claude?.integration.client_version_verified).toBe('2.1.311 (Claude Code)');
    expect(codex?.availability.status).toBe('unavailable');
    expect(codex?.integration.client_version_verified).toBeNull();

    // Live host probe also produces schema-valid honest descriptors without throwing
    const liveProbed = probeInstalledCliBackends();
    expect(liveProbed).toHaveLength(3);
    for (const descriptor of liveProbed) {
      expect(validateExecutionBackend(descriptor)).toEqual([]);
      expect(descriptor.authentication.credential_boundary).toBe('runner_local');
      expect(descriptor.terms.unattended_use).toBe('unverified');
    }
  });
});
