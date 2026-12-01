import { describe, expect, it } from 'vitest';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { redactSecrets } from '@aeos/execution';
import { sanitizeSpan } from '../src/telemetry.ts';

/**
 * QA4-RT (independent AI code review of the v1.0 release candidate, not a human review):
 * span sanitization (services/workflow-worker/src/telemetry.ts, ADR-0038).
 *
 * QA4-RT-4 (low, defence in depth). `looksSecret` uses `SECRET_PATTERNS` from
 * @aeos/contracts, which has no pattern for Google API keys (`AIza…`, the Gemini planning key
 * ADR-0038 adds as AEOS_HTTP_PLANNING_GEMINI_API_KEY), Google OAuth access tokens (`ya29.…`)
 * or ElevenLabs keys; the worker's own redactor (@aeos/execution `redactSecrets`) treats all of
 * them as credentials. An identifier-shaped credential under an allow-listed key therefore
 * leaves the worker in an exported span. Values are assembled at run time (no credential-shaped
 * literal for the repository secret scan).
 */

const GOOGLE_API_KEY = `AIza${'Sy0Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv'.slice(0, 35)}`;
const GOOGLE_OAUTH_TOKEN = `ya29.${'a0AfH6SMBx1Yz2Wv3Ut4Sr5Qp6On7Ml8Kj9Ih0Gf'}`;

describe('QA4-RT span sanitization', () => {
  it('QA4-RT-4 drops Google credentials the worker redactor knows, even under allow-listed keys', () => {
    // The worker's redactor recognises both as credentials.
    expect(redactSecrets(GOOGLE_API_KEY)).not.toContain(GOOGLE_API_KEY);
    expect(redactSecrets(GOOGLE_OAUTH_TOKEN)).not.toContain(GOOGLE_OAUTH_TOKEN);

    const spanContext = { traceId: '4bf92f3577b34da6a3ce929d0e0e4736', spanId: '00f067aa0ba902b7', traceFlags: 1 };
    const span = {
      name: 'aeos.model_call',
      kind: SpanKind.INTERNAL,
      spanContext: () => spanContext,
      startTime: [1, 0], endTime: [2, 0], duration: [1, 0], ended: true,
      status: { code: SpanStatusCode.ERROR },
      attributes: { 'aeos.stage': 'business_analyst', 'aeos.model.requested': GOOGLE_API_KEY, 'error.type': GOOGLE_OAUTH_TOKEN },
      links: [],
      events: [{ name: 'exception', time: [1, 5], attributes: { 'exception.type': GOOGLE_API_KEY } }],
      instrumentationScope: { name: '@aeos/workflow-worker' },
      droppedAttributesCount: 0, droppedEventsCount: 0, droppedLinksCount: 0,
    } as unknown as ReadableSpan;

    const exported = JSON.stringify(sanitizeSpan(span, resourceFromAttributes({ 'service.name': 'test' })));
    expect(exported, 'a Gemini API key left the worker in a span').not.toContain(GOOGLE_API_KEY);
    expect(exported, 'a Google OAuth token left the worker in a span').not.toContain(GOOGLE_OAUTH_TOKEN);
  });
});
