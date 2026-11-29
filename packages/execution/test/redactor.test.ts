import { describe, expect, it } from 'vitest';
import { scanSecrets, SECRET_PATTERNS } from '@aeos/contracts';
import { redactSecrets, redactSecretsWithReport } from '../src/index.ts';

describe('redactSecrets', () => {
  const samplesByPattern: Record<string, string> = {
    anthropic_api_key: 'Using key sk-ant-api03-abcdefghijklmnopqrstuvwx123456 in request',
    openai_api_key: 'OpenAI key sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    github_token: 'Clone with ghp_1234567890abcdefghijklmnopqrstuvwxyz12 and github_pat_1234567890abcdefghij_xyz',
    slack_token: 'Notify via xoxb-12345678901-abcdef1234567890',
    aws_access_key: 'AWS access key AKIAIOSFODNN7EXAMPLE and ASIAIOSFODNN7EXAMPLE',
    jwt: 'Token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    bearer_token: 'Authorization: Bearer AbCdEf0123456789._~+/-==',
    private_key: [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEowIBAAKCAQEAtestkeymaterial1234567890',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n'),
    url_userinfo: 'git clone https://alice:supersecretpass@github.com/acme/private-repo.git',
    url_token_parameter: 'curl "https://api.example.com/v1/export?format=csv&access_token=tok_secret999&api_key=abc123&limit=10#top"',
    credential_assignment: 'ANTHROPIC_API_KEY="my-raw-secret-value" DB_PASSWORD=hunter22',
    password_assignment: 'login password=mySecret99 failed',
    aeos_api_token: 'Header aeos_123456789ABCDEFGHJKLMNPQRSTUVWXYZ',
  };

  it('covers all 13 SECRET_PATTERNS from @aeos/contracts so scanSecrets returns []', () => {
    expect(SECRET_PATTERNS).toHaveLength(13);
    for (const { name, pattern } of SECRET_PATTERNS) {
      const sample = samplesByPattern[name];
      expect(sample, `missing sample for secret pattern "${name}"`).toBeDefined();
      expect(pattern.test(sample as string), `sample for "${name}" must match its pattern before redaction`).toBe(true);

      const redacted = redactSecrets(sample as string);
      expect(scanSecrets(redacted, name)).toEqual([]);
      expect(redacted).not.toEqual(sample);
    }
  });

  it('recursively redacts nested objects, arrays, and secret-like keys while preserving normal key structure', () => {
    const input = {
      command: 'ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwx curl https://bot:p@ss@api.example.com/run?token=secret123&page=2',
      nested: {
        logs: [
          samplesByPattern['github_token'],
          samplesByPattern['jwt'],
          samplesByPattern['private_key'],
          samplesByPattern['aeos_api_token'],
        ],
        headers: {
          authorization: samplesByPattern['bearer_token'],
          aws: samplesByPattern['aws_access_key'],
          slack: samplesByPattern['slack_token'],
        },
        count: 42,
        ok: true,
        empty: null,
      },
      'https://admin:topsecret@internal.example.com/db': 'value with password=s3cr3t',
    };

    const snapshotBefore = JSON.stringify(input);
    const report = redactSecretsWithReport(input);

    // Input is never mutated
    expect(JSON.stringify(input)).toBe(snapshotBefore);
    expect(report.redacted).toBe(true);
    expect(report.redactedKinds.length).toBeGreaterThan(0);

    // Zero secrets remain anywhere (keys or values)
    expect(scanSecrets(report.value, 'doc')).toEqual([]);

    // Normal object key structure and primitive fields are preserved
    expect(Object.keys(report.value.nested)).toEqual(['logs', 'headers', 'count', 'ok', 'empty']);
    expect(report.value.nested.count).toBe(42);
    expect(report.value.nested.ok).toBe(true);
    expect(report.value.nested.empty).toBeNull();

    // URL userinfo and token query param stripped cleanly while keeping non-secret query params
    expect(report.value.command).toContain('https://api.example.com/run?page=2');
    expect(report.value.command).not.toContain('bot:p@ss@');
    expect(report.value.command).not.toContain('token=secret123');
    expect(report.value.command).toContain('ANTHROPIC_API_KEY=[REDACTED]');
  });

  it('strips URL token query params in every position while preserving safe params and fragments', () => {
    expect(redactSecrets('https://x.test/a?token=abc')).toBe('https://x.test/a');
    expect(redactSecrets('https://x.test/a?token=abc&keep=1')).toBe('https://x.test/a?keep=1');
    expect(redactSecrets('https://x.test/a?keep=1&api_key=xyz&secret=999')).toBe('https://x.test/a?keep=1');
    expect(redactSecrets('https://x.test/a?keep=1&password=abc#section')).toBe('https://x.test/a?keep=1#section');
    expect(redactSecrets('https://github.com/org/@scope/pkg')).toBe('https://github.com/org/@scope/pkg');
    expect(scanSecrets(redactSecrets('https://x.test/a?token=#weird'), 'url')).toEqual([]);
  });

  it('redacts keys of every provider the AI gateway reaches (ADR-0022), including header and JSON-field forms', () => {
    const hex = (n: number) => '0123456789abcdef'.repeat(8).slice(0, n);
    const secrets = {
      deepseek: `sk-${hex(32)}`,
      kimi: `sk-${'Ab3'.repeat(16)}`,
      openaiAdmin: `sk-admin-${'Zx9'.repeat(10)}`,
      elevenlabs: `sk_${hex(48)}`,
      googleOauth: `ya29.a0AfB_${'Qw8'.repeat(12)}`,
      googleRefresh: `1//0g${'Er5'.repeat(14)}`,
      legacyElevenlabs: hex(32),
      opaque: `opaque-${'Ty7'.repeat(6)}`,
    };
    const samples = [
      `deepseek failed with ${secrets.deepseek}`,
      `moonshot key ${secrets.kimi}`,
      `openai admin ${secrets.openaiAdmin}`,
      `tts error for ${secrets.elevenlabs}`,
      `gemini login token ${secrets.googleOauth} refresh ${secrets.googleRefresh}`,
      `curl -H 'xi-api-key: ${secrets.legacyElevenlabs}' https://api.elevenlabs.io/v1/voices`,
      `X-Goog-Api-Key: ${secrets.opaque}`,
      JSON.stringify({ apiKey: secrets.legacyElevenlabs, client_secret: secrets.opaque, page: 2 }),
    ];
    const redacted = samples.map((sample) => redactSecrets(sample));
    for (const value of Object.values(secrets)) {
      expect(redacted.filter((out) => out.includes(value)), value).toEqual([]);
    }
    // Names and non-secret fields stay readable.
    expect(redacted[5]).toContain("xi-api-key: [REDACTED]' https://api.elevenlabs.io/v1/voices");
    expect(JSON.parse(redacted[7] as string)).toEqual({ apiKey: '[REDACTED]', client_secret: '[REDACTED]', page: 2 });
    expect(redactSecrets(redacted)).toEqual(redacted);
  });

  it('is idempotent on already redacted documents', () => {
    const first = redactSecrets(samplesByPattern);
    const second = redactSecrets(first);
    expect(second).toEqual(first);
    expect(scanSecrets(second, 'idempotent')).toEqual([]);
  });
});
