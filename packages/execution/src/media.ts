import { createHash } from 'node:crypto';
import { ModelCallError, type FetchLike } from './httpModels.ts';
import { redactSecrets } from './redactor.ts';

/**
 * Non-text generation contracts, defined only where an adapter implements them
 * (ADR-0022): speech synthesis (ElevenLabs-style text-to-speech) and image
 * generation (OpenAI-compatible `images/generations`). Results are bytes plus a
 * digest; persisting them as artifacts is the caller's job. Providers report no
 * token usage here, so only what the response proves is returned.
 */

export interface MediaAdapterOptions {
  /** Name of the environment variable holding the API key (never the key itself). */
  apiKeyEnv: string;
  env?: Readonly<Record<string, string | undefined>>;
  baseUrl?: string;
  fetchFn?: FetchLike;
  timeoutMs?: number;
}

export interface MediaArtifact {
  bytes: Uint8Array;
  mimeType: string;
  /** `sha256:<hex>` of the bytes. */
  digest: string;
  sizeBytes: number;
}

export interface SpeechSynthesisRequest {
  text: string;
  voiceId: string;
  model: string;
  /** Provider output format, e.g. `mp3_44100_128`. */
  outputFormat?: string;
  signal?: AbortSignal;
}

export interface SpeechSynthesisResult {
  audio: MediaArtifact;
  model: string;
  /** Characters submitted (what TTS providers bill on); measured by the runner, not reported by the provider. */
  charactersSubmitted: number;
  /** Provider request id when the response carries one. */
  providerRequestId: string | null;
}

export interface SpeechSynthesisAdapter {
  readonly capability: 'speech_synthesis';
  readonly provider: string;
  synthesize(request: SpeechSynthesisRequest): Promise<SpeechSynthesisResult>;
}

export interface ImageGenerationRequest {
  prompt: string;
  model: string;
  size?: string;
  signal?: AbortSignal;
}

export interface ImageGenerationResult {
  images: MediaArtifact[];
  model: string;
  /** Revised prompt when the provider rewrote it. */
  revisedPrompt: string | null;
}

export interface ImageGenerationAdapter {
  readonly capability: 'image_generation';
  readonly provider: string;
  generate(request: ImageGenerationRequest): Promise<ImageGenerationResult>;
}

const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,127}$/;

function artifact(bytes: Uint8Array, mimeType: string): MediaArtifact {
  return { bytes, mimeType, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, sizeBytes: bytes.byteLength };
}

function readKey(options: MediaAdapterOptions): string {
  const value = (options.env ?? process.env)[options.apiKeyEnv];
  if (!value || value.trim().length === 0) throw new ModelCallError('credential.missing', `Environment variable ${options.apiKeyEnv} is not set on this runner`);
  return value.trim();
}

async function send(options: MediaAdapterOptions, url: string, init: RequestInit, signal: AbortSignal | undefined): Promise<Response> {
  const fetchFn = options.fetchFn ?? ((input, req) => fetch(input, req));
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 120_000);
  let response: Response;
  try {
    response = await fetchFn(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (error) {
    throw new ModelCallError('provider.unreachable', `Provider request failed: ${error instanceof Error ? error.message : String(error)}`, { retryable: true });
  }
  if (!response.ok) {
    const text = redactSecrets(await response.text()).slice(0, 200);
    const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
    throw new ModelCallError(response.status === 401 || response.status === 403 ? 'provider.auth_failed' : 'provider.http_error', `Provider returned HTTP ${response.status}: ${text}`, {
      status: response.status,
      retryable,
    });
  }
  return response;
}

/** `POST {base}/v1/text-to-speech/{voice_id}` with `xi-api-key`; the body of the response is the audio. */
export class ElevenLabsSpeechAdapter implements SpeechSynthesisAdapter {
  readonly capability = 'speech_synthesis' as const;
  readonly provider = 'elevenlabs';
  private readonly options: MediaAdapterOptions;

  constructor(options: MediaAdapterOptions) {
    if (!ENV_NAME.test(options.apiKeyEnv)) throw new Error('apiKeyEnv must be an environment variable name');
    this.options = options;
  }

  async synthesize(request: SpeechSynthesisRequest): Promise<SpeechSynthesisResult> {
    if (request.text.trim().length === 0) throw new ModelCallError('input.invalid', 'Speech synthesis needs non-empty text');
    const base = (this.options.baseUrl ?? 'https://api.elevenlabs.io').replace(/\/+$/, '');
    const query = new URLSearchParams({ output_format: request.outputFormat ?? 'mp3_44100_128' });
    const response = await send(
      this.options,
      `${base}/v1/text-to-speech/${encodeURIComponent(request.voiceId)}?${query.toString()}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'audio/mpeg', 'xi-api-key': readKey(this.options) },
        body: JSON.stringify({ text: request.text, model_id: request.model }),
      },
      request.signal,
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0) throw new ModelCallError('provider.invalid_response', 'Provider returned empty audio', { retryable: true });
    return {
      audio: artifact(bytes, response.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/mpeg'),
      model: request.model,
      charactersSubmitted: [...request.text].length,
      providerRequestId: response.headers.get('request-id'),
    };
  }
}

/** `POST {base}/images/generations` with a bearer key; images come back base64-encoded (`b64_json`). */
export class OpenAiImageGenerationAdapter implements ImageGenerationAdapter {
  readonly capability = 'image_generation' as const;
  readonly provider: string;
  private readonly options: MediaAdapterOptions;

  constructor(options: MediaAdapterOptions & { provider?: string }) {
    if (!ENV_NAME.test(options.apiKeyEnv)) throw new Error('apiKeyEnv must be an environment variable name');
    this.options = options;
    this.provider = options.provider ?? 'openai';
  }

  async generate(request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    const base = (this.options.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    const response = await send(
      this.options,
      `${base}/images/generations`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${readKey(this.options)}` },
        body: JSON.stringify({ model: request.model, prompt: request.prompt, n: 1, ...(request.size ? { size: request.size } : {}) }),
      },
      request.signal,
    );
    const json = (await response.json()) as { data?: Array<{ b64_json?: unknown; revised_prompt?: unknown }> };
    const images = (json.data ?? [])
      .filter((entry): entry is { b64_json: string; revised_prompt?: unknown } => typeof entry.b64_json === 'string')
      .map((entry) => artifact(new Uint8Array(Buffer.from(entry.b64_json, 'base64')), 'image/png'));
    if (images.length === 0) throw new ModelCallError('provider.invalid_response', 'Provider returned no base64 image', { retryable: true });
    const revised = json.data?.[0]?.revised_prompt;
    return { images, model: request.model, revisedPrompt: typeof revised === 'string' ? revised : null };
  }
}
