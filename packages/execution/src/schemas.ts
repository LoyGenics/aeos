import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import type {
  AgentRunRequest,
  AgentRunResult,
  ExecutionBackend,
  ExecutionMetadata,
  ExperienceEpisode,
  ImpactPrediction,
  RequirementsAnalysis,
  VerificationReport,
} from './types.ts';

/** Monorepo root (packages/execution/src -> ../../..). Override with AEOS_REPO_ROOT. */
export const repoRoot: string = process.env['AEOS_REPO_ROOT']
  ? resolve(process.env['AEOS_REPO_ROOT'])
  : fileURLToPath(new URL('../../../', import.meta.url));

export const contractsRoot: string = resolve(repoRoot, 'packages/contracts');

export const SCHEMAS = {
  executionBackend: 'execution/execution-backend.v1.schema.json',
  agentRunRequest: 'execution/agent-run-request.v1.schema.json',
  agentRunResult: 'execution/agent-run-result.v1.schema.json',
  impactPrediction: 'experience/impact-prediction.v1.schema.json',
  executionMetadata: 'experience/execution-metadata.v1.schema.json',
  experienceEpisode: 'experience/experience-episode.v1.schema.json',
  experienceLessonVersion: 'experience/experience-lesson-version.v1.schema.json',
  requirementsAnalysis: 'work/requirements-analysis.v1.schema.json',
  verificationReport: 'work/verification-report.v1.schema.json',
} as const;

export type SchemaKey = keyof typeof SCHEMAS;

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormatsModule.default(ajv);

const compiledCache = new Map<SchemaKey, ValidateFunction>();

export class SchemaValidationError extends Error {
  readonly schemaKey: SchemaKey;
  readonly errors: string[];

  constructor(schemaKey: SchemaKey, errors: string[]) {
    super(`Schema validation failed for ${SCHEMAS[schemaKey]}:\n- ${errors.join('\n- ')}`);
    this.name = 'SchemaValidationError';
    this.schemaKey = schemaKey;
    this.errors = errors;
  }
}

export function formatAjvErrors(errors: ErrorObject[] | null | undefined): string[] {
  return (errors ?? []).map((error) => `${error.instancePath || '/'} ${error.message ?? 'is invalid'}`);
}

/** Loads and compiles (once) a strict Ajv2020 validator from packages/contracts/schemas. */
export function getValidator(schemaKey: SchemaKey): ValidateFunction {
  let validate = compiledCache.get(schemaKey);
  if (!validate) {
    const schemaPath = resolve(contractsRoot, 'schemas', SCHEMAS[schemaKey]);
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as object;
    validate = ajv.compile(schema);
    compiledCache.set(schemaKey, validate);
  }
  return validate;
}

/** Returns a fresh copy of a contract JSON Schema document. */
export function loadContractSchema(schemaKey: SchemaKey): Record<string, unknown> {
  const schemaPath = resolve(contractsRoot, 'schemas', SCHEMAS[schemaKey]);
  return JSON.parse(readFileSync(schemaPath, 'utf8')) as Record<string, unknown>;
}

/** Returns validation error strings (empty array when valid). */
export function validateSchema(schemaKey: SchemaKey, document: unknown): string[] {
  const validate = getValidator(schemaKey);
  return validate(document) ? [] : formatAjvErrors(validate.errors);
}

/** Asserts that a document conforms to the named JSON Schema, throwing SchemaValidationError if not. */
export function assertValidSchema<T>(schemaKey: SchemaKey, document: unknown): asserts document is T {
  const errors = validateSchema(schemaKey, document);
  if (errors.length > 0) {
    throw new SchemaValidationError(schemaKey, errors);
  }
}

export function validateExecutionBackend(document: unknown): string[] {
  return validateSchema('executionBackend', document);
}

export function validateAgentRunRequest(document: unknown): string[] {
  return validateSchema('agentRunRequest', document);
}

export function validateAgentRunResult(document: unknown): string[] {
  return validateSchema('agentRunResult', document);
}

export function validateImpactPrediction(document: unknown): string[] {
  return validateSchema('impactPrediction', document);
}

export function validateExecutionMetadata(document: unknown): string[] {
  return validateSchema('executionMetadata', document);
}

export function validateExperienceEpisode(document: unknown): string[] {
  return validateSchema('experienceEpisode', document);
}

export function validateRequirementsAnalysis(document: unknown): string[] {
  return validateSchema('requirementsAnalysis', document);
}

export function validateVerificationReport(document: unknown): string[] {
  return validateSchema('verificationReport', document);
}

export function assertExecutionBackend(document: unknown): asserts document is ExecutionBackend {
  assertValidSchema<ExecutionBackend>('executionBackend', document);
}

export function assertAgentRunRequest(document: unknown): asserts document is AgentRunRequest {
  assertValidSchema<AgentRunRequest>('agentRunRequest', document);
}

export function assertAgentRunResult(document: unknown): asserts document is AgentRunResult {
  assertValidSchema<AgentRunResult>('agentRunResult', document);
}

export function assertImpactPrediction(document: unknown): asserts document is ImpactPrediction {
  assertValidSchema<ImpactPrediction>('impactPrediction', document);
}

export function assertExecutionMetadata(document: unknown): asserts document is ExecutionMetadata {
  assertValidSchema<ExecutionMetadata>('executionMetadata', document);
}

export function assertExperienceEpisode(document: unknown): asserts document is ExperienceEpisode {
  assertValidSchema<ExperienceEpisode>('experienceEpisode', document);
}

export function assertRequirementsAnalysis(document: unknown): asserts document is RequirementsAnalysis {
  assertValidSchema<RequirementsAnalysis>('requirementsAnalysis', document);
}

export function assertVerificationReport(document: unknown): asserts document is VerificationReport {
  assertValidSchema<VerificationReport>('verificationReport', document);
}
