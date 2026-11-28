import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import type { ContextPacket } from './types.ts';

export class ContextAssemblyError extends Error {
  readonly problems: string[];

  constructor(message: string, problems: string[] = []) {
    const detail = problems.length > 0 ? `${message}:\n- ${problems.join('\n- ')}` : message;
    super(detail);
    this.name = 'ContextAssemblyError';
    this.problems = problems;
  }
}

const CONTEXT_PACKET_SCHEMA_REL = 'packages/contracts/schemas/context/context-packet.v1.schema.json';

function resolveContextPacketSchemaPath(): string {
  if (process.env['AEOS_REPO_ROOT']) {
    return resolve(process.env['AEOS_REPO_ROOT'], CONTEXT_PACKET_SCHEMA_REL);
  }
  return fileURLToPath(new URL('../../contracts/schemas/context/context-packet.v1.schema.json', import.meta.url));
}

let cachedValidator: ValidateFunction | null = null;

function getValidator(): ValidateFunction {
  if (!cachedValidator) {
    const ajv = new Ajv2020({ allErrors: true, strict: true });
    addFormatsModule.default(ajv);
    const schema = JSON.parse(readFileSync(resolveContextPacketSchemaPath(), 'utf8')) as object;
    cachedValidator = ajv.compile(schema);
  }
  return cachedValidator;
}

function formatErrors(errors: ErrorObject[] | null | undefined): string[] {
  return (errors ?? []).map((err) => `${err.instancePath || '/'} ${err.message ?? 'is invalid'}`);
}

/** Validates an arbitrary document against `context-packet.v1.schema.json` in Ajv 2020-12 strict mode. */
export function validateContextPacket(document: unknown): string[] {
  const validate = getValidator();
  return validate(document) ? [] : formatErrors(validate.errors);
}

/** Asserts that a ContextPacket conforms to `context-packet.v1.schema.json`, throwing ContextAssemblyError if invalid. */
export function assertValidContextPacket(packet: unknown): asserts packet is ContextPacket {
  const problems = validateContextPacket(packet);
  if (problems.length > 0) {
    throw new ContextAssemblyError('Invalid context-packet.v1', problems);
  }
}

/** Estimates token count from UTF-8 byte length (`Math.ceil(bytes / 4)`). */
export function estimateTokens(content: string): number {
  const bytes = Buffer.byteLength(content, 'utf8');
  return Math.ceil(bytes / 4);
}

/** Formats a Date as a canonical UTC second timestamp (`YYYY-MM-DDTHH:MM:SSZ`). */
export function toUtcSecondTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
