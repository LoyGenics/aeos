import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { contractsRoot, formatAjvErrors } from '@aeos/execution';

/** Strict Ajv validators for the research contracts in packages/contracts/schemas/research. */

export const RESEARCH_SCHEMAS = {
  manifest: 'research/experiment-manifest.v1.schema.json',
  result: 'research/experiment-result.v1.schema.json',
} as const;

export type ResearchSchemaKey = keyof typeof RESEARCH_SCHEMAS;

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormatsModule.default(ajv);
const cache = new Map<ResearchSchemaKey, ValidateFunction>();

export class ResearchContractError extends Error {
  readonly errors: string[];

  constructor(key: ResearchSchemaKey, errors: string[]) {
    super(`${RESEARCH_SCHEMAS[key]} validation failed:\n- ${errors.slice(0, 20).join('\n- ')}`);
    this.name = 'ResearchContractError';
    this.errors = errors;
  }
}

function validator(key: ResearchSchemaKey): ValidateFunction {
  let validate = cache.get(key);
  if (!validate) {
    validate = ajv.compile(JSON.parse(readFileSync(resolve(contractsRoot, 'schemas', RESEARCH_SCHEMAS[key]), 'utf8')) as object);
    cache.set(key, validate);
  }
  return validate;
}

export function validateResearchDocument(key: ResearchSchemaKey, document: unknown): string[] {
  const validate = validator(key);
  return validate(document) ? [] : formatAjvErrors(validate.errors);
}

export function assertResearchDocument(key: ResearchSchemaKey, document: unknown): void {
  const errors = validateResearchDocument(key, document);
  if (errors.length > 0) throw new ResearchContractError(key, errors);
}
