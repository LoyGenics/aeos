import { createHash } from 'node:crypto';

/**
 * Canonical JSON used for registry digests: object keys sorted, no whitespace,
 * `undefined` members dropped. Restricted to integers and ASCII object keys so
 * that the Ruby implementation (core-api `Aeos::CanonicalJson`) produces
 * byte-identical output; both are tested against
 * packages/contracts/test-vectors/canonical-json.json.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new TypeError(`canonical JSON supports only safe integers, got ${value}`);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const members = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => {
        if (!/^[\x20-\x7e]*$/.test(key)) throw new TypeError(`canonical JSON requires printable ASCII keys, got ${JSON.stringify(key)}`);
        return `${JSON.stringify(key)}:${canonicalJson(record[key])}`;
      });
    return `{${members.join(',')}}`;
  }
  throw new TypeError(`canonical JSON cannot encode ${typeof value}`);
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** `sha256:<hex>` of the canonical JSON encoding. */
export function digestOf(value: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(value))}`;
}
