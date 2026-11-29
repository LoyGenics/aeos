import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { contractsRoot } from './paths.ts';

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormatsModule.default(ajv);

const cache = new Map<string, ValidateFunction>();

/** Compiles (once) a JSON Schema from packages/contracts/schemas. */
export function validator(schemaPath: string): ValidateFunction {
  let validate = cache.get(schemaPath);
  if (!validate) {
    const schema = JSON.parse(readFileSync(resolve(contractsRoot, 'schemas', schemaPath), 'utf8')) as object;
    validate = ajv.compile(schema);
    cache.set(schemaPath, validate);
  }
  return validate;
}

export function formatErrors(errors: ErrorObject[] | null | undefined): string[] {
  return (errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`);
}

/** Returns validation messages (empty array when valid). */
export function check(schemaPath: string, document: unknown): string[] {
  const validate = validator(schemaPath);
  return validate(document) ? [] : formatErrors(validate.errors);
}

export const SCHEMAS = {
  registry: 'governance/standards-registry.v1.schema.json',
  skill: 'governance/skill.v1.schema.json',
  goldenPath: 'governance/golden-path.v1.schema.json',
  lock: 'governance/standards-lock.v1.schema.json',
  snapshot: 'governance/registry-snapshot.v1.schema.json',
  requirementsAnalysis: 'work/requirements-analysis.v1.schema.json',
  verificationReport: 'work/verification-report.v1.schema.json',
  impactPrediction: 'experience/impact-prediction.v1.schema.json',
} as const;
