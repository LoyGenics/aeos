import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkPrediction } from '@aeos/contracts';
import { check, SCHEMAS } from './schemas.ts';
import type { Skill } from './types.ts';

/**
 * Deterministic evaluators for skill outputs (master prompt §8.3: a skill is
 * not mastered by reading documentation — it needs task-based evidence).
 * The same evaluators grade the skill's evaluation cases (proving the checker
 * itself is correct) and, from Milestone 4, real agent outputs, which become
 * the evidence required for a skill to be promoted to `verified`.
 */
export interface Evaluation {
  passed: boolean;
  findings: string[];
}

type Evaluator = (output: unknown) => Evaluation;

// Words that make an acceptance criterion unverifiable unless quantified.
const VAGUE_TERMS = ['fast', 'quick', 'user-friendly', 'user friendly', 'intuitive', 'robust', 'seamless', 'as appropriate', 'as needed', 'etc', 'easy', 'simple', 'efficient'];

interface RequirementsAnalysis {
  requirements: { id: string; priority: string }[];
  acceptance_criteria: { id: string; statement: string; requirement_ids: string[] }[];
  open_questions: { question: string; blocking: boolean; answer?: string | null }[];
}

interface VerificationReport {
  author: string;
  reviewer: string;
  verdict: 'accepted' | 'rework_required' | 'rejected';
  criteria: { ac_id: string; status: string; evidence: { kind: string; exit_code?: number; artifact_path?: string }[] }[];
  findings: { ac_id: string }[];
}

interface ImpactPrediction {
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  predicted_effects: { id: string; likelihood: string; evidence_refs: unknown[] }[];
  invariants_at_risk: { id: string }[];
  existing_tests: { ref: string; covers: string[] }[];
  missing_tests: { description: string; would_detect: string[] }[];
  seal: { algorithm: string; digest: string };
}

export const EVALUATORS: Record<string, Evaluator> = {
  'requirements-analysis/v1': (output) => {
    const findings = check(SCHEMAS.requirementsAnalysis, output).map((e) => `schema: ${e}`);
    if (findings.length > 0) return { passed: false, findings };
    const doc = output as RequirementsAnalysis;
    const ids = new Set(doc.requirements.map((r) => r.id));
    const covered = new Set(doc.acceptance_criteria.flatMap((ac) => ac.requirement_ids));
    for (const req of doc.requirements) {
      if (req.priority === 'must' && !covered.has(req.id)) findings.push(`${req.id} (must) has no acceptance criterion`);
    }
    for (const ac of doc.acceptance_criteria) {
      for (const ref of ac.requirement_ids) if (!ids.has(ref)) findings.push(`${ac.id} references unknown requirement ${ref}`);
      const vague = VAGUE_TERMS.filter((term) => new RegExp(`\\b${term.replace(/[-\s]/g, '[-\\s]')}\\b`, 'i').test(ac.statement));
      if (vague.length > 0) findings.push(`${ac.id} uses unmeasurable wording: ${vague.join(', ')}`);
    }
    for (const q of doc.open_questions) {
      if (q.blocking && !q.answer) findings.push(`blocking question unanswered: ${q.question}`);
    }
    return { passed: findings.length === 0, findings };
  },

  'impact-prediction/v1': (output) => {
    const findings = check(SCHEMAS.impactPrediction, output).map((e) => `schema: ${e}`);
    if (findings.length > 0) return { passed: false, findings };
    const prediction = output as ImpactPrediction;

    // Contract validity (seal, references, secrets) — the shared reference
    // invariants from @aeos/contracts, identical for every producer.
    findings.push(...checkPrediction(prediction as unknown as Record<string, unknown>).map((p) => `${p.code}: ${p.message}`));

    // Quality rubric for this skill (stricter than contract validity): claims
    // that are likely must cite evidence, and above low risk every predicted
    // effect needs an existing or planned test.
    for (const effect of prediction.predicted_effects) {
      if (effect.likelihood === 'high' && effect.evidence_refs.length === 0) findings.push(`rubric: ${effect.id} is high likelihood but cites no evidence`);
    }
    if (prediction.risk_level !== 'low') {
      const tested = new Set([...prediction.existing_tests.flatMap((t) => t.covers), ...prediction.missing_tests.flatMap((t) => t.would_detect)]);
      for (const effect of prediction.predicted_effects) {
        if (!tested.has(effect.id)) findings.push(`rubric: ${effect.id} has neither an existing nor a planned test (${prediction.risk_level} risk)`);
      }
    }
    return { passed: findings.length === 0, findings };
  },

  'verification-report/v1': (output) => {
    const findings = check(SCHEMAS.verificationReport, output).map((e) => `schema: ${e}`);
    if (findings.length > 0) return { passed: false, findings };
    const report = output as VerificationReport;
    if (report.author === report.reviewer) findings.push('reviewer must not be the author of the work');
    const withFindings = new Set(report.findings.map((f) => f.ac_id));
    for (const criterion of report.criteria) {
      if (criterion.status === 'pass') {
        const executed = criterion.evidence.some(
          (e) => (e.kind === 'command' && e.exit_code === 0) || (e.kind === 'artifact' && Boolean(e.artifact_path)),
        );
        if (!executed) findings.push(`${criterion.ac_id} marked pass without executed evidence`);
      } else if (!withFindings.has(criterion.ac_id)) {
        findings.push(`${criterion.ac_id} is ${criterion.status} but has no finding`);
      }
    }
    if (report.verdict === 'accepted' && report.criteria.some((c) => c.status !== 'pass')) {
      findings.push('verdict accepted while some criteria did not pass');
    }
    return { passed: findings.length === 0, findings };
  },
};

export interface CaseResult {
  id: string;
  expected: 'pass' | 'fail';
  actual: 'pass' | 'fail';
  correct: boolean;
  findings: string[];
}

/** Runs a skill's evaluation cases and reports whether the evaluator classifies each as expected. */
export function evaluateSkillCases(skill: Skill): CaseResult[] {
  const evaluator = EVALUATORS[skill.manifest.evaluation.evaluator];
  if (!evaluator) throw new Error(`skill ${skill.manifest.key}: unknown evaluator ${skill.manifest.evaluation.evaluator}`);
  return skill.manifest.evaluation.cases.map((testCase) => {
    const input: unknown = JSON.parse(readFileSync(join(skill.dir, testCase.input), 'utf8'));
    const result = evaluator(input);
    const actual = result.passed ? 'pass' : 'fail';
    return { id: testCase.id, expected: testCase.expected, actual, correct: actual === testCase.expected, findings: result.findings };
  });
}

export function evaluateOutput(evaluatorId: string, output: unknown): Evaluation {
  const evaluator = EVALUATORS[evaluatorId];
  if (!evaluator) throw new Error(`unknown evaluator ${evaluatorId}`);
  return evaluator(output);
}
