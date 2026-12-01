import { digestOf } from './canonical.ts';
import { checkConsequenceChains, type ChainCode } from './consequence.ts';

/**
 * Reference implementation of the cross-record invariants of the experience
 * contracts (ADR-0012). JSON Schema checks shapes and per-object rules; these
 * checks cover what a schema cannot: prediction timing, seals, independent
 * verification, tenant consistency, reference resolution, causal-evidence
 * strength and secret scanning.
 *
 * Every producer and store (runner, core-api, research harness) must enforce
 * the same rules. Codes are stable; examples/invariant-violations/ holds one
 * fixture per code with the expected result, so other implementations (the
 * Ruby port due in Milestone 3) can be tested against the same cases.
 *
 * All functions assume the documents already validate against their schemas.
 */

export interface InvariantProblem {
  code: InvariantCode;
  message: string;
}

export type InvariantCode =
  | 'secret.detected'
  | 'ids.duplicate'
  | 'prediction.seal_mismatch'
  | 'prediction.dangling_reference'
  | 'prediction.not_found'
  | 'prediction.digest_mismatch'
  | 'prediction.recorded_at_mismatch'
  | 'prediction.late'
  | 'prediction.received_late'
  | 'prediction.execution_not_in_episode'
  | 'prediction.risk_below_governing'
  | 'metadata.ended_before_started'
  | 'metadata.not_found'
  | 'metadata.digest_mismatch'
  | 'metadata.unfinished'
  | 'metadata.agent_mismatch'
  | 'tenant.mismatch'
  | 'episode.seal_mismatch'
  | 'episode.recorded_before_last_step'
  | 'timeline.out_of_order'
  | 'reference.unknown_evidence'
  | 'reference.unknown_step'
  | 'reference.unknown_regression'
  | 'reference.unknown_relation'
  | 'reference.unknown_execution'
  | 'reference.unknown_prediction_node'
  | 'evidence.captured_after_recording'
  | 'evidence.captured_before_step'
  | 'evidence.paired_runs_invalid'
  | 'causal.weak_evidence'
  | 'causal.agent_assertion_without_tool_evidence'
  | 'causal.external_evidence'
  | 'lesson.overstated'
  | 'experience.applied_mismatch'
  | 'assessment.regression_unaccounted'
  | 'regression.resolved_without_resolution'
  | 'outcome.open_regressions'
  | 'verification.verifier_not_reviewer'
  | 'verification.self_verified'
  | 'verification.missing_result'
  | 'verification.pass_without_verifier_evidence'
  | 'verification.failed_criteria_accepted'
  | ChainCode;

// Loose JSON shapes: documents are schema-validated before these checks run.
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const STRONG_CAUSAL_EVIDENCE: ReadonlySet<string> = new Set(['reproduction', 'patch_reversal', 'baseline_comparison', 'before_after_test']);
const RISK_ORDER = ['low', 'medium', 'high', 'critical'];

/**
 * Gitleaks-style patterns for credentials that must never be captured. A match
 * anywhere in a document is a violation; producers redact before recording
 * (e.g. `ANTHROPIC_API_KEY=[REDACTED]`).
 */
export const SECRET_PATTERNS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: 'anthropic_api_key', pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}/ },
  { name: 'openai_api_key', pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/ },
  { name: 'github_token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/ },
  { name: 'slack_token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'aws_access_key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  { name: 'bearer_token', pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/i },
  { name: 'private_key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'url_userinfo', pattern: /[a-z][a-z0-9+.-]*:\/\/[^/\s@]+@/i },
  { name: 'url_token_parameter', pattern: /[?&](?:access_token|token|api_key|apikey|key|password|secret)=[^&\s]+/i },
  { name: 'credential_assignment', pattern: /\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)\s*[=:]\s*['"]?[^\s'"$[<]{4,}/ },
  { name: 'password_assignment', pattern: /\bpassword\s*[=:]\s*['"]?[^\s'"$[<]{3,}/i },
  { name: 'aeos_api_token', pattern: /\baeos_[1-9A-HJ-NP-Za-km-z]{20,}/ },
];

/** Reports every string value (and object key) that looks like a credential, with its JSON pointer. */
export function scanSecrets(document: unknown, label: string): InvariantProblem[] {
  const problems: InvariantProblem[] = [];
  const visit = (value: unknown, pointer: string) => {
    if (typeof value === 'string') {
      for (const { name, pattern } of SECRET_PATTERNS) {
        if (pattern.test(value)) problems.push({ code: 'secret.detected', message: `${label}${pointer || '/'} looks like a ${name}` });
      }
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${pointer}/${index}`));
    } else if (value && typeof value === 'object') {
      for (const [key, member] of Object.entries(value)) {
        visit(key, `${pointer}/${key}#key`);
        visit(member, `${pointer}/${key}`);
      }
    }
  };
  visit(document, '');
  return problems;
}

export function sealDigest(document: Json): string {
  const { seal: _seal, ...body } = document; // eslint-disable-line @typescript-eslint/no-unused-vars
  return digestOf(body);
}

const duplicateIds = (label: string, ids: string[]): InvariantProblem[] =>
  [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))].map((id) => ({ code: 'ids.duplicate' as const, message: `${label} id ${id} is used more than once` }));

const time = (iso: string) => Date.parse(iso);

// ---------------------------------------------------------------- predictions

export function checkPrediction(prediction: Json): InvariantProblem[] {
  const problems: InvariantProblem[] = [];
  if (prediction.seal.digest !== sealDigest(prediction)) {
    problems.push({ code: 'prediction.seal_mismatch', message: `prediction ${prediction.id} does not match its seal (edited after sealing)` });
  }
  const effectIds = prediction.predicted_effects.map((e: Json) => e.id);
  const invariantIds = prediction.invariants_at_risk.map((i: Json) => i.id);
  problems.push(...duplicateIds('predicted effect', effectIds), ...duplicateIds('invariant', invariantIds));
  const known = new Set([...effectIds, ...invariantIds]);
  for (const test of prediction.existing_tests) {
    for (const id of test.covers) if (!known.has(id)) problems.push({ code: 'prediction.dangling_reference', message: `existing test ${test.ref} covers unknown ${id}` });
  }
  for (const test of prediction.missing_tests) {
    for (const id of test.would_detect) if (!known.has(id)) problems.push({ code: 'prediction.dangling_reference', message: `missing test "${test.description}" would detect unknown ${id}` });
  }
  problems.push(...scanSecrets(prediction, `prediction ${prediction.id}`));
  return problems;
}

// ----------------------------------------------------------------- metadata

export function checkExecutionMetadata(metadata: Json): InvariantProblem[] {
  const problems: InvariantProblem[] = [];
  if (metadata.ended_at !== null && time(metadata.ended_at) < time(metadata.started_at)) {
    problems.push({ code: 'metadata.ended_before_started', message: `execution ${metadata.execution_id} ends before it starts` });
  }
  problems.push(...duplicateIds('experience ref', metadata.harness.experience_refs.map((r: Json) => `${r.kind}:${r.id}@${r.version}`)));
  problems.push(...scanSecrets(metadata, `execution metadata ${metadata.execution_id}`));
  return problems;
}

// ------------------------------------------------------------------ episodes

export interface EpisodeContext {
  /** Sealed prediction records referenced by the episode (loaded from the store by execution id). */
  predictions: Json[];
  /** Execution metadata records referenced by the episode. */
  metadata: Json[];
}

function sameTenant(a: Json, b: Json): boolean {
  if (a.enterprise_id !== b.enterprise_id) return false;
  for (const key of ['company_id', 'company_key', 'work_order_id']) {
    if (a[key] != null && b[key] != null && a[key] !== b[key]) return false;
  }
  return true;
}

export function checkEpisode(episode: Json, context: EpisodeContext): InvariantProblem[] {
  const problems: InvariantProblem[] = [];
  const add = (code: InvariantCode, message: string) => problems.push({ code, message });

  if (episode.seal.digest !== sealDigest(episode)) add('episode.seal_mismatch', `episode ${episode.id}@${episode.provenance.version} does not match its seal`);

  // Identifiers ------------------------------------------------------------
  const ids = (list: Json[], key = 'id') => list.map((item) => item[key]);
  problems.push(
    ...duplicateIds('step', ids(episode.timeline)),
    ...duplicateIds('evidence', ids(episode.evidence)),
    ...duplicateIds('relation', ids(episode.relations)),
    ...duplicateIds('regression', ids(episode.regressions)),
    ...duplicateIds('lesson', ids(episode.candidate_lessons)),
    ...duplicateIds('assessment', ids(episode.prediction_assessments)),
    ...duplicateIds('agent', ids(episode.agents, 'handle')),
    ...duplicateIds('execution', ids(episode.executions, 'execution_id')),
  );

  const steps = new Map<string, Json>(episode.timeline.map((s: Json) => [s.id, s]));
  const evidence = new Map<string, Json>(episode.evidence.map((e: Json) => [e.id, e]));
  const relations = new Map<string, Json>(episode.relations.map((r: Json) => [r.id, r]));
  const regressions = new Map<string, Json>(episode.regressions.map((r: Json) => [r.id, r]));
  const executions = new Map<string, Json>(episode.executions.map((e: Json) => [e.execution_id, e]));
  const predictionsById = new Map<string, Json>(context.predictions.map((p: Json) => [p.id, p]));
  const changeSteps = episode.timeline.filter((s: Json) => s.kind === 'action' || s.kind === 'repair');
  const firstChange = changeSteps.map((s: Json) => time(s.at)).sort((a: number, b: number) => a - b)[0];

  // Chronology -------------------------------------------------------------
  const times = episode.timeline.map((s: Json) => time(s.at));
  if (times.some((t: number, i: number) => i > 0 && t < (times[i - 1] as number))) add('timeline.out_of_order', 'timeline steps are not in chronological order');
  if (times.length > 0 && time(episode.recorded_at) < Math.max(...times)) add('episode.recorded_before_last_step', 'episode recorded_at precedes its last step');

  // Executions and metadata ------------------------------------------------
  for (const ref of episode.executions) {
    const metadata = context.metadata.find((m: Json) => m.execution_id === ref.execution_id);
    if (!metadata) {
      add('metadata.not_found', `execution metadata ${ref.execution_id} not provided`);
      continue;
    }
    if (digestOf(metadata) !== ref.metadata_digest) add('metadata.digest_mismatch', `execution ${ref.execution_id} metadata does not match its pinned digest`);
    if (metadata.ended_at === null) add('metadata.unfinished', `execution ${ref.execution_id} is referenced before it finished (ended_at null)`);
    if (metadata.scope.agent_handle !== ref.agent_handle) add('metadata.agent_mismatch', `execution ${ref.execution_id} belongs to ${metadata.scope.agent_handle}, not ${ref.agent_handle}`);
    if (!sameTenant(metadata.scope, episode.scope)) add('tenant.mismatch', `execution ${ref.execution_id} metadata belongs to another tenant scope`);
  }

  // Predictions (trust anchor from Milestone 3: control-plane received_at) --
  for (const ref of episode.predictions) {
    const prediction = predictionsById.get(ref.prediction_id);
    if (!prediction) {
      add('prediction.not_found', `prediction ${ref.prediction_id} not provided`);
      continue;
    }
    if (ref.digest !== prediction.seal.digest || ref.digest !== sealDigest(prediction)) add('prediction.digest_mismatch', `prediction ${ref.prediction_id} does not match the referenced digest`);
    if (ref.recorded_at !== prediction.recorded_at) add('prediction.recorded_at_mismatch', `prediction ${ref.prediction_id} reference says ${ref.recorded_at}, the record says ${prediction.recorded_at}`);
    if (firstChange !== undefined && time(prediction.recorded_at) >= firstChange) add('prediction.late', `prediction ${ref.prediction_id} was recorded after the first change`);
    if (ref.received_at !== null && (time(ref.received_at) < time(prediction.recorded_at) || (firstChange !== undefined && time(ref.received_at) >= firstChange))) {
      add('prediction.received_late', `prediction ${ref.prediction_id} was received after the first change (or before it was recorded)`);
    }
    if (!executions.has(prediction.scope.execution_id)) add('prediction.execution_not_in_episode', `prediction ${ref.prediction_id} belongs to execution ${prediction.scope.execution_id}, which is not part of this episode`);
    if (!sameTenant(prediction.scope, episode.scope)) add('tenant.mismatch', `prediction ${ref.prediction_id} belongs to another tenant scope`);
    if (RISK_ORDER.indexOf(prediction.risk_level) < RISK_ORDER.indexOf(episode.governing_risk)) {
      add('prediction.risk_below_governing', `prediction ${ref.prediction_id} is ${prediction.risk_level} risk but the work is ${episode.governing_risk}`);
    }
  }
  const referencedPredictions = new Map<string, Json>(episode.predictions.map((ref: Json) => [ref.prediction_id, predictionsById.get(ref.prediction_id)]).filter(([, p]: [string, Json | undefined]) => p) as [string, Json][]);
  const resolvesQualified = (ref: string, kind: 'PE' | 'INV') => {
    const [predictionId, localId] = ref.split('#');
    const prediction = referencedPredictions.get(predictionId as string);
    if (!prediction) return false;
    const list = kind === 'PE' ? prediction.predicted_effects : prediction.invariants_at_risk;
    return list.some((item: Json) => item.id === localId);
  };

  // References ---------------------------------------------------------------
  const citeEvidence = (owner: string, refs: string[]) => {
    for (const id of refs) if (!evidence.has(id)) add('reference.unknown_evidence', `${owner} cites unknown evidence ${id}`);
  };
  for (const step of episode.timeline) {
    citeEvidence(step.id, step.evidence_refs);
    if (step.execution_id !== null && !executions.has(step.execution_id)) add('reference.unknown_execution', `${step.id} names execution ${step.execution_id}, which is not part of this episode`);
  }
  for (const item of episode.evidence) {
    if (item.produced_by.execution_id !== null && !executions.has(item.produced_by.execution_id)) add('reference.unknown_execution', `${item.id} was produced by execution ${item.produced_by.execution_id}, which is not part of this episode`);
    if (time(item.captured_at) > time(episode.recorded_at)) add('evidence.captured_after_recording', `${item.id} was captured after the episode was recorded`);
    if (item.paired_runs) {
      const revisions = new Set(item.paired_runs.map((run: Json) => run.revision));
      const outcomes = new Set(item.paired_runs.map((run: Json) => run.exit_code === 0));
      if (revisions.size < 2 || outcomes.size < 2) add('evidence.paired_runs_invalid', `${item.id} paired runs need distinct revisions with differing pass/fail outcomes`);
    }
  }
  for (const relation of episode.relations) {
    citeEvidence(relation.id, relation.evidence_refs);
    for (const node of [relation.from, relation.to]) {
      if (node.kind === 'step' && !steps.has(node.ref)) add('reference.unknown_step', `${relation.id} references unknown step ${node.ref}`);
      if (node.kind === 'regression' && !regressions.has(node.ref)) add('reference.unknown_regression', `${relation.id} references unknown regression ${node.ref}`);
      if (node.kind === 'lesson' && !episode.candidate_lessons.some((l: Json) => l.id === node.ref)) add('reference.unknown_relation', `${relation.id} references unknown lesson ${node.ref}`);
      if (node.kind === 'prediction' && !referencedPredictions.has(node.ref)) add('reference.unknown_prediction_node', `${relation.id} references prediction ${node.ref}, which the episode does not reference`);
      if (node.kind === 'predicted_effect' && !resolvesQualified(node.ref, 'PE')) add('reference.unknown_prediction_node', `${relation.id} references unknown predicted effect ${node.ref}`);
      if (node.kind === 'invariant' && !resolvesQualified(node.ref, 'INV')) add('reference.unknown_prediction_node', `${relation.id} references unknown invariant ${node.ref}`);
    }
  }
  for (const regression of episode.regressions) {
    if (!steps.has(regression.detected_by)) add('reference.unknown_step', `${regression.id} detected by unknown step ${regression.detected_by}`);
    for (const id of regression.related_relations) if (!relations.has(id)) add('reference.unknown_relation', `${regression.id} references unknown relation ${id}`);
  }
  for (const verification of episode.outcome.verification) citeEvidence(verification.criterion_ref, verification.evidence_refs);
  for (const assessment of episode.prediction_assessments) {
    citeEvidence(assessment.id, assessment.evidence_refs);
    if (assessment.result !== 'unpredicted' && !resolvesQualified(assessment.ref, 'PE')) add('reference.unknown_prediction_node', `${assessment.id} assesses unknown predicted effect ${assessment.ref}`);
    if (assessment.result === 'unpredicted' && !regressions.has(assessment.ref)) add('reference.unknown_regression', `${assessment.id} marks unknown regression ${assessment.ref} as unpredicted`);
    for (const id of assessment.regression_refs) if (!regressions.has(id)) add('reference.unknown_regression', `${assessment.id} links unknown regression ${id}`);
  }

  // Causal-evidence strength -------------------------------------------------
  const cited = (relation: Json) => relation.evidence_refs.map((id: string) => evidence.get(id)).filter(Boolean) as Json[];
  for (const relation of episode.relations) {
    const items = cited(relation);
    const strong = relation.evidence_level === 'supported' || relation.evidence_level === 'refuted';
    if (relation.type === 'supported_cause_of' && !items.some((e) => STRONG_CAUSAL_EVIDENCE.has(e.kind))) {
      add('causal.weak_evidence', `${relation.id} claims a supported cause without reproduction, patch reversal, baseline comparison or before/after test evidence`);
    }
    if (relation.type === 'depends_on' && relation.evidence_level === 'supported' && !items.some((e) => e.kind === 'dependency_analysis' && e.produced_by.type === 'tool')) {
      add('causal.weak_evidence', `${relation.id} claims a supported dependency without tool-produced dependency analysis`);
    }
    if (strong && relation.asserted_by.type === 'agent' && !items.some((e) => e.produced_by.type === 'tool')) {
      add('causal.agent_assertion_without_tool_evidence', `${relation.id} is ${relation.evidence_level} on an agent's word only (no tool-produced evidence)`);
    }
    if (strong && items.some((e) => e.produced_by.type === 'external')) {
      add('causal.external_evidence', `${relation.id} relies on external content, which can never support or refute a causal claim`);
    }
    if (relation.from.kind === 'step' && steps.has(relation.from.ref)) {
      const implicated = time((steps.get(relation.from.ref) as Json).at);
      for (const item of items) {
        if (STRONG_CAUSAL_EVIDENCE.has(item.kind) && time(item.captured_at) < implicated) {
          add('evidence.captured_before_step', `${item.id} was captured before ${relation.from.ref}, the step ${relation.id} implicates`);
        }
      }
    }
  }

  // Lessons ----------------------------------------------------------------
  for (const lesson of episode.candidate_lessons) {
    for (const id of lesson.supporting_relations) if (!relations.has(id)) add('reference.unknown_relation', `${lesson.id} references unknown relation ${id}`);
    citeEvidence(lesson.id, lesson.evidence_refs ?? []);
    if (lesson.evidence_level === 'supported') {
      const qualifies = lesson.supporting_relations.some((id: string) => {
        const relation = relations.get(id);
        if (!relation || relation.evidence_level !== 'supported') return false;
        if (relation.type === 'supported_cause_of') return true;
        return relation.type === 'prevented_by_test' && cited(relation).some((e) => e.kind === 'before_after_test');
      });
      if (!qualifies) add('lesson.overstated', `${lesson.id} is labelled supported but no supporting relation is a supported cause or a test-backed prevention`);
    }
  }

  // Consequence chains (ADR-0031): every link's epistemic status needs its evidence ----
  if (episode.consequence_chains !== undefined || episode.candidate_lessons.some((l: Json) => l.consequence_chain)) {
    problems.push(
      ...checkConsequenceChains({ chains: episode.consequence_chains ?? [], evidence: episode.evidence, steps: episode.timeline, candidateLessons: episode.candidate_lessons }),
    );
  }

  // Applied experience (usefulness record) ------------------------------------
  // What the episode says its executions were given must equal what their pinned metadata says.
  const refKey = (refs: Json[]) => refs.map((r: Json) => `${r.kind}:${r.id}@${r.version}#${r.digest}/${r.disclosure_level}`).sort().join('|');
  for (const applied of episode.applied_experience ?? []) {
    if (!executions.has(applied.execution_id)) {
      add('reference.unknown_execution', `applied experience names execution ${applied.execution_id}, which is not part of this episode`);
      continue;
    }
    const metadata = context.metadata.find((m: Json) => m.execution_id === applied.execution_id);
    if (!metadata) continue; // metadata.not_found is reported above
    const harness = metadata.harness;
    const supply = harness.context_supply;
    const matches =
      refKey(applied.refs) === refKey(harness.experience_refs) &&
      applied.memory_mode === harness.memory_mode &&
      applied.skip_experience === harness.skip_experience &&
      (!supply ||
        (supply.supplied_digest === applied.supplied_digest &&
          supply.context_packet.id === applied.context_packet.id &&
          supply.context_packet.digest === applied.context_packet.digest));
    if (!matches) add('experience.applied_mismatch', `applied experience of execution ${applied.execution_id} differs from its execution metadata`);
  }

  // Regressions and assessments ------------------------------------------------
  for (const regression of episode.regressions) {
    const linked = episode.prediction_assessments.some(
      (a: Json) =>
        (a.result === 'unpredicted' && a.ref === regression.id) ||
        ((a.result === 'materialized' || a.result === 'partially_materialized') && a.regression_refs.includes(regression.id)),
    );
    if (!linked) add('assessment.regression_unaccounted', `${regression.id} is neither linked to a materialized predicted effect nor assessed as unpredicted`);
    if (regression.status === 'resolved' && !episode.relations.some((r: Json) => r.type === 'resolved_by' && r.from.kind === 'regression' && r.from.ref === regression.id)) {
      add('regression.resolved_without_resolution', `${regression.id} is resolved but no resolved_by relation says how`);
    }
  }

  // Independent verification -------------------------------------------------
  const outcome = episode.outcome;
  if (outcome.status === 'accepted') {
    if (episode.regressions.some((r: Json) => r.status === 'open')) add('outcome.open_regressions', 'accepted outcome with open regressions');
    if (outcome.verification.some((v: Json) => v.result !== 'pass')) add('verification.failed_criteria_accepted', 'accepted outcome with failing or unverified criteria');
  }
  if (outcome.verified_by !== null) {
    const verifier = outcome.verified_by;
    if (!episode.agents.some((a: Json) => a.handle === verifier && a.participation === 'reviewer')) {
      add('verification.verifier_not_reviewer', `${verifier} is not listed as a reviewer of this episode`);
    }
    const authoringExecutions = new Set(changeSteps.map((s: Json) => s.execution_id).filter((id: string | null) => id !== null));
    const authoredBy = new Set([...changeSteps.map((s: Json) => s.actor), ...[...authoringExecutions].map((id) => executions.get(id as string)?.agent_handle)]);
    if (authoredBy.has(verifier)) add('verification.self_verified', `${verifier} verified changes they made`);
    const verifierExecutions = new Set(episode.executions.filter((e: Json) => e.agent_handle === verifier && !authoringExecutions.has(e.execution_id)).map((e: Json) => e.execution_id));
    for (const verification of outcome.verification.filter((v: Json) => v.result === 'pass')) {
      const own = verification.evidence_refs.some((id: string) => {
        const item = evidence.get(id);
        return item && item.produced_by.type === 'tool' && verifierExecutions.has(item.produced_by.execution_id);
      });
      if (!own) add('verification.pass_without_verifier_evidence', `${verification.criterion_ref} passes without tool evidence produced by the verifier's own execution`);
    }
  }
  const criteria = episode.problem.requirement_refs.filter((ref: string) => ref.startsWith('AC-'));
  for (const criterion of criteria) {
    const results = outcome.verification.filter((v: Json) => v.criterion_ref === criterion).length;
    if (outcome.status === 'accepted' && results !== 1) add('verification.missing_result', `${criterion} has ${results} verification results (expected exactly one)`);
  }

  problems.push(...scanSecrets(episode, `episode ${episode.id}`));
  return problems;
}
