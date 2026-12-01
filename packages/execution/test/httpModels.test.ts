import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ANTHROPIC_API_VERSION,
  AnthropicMessagesAdapter,
  ElevenLabsSpeechAdapter,
  GeminiGenerateContentAdapter,
  ModelCallError,
  OPENAI_COMPATIBLE_PRESETS,
  OpenAiCompatibleChatAdapter,
  OpenAiImageGenerationAdapter,
  usageFromModelTelemetry,
  type ExecutionBackend,
} from '../src/index.ts';

/**
 * A local fake provider server: records each request and answers with the
 * response registered for its path. Adapters talk to it over real HTTP.
 */
interface Recorded {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown> | null;
}

type Handler = (req: Recorded, res: ServerResponse) => void;

const routes = new Map<string, Handler>();
const requests: Recorded[] = [];
let server: Server;
let baseUrl = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (raw += chunk));
    req.on('end', () => {
      const recorded: Recorded = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : null };
      requests.push(recorded);
      const handler = routes.get((req.url ?? '').split('?')[0] ?? '');
      if (!handler) {
        res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'no route' } }));
        return;
      }
      handler(recorded, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const json = (status: number, body: unknown) => (_req: Recorded, res: ServerResponse) =>
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

function modelDescriptor(key: string, provider: string): ExecutionBackend {
  return {
    schema: 'aeos.execution-backend/v1',
    key,
    display_name: key,
    contract: 'model_execution',
    provider,
    integration: { kind: 'provider_api', entrypoint: 'https://example.invalid', client_version_verified: null },
    availability: { status: 'unverified', reason: 'Tested against a local fake server only.', verified_at: null, evidence: [] },
    authentication: { methods: ['api_key'], credential_boundary: 'runner_local' },
    execution_modes: ['headless'],
    workspace: { required: false, isolation: ['none'], concurrent_writers: false },
    tools: [],
    events: { structured: true, format: 'json' },
    session: { continuity: 'none', interruption: 'api_cancel' },
    models: { selectable: true, pinned_versions_supported: false },
    usage_telemetry: { tokens: 'actual', cost: 'none', quota_visibility: 'none' },
    limits: [],
    terms: { unattended_use: 'unverified', notes: 'test', source_urls: [] },
  };
}

const FAKE_KEY = 'test-key-not-a-secret';
const env = { AEOS_TEST_PROVIDER_KEY: FAKE_KEY };
const schema = { type: 'object', additionalProperties: false, required: ['answer'], properties: { answer: { type: 'integer' } } };

describe('HTTP model adapters (local fake servers)', () => {
  it('Anthropic Messages: headers, output_config structured output and usage with cache reads separated', async () => {
    routes.set(
      '/v1/messages',
      json(200, {
        id: 'msg_1',
        model: 'claude-opus-5-5',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: '{"answer": 42}' }],
        usage: { input_tokens: 120, cache_creation_input_tokens: 30, cache_read_input_tokens: 500, output_tokens: 9 },
      }),
    );
    const adapter = new AnthropicMessagesAdapter({ descriptor: modelDescriptor('anthropic-api', 'anthropic'), apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY', env, baseUrl });
    const response = await adapter.invoke({
      executionId: 'e1',
      model: 'claude-opus-5-5',
      messages: [
        { role: 'system', content: 'Be terse.' },
        { role: 'user', content: 'Answer?' },
      ],
      outputSchema: schema,
      parameters: { effort: 'low', temperature: 0.2 },
    });
    const req = requests.at(-1) as Recorded;
    expect(req.headers['x-api-key']).toBe(FAKE_KEY);
    expect(req.headers['anthropic-version']).toBe(ANTHROPIC_API_VERSION);
    expect(req.body).toMatchObject({ model: 'claude-opus-5-5', system: 'Be terse.', output_config: { format: { type: 'json_schema', schema }, effort: 'low' } });
    expect(req.body?.['temperature']).toBeUndefined();
    expect((req.body?.['messages'] as unknown[]).length).toBe(1);
    expect(response.structuredOutput).toEqual({ answer: 42 });
    expect(response.telemetry).toMatchObject({ modelResolved: 'claude-opus-5-5', inputTokens: 150, cachedInputTokens: 500, outputTokens: 9, providerCost: null });
    expect(usageFromModelTelemetry(response.telemetry)[0]).toEqual({ kind: 'input_tokens', amount: '150', unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' });

    routes.set('/v1/messages', json(200, { model: 'claude-opus-5-5', stop_reason: 'refusal', content: [], usage: { input_tokens: 5, output_tokens: 0 } }));
    expect((await adapter.invoke({ executionId: 'e2', model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'x' }], outputSchema: schema })).stopReason).toBe('refusal');
  });

  it('Anthropic Messages: explicit prompt caching marks the stable prefix with cache_control and reports cache writes and reads (ADR-0033)', async () => {
    routes.set(
      '/v1/messages',
      json(200, {
        model: 'claude-opus-5-5',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: '{"answer": 1}' }],
        usage: { input_tokens: 40, cache_creation_input_tokens: 900, cache_read_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 900, ephemeral_1h_input_tokens: 0 }, output_tokens: 5 },
      }),
    );
    const adapter = new AnthropicMessagesAdapter({ descriptor: modelDescriptor('anthropic-api', 'anthropic'), apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY', env, baseUrl });
    const response = await adapter.invoke({
      executionId: 'e3',
      model: 'claude-opus-5-5',
      messages: [
        { role: 'system', content: 'Use only the supplied context.', cacheBreakpoint: true },
        { role: 'user', content: 'STABLE GOVERNANCE PREFIX\n', cacheBreakpoint: true },
        { role: 'user', content: 'Work order WO-9 specifics' },
      ],
      outputSchema: schema,
    });
    const req = requests.at(-1) as Recorded;
    expect(req.body?.['system']).toEqual([{ type: 'text', text: 'Use only the supplied context.', cache_control: { type: 'ephemeral' } }]);
    expect(req.body?.['messages']).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'STABLE GOVERNANCE PREFIX\n', cache_control: { type: 'ephemeral' } },
          { type: 'text', text: 'Work order WO-9 specifics' },
        ],
      },
    ]);
    expect(req.body?.['cache_control']).toBeUndefined();
    // Writes are billed input (input_tokens + writes), reads are cached input; the TTL split prices them.
    expect(response.telemetry).toMatchObject({ inputTokens: 940, cachedInputTokens: 0, outputTokens: 5 });
    expect(response.telemetry.promptCache).toEqual({ pricing: 'anthropic', writeTokens5m: 900, writeTokens1h: 0, readTokens: 0 });

    // A missing or inconsistent TTL split is attributed to the dearer 1-hour rate; no cache fields: no cache record.
    routes.set('/v1/messages', json(200, { model: 'm', stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, cache_creation_input_tokens: 50, cache_read_input_tokens: 7, output_tokens: 1 } }));
    expect((await adapter.invoke({ executionId: 'e4', model: 'm', messages: [{ role: 'user', content: 'x', cacheBreakpoint: true }] })).telemetry.promptCache)
      .toEqual({ pricing: 'anthropic', writeTokens5m: 0, writeTokens1h: 50, readTokens: 7 });
    routes.set('/v1/messages', json(200, { model: 'm', stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }));
    const plain = await adapter.invoke({ executionId: 'e5', model: 'm', messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'x' }] });
    expect(plain.telemetry.promptCache).toBeNull();
    // Without a breakpoint the request keeps the plain string shape.
    expect((requests.at(-1) as Recorded).body).toMatchObject({ system: 's', messages: [{ role: 'user', content: 'x' }] });

    // More than four breakpoints are refused before any request is sent.
    const before = requests.length;
    await expect(adapter.invoke({ executionId: 'e6', model: 'm', messages: Array.from({ length: 5 }, (_, i) => ({ role: 'user' as const, content: `p${i}`, cacheBreakpoint: true })) }))
      .rejects.toMatchObject({ code: 'input.invalid' });
    expect(requests.length).toBe(before);
  });

  it('OpenAI-compatible presets: OpenAI strict json_schema, DeepSeek and Kimi JSON mode, cached-token fields per provider', async () => {
    routes.set(
      '/v1/chat/completions',
      json(200, {
        model: 'gpt-5.1-2026-01-01',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{"answer":1}' } }],
        usage: { prompt_tokens: 1000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 600 } },
      }),
    );
    const openai = new OpenAiCompatibleChatAdapter({
      descriptor: modelDescriptor('openai-api', 'openai'),
      apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY',
      env,
      baseUrl: `${baseUrl}/v1`,
      preset: OPENAI_COMPATIBLE_PRESETS.openai,
    });
    const out = await openai.invoke({ executionId: 'e', model: 'gpt-5.1', messages: [{ role: 'user', content: 'q' }], outputSchema: schema, parameters: { max_tokens: 64 } });
    let req = requests.at(-1) as Recorded;
    expect(req.headers['authorization']).toBe(`Bearer ${FAKE_KEY}`);
    expect(req.body).toMatchObject({ max_completion_tokens: 64, response_format: { type: 'json_schema', json_schema: { strict: true, schema } } });
    expect(out.structuredOutput).toEqual({ answer: 1 });
    expect(out.telemetry).toMatchObject({ inputTokens: 400, cachedInputTokens: 600, outputTokens: 20, modelResolved: 'gpt-5.1-2026-01-01' });

    routes.set(
      '/deepseek/chat/completions',
      json(200, { model: 'deepseek-chat', choices: [{ finish_reason: 'length', message: { content: '{"ans' } }], usage: { prompt_tokens: 50, completion_tokens: 64, prompt_cache_hit_tokens: 10, prompt_cache_miss_tokens: 40 } }),
    );
    const deepseek = new OpenAiCompatibleChatAdapter({
      descriptor: modelDescriptor('deepseek-api', 'deepseek'),
      apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY',
      env,
      baseUrl: `${baseUrl}/deepseek`,
      preset: OPENAI_COMPATIBLE_PRESETS.deepseek,
    });
    const ds = await deepseek.invoke({ executionId: 'e', model: 'deepseek-chat', messages: [{ role: 'user', content: 'q' }], outputSchema: schema, parameters: { max_tokens: 64 } });
    req = requests.at(-1) as Recorded;
    expect(req.body).toMatchObject({ max_tokens: 64, response_format: { type: 'json_object' } });
    expect((req.body?.['messages'] as Array<{ role: string; content: string }>)[0]?.content).toContain('JSON Schema');
    expect(ds.stopReason).toBe('max_tokens');
    expect(ds.structuredOutput).toBeUndefined();
    expect(ds.telemetry).toMatchObject({ inputTokens: 40, cachedInputTokens: 10 });

    routes.set('/kimi/chat/completions', json(200, { model: 'kimi-k2', choices: [{ finish_reason: 'stop', message: { content: 'hi' } }], usage: { prompt_tokens: 7, completion_tokens: 1 } }));
    const kimi = new OpenAiCompatibleChatAdapter({
      descriptor: modelDescriptor('kimi-api', 'moonshot'),
      apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY',
      env,
      baseUrl: `${baseUrl}/kimi`,
      preset: OPENAI_COMPATIBLE_PRESETS.kimi,
    });
    const k = await kimi.invoke({ executionId: 'e', model: 'kimi-k2', messages: [{ role: 'user', content: 'q' }] });
    // Without a cached-token field the uncached share is unknown: report all prompt tokens and no cached figure.
    expect(k.telemetry).toMatchObject({ inputTokens: 7, cachedInputTokens: null, outputTokens: 1 });
  });

  it('Gemini generateContent: x-goog-api-key, responseJsonSchema and thinking tokens counted as output', async () => {
    routes.set(
      '/v1beta/models/gemini-3-pro:generateContent',
      json(200, {
        modelVersion: 'gemini-3-pro-001',
        candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'thinking…', thought: true }, { text: '{"answer":7}' }] } }],
        usageMetadata: { promptTokenCount: 300, cachedContentTokenCount: 100, candidatesTokenCount: 12, thoughtsTokenCount: 40 },
      }),
    );
    const adapter = new GeminiGenerateContentAdapter({ descriptor: modelDescriptor('gemini-api', 'google'), apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY', env, baseUrl });
    const out = await adapter.invoke({
      executionId: 'e',
      model: 'gemini-3-pro',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'q' },
        { role: 'assistant', content: 'a' },
        { role: 'user', content: 'q2' },
      ],
      outputSchema: schema,
    });
    const req = requests.at(-1) as Recorded;
    expect(req.headers['x-goog-api-key']).toBe(FAKE_KEY);
    expect(req.body).toMatchObject({
      systemInstruction: { parts: [{ text: 'sys' }] },
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema },
    });
    expect((req.body?.['contents'] as Array<{ role: string }>).map((c) => c.role)).toEqual(['user', 'model', 'user']);
    expect(out.text).toBe('{"answer":7}');
    expect(out.structuredOutput).toEqual({ answer: 7 });
    expect(out.telemetry).toMatchObject({ inputTokens: 200, cachedInputTokens: 100, outputTokens: 52, modelResolved: 'gemini-3-pro-001' });
  });

  it('fails closed on missing keys and provider errors without echoing the key', async () => {
    const descriptor = modelDescriptor('anthropic-api', 'anthropic');
    const missing = new AnthropicMessagesAdapter({ descriptor, apiKeyEnv: 'AEOS_TEST_ABSENT_KEY', env: {}, baseUrl });
    await expect(missing.invoke({ executionId: 'e', model: 'm', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ code: 'credential.missing', retryable: false });
    expect(() => new AnthropicMessagesAdapter({ descriptor, apiKeyEnv: 'sk-live-looks-like-a-key', env })).toThrow(/environment variable name/);

    routes.set('/v1/messages', json(429, { error: { type: 'rate_limit_error', message: `slow down ${FAKE_KEY}` } }));
    const adapter = new AnthropicMessagesAdapter({ descriptor, apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY', env, baseUrl });
    const error = await adapter.invoke({ executionId: 'e', model: 'm', messages: [{ role: 'user', content: 'x' }] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelCallError);
    expect(error).toMatchObject({ code: 'provider.rate_limited', status: 429, retryable: true, message: 'Provider returned HTTP 429' });
    routes.set('/v1/messages', json(401, { error: { message: 'invalid x-api-key' } }));
    await expect(adapter.invoke({ executionId: 'e', model: 'm', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ code: 'provider.auth_failed', retryable: false });
    expect(() => new AnthropicMessagesAdapter({ descriptor: { ...descriptor, contract: 'agent_session' }, apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY' })).toThrow(/model_execution/);
  });

  it('refuses redirects before forwarding the request or custom auth header', async () => {
    routes.set('/v1/messages', (_req, res) => res.writeHead(307, { location: `${baseUrl}/redirect-target` }).end());
    routes.set('/redirect-target', json(200, {}));
    const adapter = new AnthropicMessagesAdapter({ descriptor: modelDescriptor('anthropic-api', 'anthropic'), apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY', env, baseUrl });
    await expect(adapter.invoke({ executionId: 'e', model: 'm', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      code: 'provider.redirect_refused', status: 307, retryable: false,
    });
    expect(requests.map((request) => request.url)).not.toContain('/redirect-target');
  });

  it('classifies a timeout while reading the response body', async () => {
    routes.set('/v1/messages', (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"partial":');
    });
    const adapter = new AnthropicMessagesAdapter({ descriptor: modelDescriptor('anthropic-api', 'anthropic'), apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY', env, baseUrl, timeoutMs: 200 });
    await expect(adapter.invoke({ executionId: 'e', model: 'm', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      code: 'execution.timed_out', retryable: true,
    });
  });

});

describe('media adapters (local fake servers)', () => {
  it('ElevenLabs-style speech synthesis returns audio bytes with a digest and the characters submitted', async () => {
    routes.set('/v1/text-to-speech/voice-1', (_req, res) => res.writeHead(200, { 'content-type': 'audio/mpeg', 'request-id': 'req-9' }).end(Buffer.from([1, 2, 3, 4])));
    const tts = new ElevenLabsSpeechAdapter({ apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY', env, baseUrl });
    const out = await tts.synthesize({ text: 'Xin chào', voiceId: 'voice-1', model: 'eleven_multilingual_v2' });
    const req = requests.at(-1) as Recorded;
    expect(req.headers['xi-api-key']).toBe(FAKE_KEY);
    expect(req.url).toBe('/v1/text-to-speech/voice-1?output_format=mp3_44100_128');
    expect(req.body).toEqual({ text: 'Xin chào', model_id: 'eleven_multilingual_v2' });
    expect(out).toMatchObject({ charactersSubmitted: 8, providerRequestId: 'req-9', audio: { mimeType: 'audio/mpeg', sizeBytes: 4 } });
    expect(out.audio.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    await expect(tts.synthesize({ text: '  ', voiceId: 'voice-1', model: 'm' })).rejects.toMatchObject({ code: 'input.invalid' });
  });

  it('OpenAI-compatible image generation decodes base64 images', async () => {
    routes.set('/img/images/generations', json(200, { data: [{ b64_json: Buffer.from('PNGDATA').toString('base64'), revised_prompt: 'a cat, studio light' }] }));
    const images = new OpenAiImageGenerationAdapter({ apiKeyEnv: 'AEOS_TEST_PROVIDER_KEY', env, baseUrl: `${baseUrl}/img` });
    const out = await images.generate({ prompt: 'a cat', model: 'gpt-image-1', size: '1024x1024' });
    expect((requests.at(-1) as Recorded).body).toEqual({ model: 'gpt-image-1', prompt: 'a cat', n: 1, size: '1024x1024' });
    expect(Buffer.from(out.images[0]?.bytes ?? []).toString()).toBe('PNGDATA');
    expect(out.revisedPrompt).toBe('a cat, studio light');
    routes.set('/img/images/generations', json(500, { error: { message: 'down' } }));
    await expect(images.generate({ prompt: 'x', model: 'gpt-image-1' })).rejects.toMatchObject({ retryable: true, status: 500 });
  });
});
