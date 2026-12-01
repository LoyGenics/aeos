import { digestOf } from '@aeos/contracts';
import { evaluateOutput, loadRegistry, type Registry } from '@aeos/standards';
import { redactSecrets } from './redactor.ts';
import type { SkillEvaluationRecord, SkillEvaluationSubject } from './types.ts';

/**
 * Skill evaluators on real outputs (ADR-0011, ADR-0030).
 *
 * `@aeos/standards` ships deterministic evaluators that grade a skill's
 * fixtures. Here the same evaluators grade the structured outputs a workflow
 * actually produced — the Business Analyst's requirements analysis, the sealed
 * impact prediction and the independent QA report — for every registry skill
 * whose manifest names that evaluator. The records are evidence for the skill
 * lifecycle and for the reviewer; they are advisory: a failing evaluation never
 * blocks the run, retries it or changes a verdict (skills are `candidate` until
 * people promote them on this evidence).
 */

export type SkillOutputEvaluator = (subject: SkillEvaluationSubject, output: unknown) => SkillEvaluationRecord[];

/** Evaluator id (skill.yaml `evaluation.evaluator`) for each structured output the workflow produces. */
export const EVALUATOR_FOR_SUBJECT: Readonly<Record<SkillEvaluationSubject, string>> = {
  requirements_analysis: 'requirements-analysis/v1',
  impact_prediction: 'impact-prediction/v1',
  verification_report: 'verification-report/v1',
};

const MAX_FINDINGS = 20;
const MAX_FINDING_CHARS = 300;

/**
 * A finding of at most 300 characters. Characters are Unicode code points, as JSON Schema
 * `maxLength` counts them: truncation never splits a surrogate pair (QA2-R3), and lone
 * surrogates already in the text become U+FFFD, so the record stays well-formed Unicode that
 * UTF-8 encoders and PostgreSQL jsonb accept.
 */
function finding(text: string): string {
  const clean = redactSecrets(text).toWellFormed().replace(/\s+/g, ' ').trim();
  const codePoints = Array.from(clean);
  return codePoints.length <= MAX_FINDING_CHARS ? clean : `${codePoints.slice(0, MAX_FINDING_CHARS - 1).join('')}…`;
}

/** Builds the evaluator over a loaded registry (the same registry the run's standards lock pins). */
export function createSkillOutputEvaluator(registry: Registry): SkillOutputEvaluator {
  const digests = new Map(registry.snapshot.items.filter((item) => item.type === 'skill').map((item) => [item.key, item.digest]));
  return (subject, output) => {
    const evaluator = EVALUATOR_FOR_SUBJECT[subject];
    const skills = registry.skills.filter((skill) => skill.manifest.evaluation.evaluator === evaluator);
    if (skills.length === 0) return [];
    const result = evaluateOutput(evaluator, output);
    const findings = result.findings.slice(0, MAX_FINDINGS).map(finding).filter((f) => f.length > 0);
    const passed = result.passed && findings.length === 0;
    const subjectDigest = digestOf(output as Record<string, unknown>);
    return skills.map((skill) => ({
      skill_key: skill.manifest.key,
      skill_version: skill.manifest.version,
      skill_digest: digests.get(skill.manifest.key) as string,
      skill_status: skill.manifest.status,
      evaluator,
      subject,
      subject_digest: subjectDigest,
      verdict: passed ? 'pass' : 'fail',
      findings: passed ? [] : findings.length > 0 ? findings : ['evaluator reported a failure without findings'],
      effect: 'advisory',
    }));
  };
}

/** Loads the registry at `registryRoot` (defaults to this repository) and builds the evaluator. */
export function loadSkillOutputEvaluator(registryRoot?: string): SkillOutputEvaluator {
  return createSkillOutputEvaluator(loadRegistry(registryRoot));
}

/** Digest of the standards registry at `registryRoot` (what core-api records as a run's `standards_lock_digest`). */
export function standardsRegistryDigest(registryRoot?: string): string {
  return loadRegistry(registryRoot).digest;
}
