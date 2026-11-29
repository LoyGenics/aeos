import { SECRET_PATTERNS } from '@aeos/contracts';
import type { RedactedKind } from './types.ts';

export const REDACTED_PLACEHOLDER = '[REDACTED]';
export const REDACTOR_VERSION = '@aeos/execution@0.1.0';

const PEM_BLOCK_PATTERN = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
const PEM_HEADER_PATTERN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g;
const URL_USERINFO_PATTERN = /([a-z][a-z0-9+.-]*:\/\/)[^\s/]+@/gi;
const URL_TOKEN_PARAM_PATTERN = /([?&])(?:access_token|token|api_key|apikey|key|password|secret)=[^&\s#]+/gi;
const URL_TOKEN_PARAM_FALLBACK_PATTERN = /([?&])(?:access_token|token|api_key|apikey|key|password|secret)=[^&\s]+/gi;
const BEARER_TOKEN_PATTERN = /\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi;
const CREDENTIAL_ASSIGNMENT_PATTERN =
  /(\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)\s*[=:]\s*)(?:"[^"\n$[<][^"\n]{3,}"|'[^'\n$[<][^'\n]{3,}'|['"]?[^\s'"$[<]{4,})/g;
const PASSWORD_ASSIGNMENT_PATTERN =
  /(\bpassword\s*[=:]\s*)(?:"[^"\n$[<][^"\n]{2,}"|'[^'\n$[<][^'\n]{2,}'|['"]?[^\s'"$[<]{3,})/gi;
/**
 * Provider API-key headers in any case (`xi-api-key: …`, `x-goog-api-key: …`, `x-api-key: …`):
 * keys without a recognisable prefix (e.g. legacy 32-hex ElevenLabs keys) appear this way in logs.
 */
const API_KEY_HEADER_PATTERN = /(\b(?:xi-api-key|x-goog-api-key|x-api-key|api-key)["']?\s*[:=]\s*["']?)(?!\[REDACTED\])[^\s"',}&#]{8,}/gi;
/** JSON or object fields that hold credentials (`"apiKey": "…"`, `client_secret: '…'`), whatever the value format. */
const CREDENTIAL_FIELD_PATTERN =
  /((?:["'])?\b(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret[_-]?key|private[_-]?key)(?:["'])?\s*[:=]\s*)(["'])(?!\[REDACTED\])[^"'\s]{8,}\2/gi;

const TOKEN_REPLACEMENTS: ReadonlyArray<{ name: string; kind: RedactedKind; pattern: RegExp }> = [
  { name: 'anthropic_api_key', kind: 'credential', pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}/g },
  { name: 'openai_api_key', kind: 'credential', pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g },
  { name: 'github_token', kind: 'credential', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/g },
  { name: 'slack_token', kind: 'credential', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'aws_access_key', kind: 'credential', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'jwt', kind: 'credential', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { name: 'aeos_api_token', kind: 'credential', pattern: /\baeos_[1-9A-HJ-NP-Za-km-z]{20,}/g },
  // Providers the AI gateway reaches (ADR-0022). Gemini API keys are Google API keys; a Gemini CLI
  // login holds Google OAuth tokens. DeepSeek (`sk-` + 32 hex) and Kimi/Moonshot (`sk-` + 48) keys
  // are matched by `openai_api_key`; ElevenLabs keys are `sk_` + hex.
  { name: 'google_api_key', kind: 'credential', pattern: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g },
  { name: 'google_oauth_access_token', kind: 'credential', pattern: /\bya29\.[0-9A-Za-z_-]{20,}/g },
  { name: 'google_oauth_refresh_token', kind: 'credential', pattern: /\b1\/\/0[0-9A-Za-z_-]{30,}/g },
  { name: 'elevenlabs_api_key', kind: 'credential', pattern: /\bsk_[0-9A-Za-z]{32,}(?![0-9A-Za-z_-])/g },
];

export interface RedactionReport<T> {
  value: T;
  redacted: boolean;
  matchedPatterns: string[];
  redactedKinds: RedactedKind[];
}

function cleanQueryDelimiters(input: string): string {
  return input
    .replace(/\?&+/g, '?')
    .replace(/&{2,}/g, '&')
    .replace(/\?(?=$|\s|#)/g, '')
    .replace(/&(?=$|\s|#)/g, '');
}

function redactStringInternal(
  input: string,
  matchedPatterns: Set<string>,
  redactedKinds: Set<RedactedKind>,
): string {
  let out = input;

  // 1. Private key blocks and headers.
  if (PEM_BLOCK_PATTERN.test(out)) {
    PEM_BLOCK_PATTERN.lastIndex = 0;
    out = out.replace(PEM_BLOCK_PATTERN, REDACTED_PLACEHOLDER);
    matchedPatterns.add('private_key');
    redactedKinds.add('secret');
  }
  PEM_BLOCK_PATTERN.lastIndex = 0;
  if (PEM_HEADER_PATTERN.test(out)) {
    PEM_HEADER_PATTERN.lastIndex = 0;
    out = out.replace(PEM_HEADER_PATTERN, REDACTED_PLACEHOLDER);
    matchedPatterns.add('private_key');
    redactedKinds.add('secret');
  }
  PEM_HEADER_PATTERN.lastIndex = 0;

  // 2. Strip URL userinfo (protocol://user:pass@host -> protocol://host).
  if (URL_USERINFO_PATTERN.test(out)) {
    URL_USERINFO_PATTERN.lastIndex = 0;
    out = out.replace(URL_USERINFO_PATTERN, '$1');
    matchedPatterns.add('url_userinfo');
    redactedKinds.add('credential');
  }
  URL_USERINFO_PATTERN.lastIndex = 0;

  // 3. Strip URL token query parameters before assignment redaction so values are removed cleanly.
  if (URL_TOKEN_PARAM_PATTERN.test(out)) {
    URL_TOKEN_PARAM_PATTERN.lastIndex = 0;
    out = out.replace(URL_TOKEN_PARAM_PATTERN, (_match, sep: string) => (sep === '?' ? '?' : ''));
    out = cleanQueryDelimiters(out);
    matchedPatterns.add('url_token_parameter');
    redactedKinds.add('credential');
  }
  URL_TOKEN_PARAM_PATTERN.lastIndex = 0;
  if (URL_TOKEN_PARAM_FALLBACK_PATTERN.test(out)) {
    URL_TOKEN_PARAM_FALLBACK_PATTERN.lastIndex = 0;
    out = out.replace(URL_TOKEN_PARAM_FALLBACK_PATTERN, (_match, sep: string) => (sep === '?' ? '?' : ''));
    out = cleanQueryDelimiters(out);
    matchedPatterns.add('url_token_parameter');
    redactedKinds.add('credential');
  }
  URL_TOKEN_PARAM_FALLBACK_PATTERN.lastIndex = 0;

  // 4. Known API keys / tokens / JWTs.
  for (const { name, kind, pattern } of TOKEN_REPLACEMENTS) {
    if (pattern.test(out)) {
      pattern.lastIndex = 0;
      out = out.replace(pattern, REDACTED_PLACEHOLDER);
      matchedPatterns.add(name);
      redactedKinds.add(kind);
    }
    pattern.lastIndex = 0;
  }

  // 5. Bearer headers.
  if (BEARER_TOKEN_PATTERN.test(out)) {
    BEARER_TOKEN_PATTERN.lastIndex = 0;
    out = out.replace(BEARER_TOKEN_PATTERN, `$1${REDACTED_PLACEHOLDER}`);
    matchedPatterns.add('bearer_token');
    redactedKinds.add('credential');
  }
  BEARER_TOKEN_PATTERN.lastIndex = 0;

  // 6. Provider API-key headers and credential-named fields (preserve the name, redact the value).
  if (API_KEY_HEADER_PATTERN.test(out)) {
    API_KEY_HEADER_PATTERN.lastIndex = 0;
    out = out.replace(API_KEY_HEADER_PATTERN, `$1${REDACTED_PLACEHOLDER}`);
    matchedPatterns.add('api_key_header');
    redactedKinds.add('credential');
  }
  API_KEY_HEADER_PATTERN.lastIndex = 0;
  if (CREDENTIAL_FIELD_PATTERN.test(out)) {
    CREDENTIAL_FIELD_PATTERN.lastIndex = 0;
    out = out.replace(CREDENTIAL_FIELD_PATTERN, `$1$2${REDACTED_PLACEHOLDER}$2`);
    matchedPatterns.add('credential_field');
    redactedKinds.add('credential');
  }
  CREDENTIAL_FIELD_PATTERN.lastIndex = 0;

  // 7. Generic credential and password assignments (preserve key name, redact value).
  if (CREDENTIAL_ASSIGNMENT_PATTERN.test(out)) {
    CREDENTIAL_ASSIGNMENT_PATTERN.lastIndex = 0;
    out = out.replace(CREDENTIAL_ASSIGNMENT_PATTERN, `$1${REDACTED_PLACEHOLDER}`);
    matchedPatterns.add('credential_assignment');
    redactedKinds.add('secret');
  }
  CREDENTIAL_ASSIGNMENT_PATTERN.lastIndex = 0;

  if (PASSWORD_ASSIGNMENT_PATTERN.test(out)) {
    PASSWORD_ASSIGNMENT_PATTERN.lastIndex = 0;
    out = out.replace(PASSWORD_ASSIGNMENT_PATTERN, `$1${REDACTED_PLACEHOLDER}`);
    matchedPatterns.add('password_assignment');
    redactedKinds.add('secret');
  }
  PASSWORD_ASSIGNMENT_PATTERN.lastIndex = 0;

  // 8. Defense-in-depth pass against all authoritative SECRET_PATTERNS from @aeos/contracts.
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    for (const { name, pattern } of SECRET_PATTERNS) {
      if (!pattern.test(out)) continue;
      matchedPatterns.add(name);
      redactedKinds.add(name.includes('password') || name.includes('private_key') ? 'secret' : 'credential');
      const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
      const globalPattern = new RegExp(pattern.source, flags);
      const next =
        name === 'url_userinfo'
          ? out.replace(URL_USERINFO_PATTERN, '$1')
          : name === 'url_token_parameter'
            ? cleanQueryDelimiters(out.replace(globalPattern, ''))
            : out.replace(globalPattern, REDACTED_PLACEHOLDER);
      if (next !== out) {
        out = next;
        changed = true;
      }
    }
    if (!changed) break;
  }

  return out;
}

function redactRecursive(
  value: unknown,
  matchedPatterns: Set<string>,
  redactedKinds: Set<RedactedKind>,
): unknown {
  if (typeof value === 'string') {
    return redactStringInternal(value, matchedPatterns, redactedKinds);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactRecursive(item, matchedPatterns, redactedKinds));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, member] of Object.entries(value)) {
      const safeKey = SECRET_PATTERNS.some(({ pattern }) => pattern.test(key))
        ? redactStringInternal(key, matchedPatterns, redactedKinds)
        : key;
      out[safeKey] = redactRecursive(member, matchedPatterns, redactedKinds);
    }
    return out;
  }
  return value;
}

/**
 * Recursively redacts all 13 SECRET_PATTERNS from `@aeos/contracts` across
 * strings, arrays, and objects without mutating the input, preserving normal
 * object keys and returning an audit report of matched patterns and kinds.
 */
export function redactSecretsWithReport<T>(input: T): RedactionReport<T> {
  const matchedPatterns = new Set<string>();
  const redactedKinds = new Set<RedactedKind>();
  const value = redactRecursive(input, matchedPatterns, redactedKinds) as T;
  return {
    value,
    redacted: matchedPatterns.size > 0,
    matchedPatterns: [...matchedPatterns].sort(),
    redactedKinds: [...redactedKinds].sort(),
  };
}

/**
 * Recursively redacts all secrets matching `@aeos/contracts` `SECRET_PATTERNS`
 * so `scanSecrets(redactSecrets(doc), 'doc')` always returns `[]`.
 */
export function redactSecrets<T>(input: T): T {
  return redactSecretsWithReport(input).value;
}
