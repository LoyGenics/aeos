import type { ExperienceEpisode, PredictionTarget, RiskLevel } from './types.ts';

/**
 * Deterministic distillation of candidate lessons from one episode's real
 * outcome (ADR-0012 §8, ADR-0019). Every statement is built from recorded
 * facts — paired before/after runs, QA verdicts, the git diff and the sealed
 * prediction — never from model text. All candidates are `hypothesis`: a single
 * episode does not establish a reusable lesson; evaluation, verification and
 * promotion happen in the lesson lifecycle (core-api), by people, never here.
 */

export type CandidateLesson = ExperienceEpisode['candidate_lessons'][number];

export interface DistillComparison {
  /** Command as recorded in the paired runs. */
  command: string;
  outcome: 'recovered' | 'regressed' | 'persistent_failure' | 'stable_pass';
  baseExitCode: number;
  headExitCode: number;
  evidenceIds: string[];
  relationIds: string[];
}

export interface DistillationInput {
  repositoryRef: string;
  baseRevision: string;
  headRevision: string;
  problemStatement: string;
  technologies: ReadonlyArray<{ name: string; version: string | null }>;
  governingRisk: RiskLevel;
  verdict: 'accepted' | 'rework_required' | 'rejected';
  changedFiles: ReadonlyArray<string>;
  criteria: ReadonlyArray<{ acId: string; status: 'pass' | 'fail' | 'not_verified' }>;
  comparisons: ReadonlyArray<DistillComparison>;
  /** Independent QA command evidence (to cite the failing or passing run). */
  qaEvidence: ReadonlyArray<{ id: string; command: string; exitCode: number }>;
  diffEvidenceId: string;
  /** The sealed pre-action prediction, when one was receipted. */
  prediction: { targets: ReadonlyArray<PredictionTarget>; unpredictedRegressions: number } | null;
}

const MAX_LIST = 5;
const short = (revision: string) => revision.slice(0, 7);
const list = (items: ReadonlyArray<string>) =>
  items.length === 0 ? 'no files' : items.length <= MAX_LIST ? items.join(', ') : `${items.slice(0, MAX_LIST).join(', ')} and ${items.length - MAX_LIST} more`;
const quoted = (commands: ReadonlyArray<string>) => list(commands.map((command) => `"${command}"`));
const normalizePath = (path: string) => path.replace(/^\.\//, '');
const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

function contextOf(input: DistillationInput): string {
  const technologies = input.technologies.map((t) => (t.version ? `${t.name} ${t.version}` : t.name));
  return clip(
    `Work order problem: ${input.problemStatement} Repository ${input.repositoryRef} at ${short(input.baseRevision)}; governing risk ${input.governingRisk}; technologies: ${technologies.length > 0 ? technologies.join(', ') : 'none detected'}.`,
    1000,
  );
}

function criteriaSummary(input: DistillationInput): string {
  const passed = input.criteria.filter((c) => c.status === 'pass').length;
  return `${passed} of ${input.criteria.length} acceptance criteria passed independent QA (verdict ${input.verdict})`;
}

function qaEvidenceFor(input: DistillationInput, commands: ReadonlyArray<string>): string[] {
  return input.qaEvidence.filter((item) => commands.includes(item.command)).map((item) => item.id);
}

const unique = (values: ReadonlyArray<string>) => [...new Set(values)];
const technologies = (input: DistillationInput) => unique(input.technologies.map((t) => t.name)).map((name) => ({ name }));
const SINGLE_EPISODE = 'Derived from a single episode; not yet evaluated on held-out work orders.';

function recoveredLesson(input: DistillationInput, comparisons: DistillComparison[]): Omit<CandidateLesson, 'id'> {
  const commands = comparisons.map((c) => c.command);
  const files = list(input.changedFiles);
  const uncertainty = 'Paired runs show that the whole patch made the commands pass on this repository; they do not show which edit was necessary or that the approach transfers to other code.';
  return {
    status: 'candidate',
    statement: clip(`In ${input.repositoryRef}, changing ${files} made ${quoted(commands)} pass (failing at ${short(input.baseRevision)}, passing at ${short(input.headRevision)}); ${criteriaSummary(input)}.`, 1000),
    mechanism: clip(`Before/after runs at two revisions that differ only by the engineer patch to ${files}: ${comparisons.map((c) => `"${c.command}" exited ${c.baseExitCode} before and ${c.headExitCode} after`).join('; ')}. The patch changed behaviour these commands exercise.`, 2000),
    evidence_level: 'hypothesis',
    supporting_relations: unique(comparisons.flatMap((c) => c.relationIds)),
    applicability: {
      technologies: technologies(input),
      conditions: [`repository ${input.repositoryRef}`, `the change touches ${files}`, `verified by ${quoted(commands)}`],
      not_applicable_when: [`${files} changed substantially after revision ${short(input.headRevision)}`, 'the failure has a different root cause than the code these files implement'],
    },
    limitations: [SINGLE_EPISODE, uncertainty],
    context: contextOf(input),
    consequence: `${quoted(commands)} pass after the change; ${criteriaSummary(input)}.`,
    uncertainty,
    evidence_refs: unique([...comparisons.flatMap((c) => c.evidenceIds), ...qaEvidenceFor(input, commands), input.diffEvidenceId]),
  };
}

function regressionLesson(input: DistillationInput, comparisons: DistillComparison[]): Omit<CandidateLesson, 'id'> {
  const commands = comparisons.map((c) => c.command);
  const files = list(input.changedFiles);
  const uncertainty = 'Observation only: no patch reversal isolated which edit broke the commands, so the cause is a hypothesis.';
  return {
    status: 'candidate',
    statement: clip(`In ${input.repositoryRef}, a change to ${files} was followed by ${quoted(commands)} failing (passing at ${short(input.baseRevision)}, failing at ${short(input.headRevision)}); independent QA verdict ${input.verdict}.`, 1000),
    mechanism: clip(`Paired before/after runs: ${comparisons.map((c) => `"${c.command}" exited ${c.baseExitCode} before and ${c.headExitCode} after`).join('; ')}. Behaviour these commands check depends on code the change touched (${files}).`, 2000),
    evidence_level: 'hypothesis',
    supporting_relations: unique(comparisons.flatMap((c) => c.relationIds)),
    applicability: {
      technologies: technologies(input),
      conditions: [`repository ${input.repositoryRef}`, `changes touching ${files}`, `run ${quoted(commands)} before submitting`],
      not_applicable_when: [`the code exercised by ${quoted(commands)} no longer depends on ${files}`],
    },
    limitations: [SINGLE_EPISODE, uncertainty],
    context: contextOf(input),
    consequence: `${quoted(commands)} regressed and the revision was not accepted; ${criteriaSummary(input)}.`,
    uncertainty,
    evidence_refs: unique([...comparisons.flatMap((c) => c.evidenceIds), ...qaEvidenceFor(input, commands), input.diffEvidenceId]),
  };
}

function persistentFailureLesson(input: DistillationInput, comparisons: DistillComparison[]): Omit<CandidateLesson, 'id'> {
  const commands = comparisons.map((c) => c.command);
  const uncertainty = 'The runs do not say whether the failure belongs to this work order and was not fixed, or is unrelated pre-existing breakage.';
  return {
    status: 'candidate',
    statement: clip(`In ${input.repositoryRef}, ${quoted(commands)} already failed at ${short(input.baseRevision)} before any change and still failed at ${short(input.headRevision)}; a QA rejection on these commands is not evidence of a regression introduced by the change.`, 1000),
    mechanism: clip(`The same commands failed on both revisions (${comparisons.map((c) => `"${c.command}" exited ${c.baseExitCode} before and ${c.headExitCode} after`).join('; ')}); a failure present before a change cannot have been introduced by it.`, 2000),
    evidence_level: 'hypothesis',
    supporting_relations: [],
    applicability: {
      technologies: technologies(input),
      conditions: [`repository ${input.repositoryRef}`, `QA or regression checks run ${quoted(commands)}`],
      not_applicable_when: [`${quoted(commands)} pass on the base revision`],
    },
    limitations: [SINGLE_EPISODE, uncertainty],
    context: contextOf(input),
    consequence: `Independent QA verdict ${input.verdict}; ${quoted(commands)} failed before and after the change.`,
    uncertainty,
    evidence_refs: unique([...comparisons.flatMap((c) => c.evidenceIds), ...qaEvidenceFor(input, commands)]),
  };
}

function nonDiscriminatingLesson(input: DistillationInput, comparisons: DistillComparison[]): Omit<CandidateLesson, 'id'> {
  const commands = comparisons.map((c) => c.command);
  const files = list(input.changedFiles);
  const uncertainty = 'The change may still be correct; the runs only show that these checks cannot tell the revisions apart.';
  return {
    status: 'candidate',
    statement: clip(`In ${input.repositoryRef}, the verification ${quoted(commands)} passed both before (${short(input.baseRevision)}) and after (${short(input.headRevision)}) the change to ${files}; passing them does not demonstrate the acceptance criteria were implemented.`, 1000),
    mechanism: clip(`Paired runs at the base and changed revisions both exited 0, so the checks do not exercise the behaviour the change introduced (${criteriaSummary(input)}).`, 2000),
    evidence_level: 'hypothesis',
    supporting_relations: [],
    applicability: {
      technologies: technologies(input),
      conditions: [`repository ${input.repositoryRef}`, `acceptance verified only by ${quoted(commands)}`],
      not_applicable_when: ['a check that fails without the change was added to the verification commands'],
    },
    limitations: [SINGLE_EPISODE, uncertainty],
    context: contextOf(input),
    consequence: `${criteriaSummary(input)} while the same checks already passed before the change.`,
    uncertainty,
    evidence_refs: unique([...comparisons.flatMap((c) => c.evidenceIds), ...qaEvidenceFor(input, commands)]),
  };
}

function predictionMissLesson(input: DistillationInput): Omit<CandidateLesson, 'id'> | null {
  if (!input.prediction) return null;
  const predicted = unique(input.prediction.targets.filter((t) => t.kind === 'file').map((t) => normalizePath(t.ref)));
  const changed = unique(input.changedFiles.map(normalizePath));
  const missed = changed.filter((file) => !predicted.includes(file));
  const unrealized = predicted.filter((file) => !changed.includes(file));
  const unpredicted = input.prediction.unpredictedRegressions;
  if (missed.length === 0 && unrealized.length === 0 && unpredicted === 0) return null;
  const parts = [
    missed.length > 0 ? `did not name ${list(missed)}, which the change touched` : '',
    unrealized.length > 0 ? `named ${list(unrealized)}, which the change did not touch` : '',
    unpredicted > 0 ? `did not anticipate ${unpredicted} regression(s)` : '',
  ].filter((part) => part.length > 0);
  const uncertainty = 'Prediction targets name files and modules at different granularity; a module-level target may cover files counted as missed here.';
  return {
    status: 'candidate',
    statement: clip(`The sealed impact prediction for this work in ${input.repositoryRef} ${parts.join('; ')}.`, 1000),
    mechanism: clip(`Sealed prediction file targets (${list(predicted)}) were compared with the files changed in the git diff (${list(changed)})${unpredicted > 0 ? ` and with the regressions found by paired runs (${unpredicted} unpredicted)` : ''}.`, 2000),
    evidence_level: 'hypothesis',
    supporting_relations: [],
    applicability: {
      technologies: technologies(input),
      conditions: [`repository ${input.repositoryRef}`, `impact predictions for changes around ${list(changed.length > 0 ? changed : predicted)}`],
      not_applicable_when: ['the prediction lists module-level targets that cover the changed files'],
    },
    limitations: [SINGLE_EPISODE, uncertainty],
    context: contextOf(input),
    consequence: `Prediction and outcome differed; ${criteriaSummary(input)}.`,
    uncertainty,
    evidence_refs: [input.diffEvidenceId],
  };
}

/** Candidate lessons (at most one per outcome kind), ids L-1, L-2… in a stable order. */
export function distillCandidateLessons(input: DistillationInput): CandidateLesson[] {
  const byOutcome = (outcome: DistillComparison['outcome']) => input.comparisons.filter((c) => c.outcome === outcome);
  const drafts: Array<Omit<CandidateLesson, 'id'>> = [];
  const regressed = byOutcome('regressed');
  const recovered = byOutcome('recovered');
  const persistent = byOutcome('persistent_failure');
  if (regressed.length > 0) drafts.push(regressionLesson(input, regressed));
  if (recovered.length > 0) drafts.push(recoveredLesson(input, recovered));
  if (persistent.length > 0) drafts.push(persistentFailureLesson(input, persistent));
  // Accepted on checks that never failed: the verification did not discriminate the change.
  const stable = byOutcome('stable_pass');
  if (input.verdict === 'accepted' && recovered.length === 0 && stable.length > 0) drafts.push(nonDiscriminatingLesson(input, stable));
  const miss = predictionMissLesson(input);
  if (miss) drafts.push(miss);
  return drafts.map((draft, index) => ({ id: `L-${index + 1}`, ...draft }));
}
