/**
 * Consequence chains in experience episodes (ADR-0031): the shared, persistence-free
 * rules every producer and store applies. core-api has a Ruby port
 * (`Aeos::ConsequenceChains`); both are held to
 * `test-vectors/consequence-chains.json`.
 *
 * A chain describes one change and what followed it: initial conditions, the action
 * (components changed), dependency edges between components, observed check results,
 * effects of the action on components, the propagation mechanism, the sealed
 * prediction's effects, a corrective action and environmental assumptions. Every link
 * carries an epistemic status, and a status is valid only with the evidence it needs:
 *
 * | status                     | needs                                                                     |
 * |----------------------------|---------------------------------------------------------------------------|
 * | `inferred_mechanism`       | alternative explanations and uncertainty (an inference, not a test)        |
 * | `observed`                 | tool-produced evidence (dependency links: tool `dependency_analysis`)      |
 * | `correlated`               | tool-produced paired evidence (before/after, baseline comparison, reversal) |
 * | `experimentally_supported` | a tool-produced `patch_reversal` whose paired runs differ in outcome       |
 *
 * Mechanism links never exceed `inferred_mechanism`; observations are only `observed`.
 * A status is never upgraded without new evidence of the required kind: a document
 * that claims more than its cited evidence supports is rejected, whoever asserted it.
 */

// Loose JSON shapes: documents are schema-validated before these checks run.
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type EpistemicStatus = 'inferred_mechanism' | 'observed' | 'correlated' | 'experimentally_supported';
export type ConsequenceLinkKind = 'dependency' | 'observation' | 'effect' | 'mechanism';
export type ConsequenceEffect = 'regressed' | 'recovered' | 'unaffected' | 'persistent_failure';

/** Strength order used for claims: a claim never exceeds the weakest link it cites. */
export const EPISTEMIC_RANK: Readonly<Record<EpistemicStatus, number>> = Object.freeze({
  inferred_mechanism: 0,
  observed: 1,
  correlated: 2,
  experimentally_supported: 3,
});

export const STATUSES_BY_LINK_KIND: Readonly<Record<ConsequenceLinkKind, ReadonlyArray<EpistemicStatus>>> = Object.freeze({
  dependency: ['observed', 'inferred_mechanism'],
  observation: ['observed'],
  effect: ['inferred_mechanism', 'observed', 'correlated', 'experimentally_supported'],
  mechanism: ['inferred_mechanism'],
});

/** Paired evidence that relates a change to an effect (correlation). */
export const CORRELATION_EVIDENCE: ReadonlySet<string> = new Set(['before_after_test', 'baseline_comparison', 'patch_reversal']);

export type ChainCode =
  | 'ids.duplicate'
  | 'chain.unknown_reference'
  | 'chain.status_not_allowed'
  | 'chain.status_without_tool_evidence'
  | 'chain.correlation_without_paired_evidence'
  | 'chain.experimental_without_reversal'
  | 'chain.alternatives_missing'
  | 'chain.path_invalid'
  | 'chain.claim_overstated'
  | 'chain.claim_inconsistent';

export interface ChainProblem {
  code: ChainCode;
  message: string;
}

const duplicates = (ids: string[]) => [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];

/** Paired runs at distinct revisions with differing pass/fail outcomes (ADR-0012 §3). */
export function pairedRunsDiscriminate(item: Json): boolean {
  const runs: Json[] = Array.isArray(item.paired_runs) ? item.paired_runs : [];
  if (runs.length < 2) return false;
  const revisions = new Set(runs.map((run) => run.revision));
  const outcomes = new Set(runs.map((run) => run.exit_code === 0));
  return revisions.size >= 2 && outcomes.size >= 2;
}

/**
 * Validates the chains of one episode against its evidence, timeline steps and
 * candidate lessons (whose `consequence_chain` claims cite chain links).
 */
export function checkConsequenceChains(input: { chains: Json[]; evidence: Json[]; steps: Json[]; candidateLessons?: Json[] }): ChainProblem[] {
  const problems: ChainProblem[] = [];
  const add = (code: ChainCode, message: string) => problems.push({ code, message });
  const evidence = new Map<string, Json>(input.evidence.map((item) => [item.id, item]));
  const steps = new Map<string, Json>(input.steps.map((step) => [step.id, step]));
  const chains = new Map<string, Json>();

  for (const id of duplicates(input.chains.map((chain) => chain.id))) add('ids.duplicate', `consequence chain id ${id} is used more than once`);

  for (const chain of input.chains) {
    chains.set(chain.id, chain);
    const where = (suffix: string) => `${chain.id}${suffix}`;
    const cite = (owner: string, refs: string[] | undefined) => {
      for (const ref of refs ?? []) if (!evidence.has(ref)) add('chain.unknown_reference', `${owner} cites unknown evidence ${ref}`);
    };

    const action = chain.action;
    const actionStep = steps.get(action.step_ref);
    if (!actionStep || (actionStep.kind !== 'action' && actionStep.kind !== 'repair')) {
      add('chain.unknown_reference', `${where('.action')} names ${action.step_ref}, which is not an action or repair step of this episode`);
    }
    cite(where('.action'), action.evidence_refs);
    for (const check of chain.initial_conditions.checks) cite(where(`.initial_conditions ${check.check}`), check.evidence_refs);
    if (chain.corrective_action) {
      const ref = chain.corrective_action.step_ref;
      if (ref !== null && !steps.has(ref)) add('chain.unknown_reference', `${where('.corrective_action')} names unknown step ${ref}`);
      cite(where('.corrective_action'), chain.corrective_action.evidence_refs);
    }

    const links = new Map<string, Json>(chain.links.map((link: Json) => [link.id, link]));
    for (const id of duplicates(chain.links.map((link: Json) => link.id))) add('ids.duplicate', `${where('')} link id ${id} is used more than once`);
    const actionComponents = new Set<string>(action.components);

    for (const link of chain.links as Json[]) {
      const label = `${chain.id}/${link.id}`;
      const status = link.epistemic_status as EpistemicStatus;
      cite(label, link.evidence_refs);
      const cited = (link.evidence_refs as string[]).map((ref) => evidence.get(ref)).filter((item): item is Json => item !== undefined);
      const byTool = cited.filter((item) => item.produced_by?.type === 'tool');

      const allowed = STATUSES_BY_LINK_KIND[link.kind as ConsequenceLinkKind] ?? [];
      if (!allowed.includes(status)) add('chain.status_not_allowed', `${label} is a ${link.kind} link and cannot be ${status} (allowed: ${allowed.join(', ')})`);

      if (status === 'observed' || status === 'correlated' || status === 'experimentally_supported') {
        if (byTool.length === 0) add('chain.status_without_tool_evidence', `${label} is ${status} without tool-produced evidence`);
        else if (link.kind === 'dependency' && status === 'observed' && !byTool.some((item) => item.kind === 'dependency_analysis')) {
          add('chain.status_without_tool_evidence', `${label} is an observed dependency without tool-produced dependency_analysis`);
        }
      }
      if (status === 'correlated' && !byTool.some((item) => CORRELATION_EVIDENCE.has(item.kind))) {
        add('chain.correlation_without_paired_evidence', `${label} is correlated without tool-produced paired evidence (before/after, baseline comparison or patch reversal)`);
      }
      if (status === 'experimentally_supported' && !byTool.some((item) => item.kind === 'patch_reversal' && typeof item.digest === 'string' && pairedRunsDiscriminate(item))) {
        add('chain.experimental_without_reversal', `${label} is experimentally supported without a tool-produced patch reversal whose paired runs differ in outcome`);
      }
      if (status !== 'observed' && (!Array.isArray(link.alternative_explanations) || link.alternative_explanations.length === 0)) {
        add('chain.alternatives_missing', `${label} is ${status} but lists no alternative explanation`);
      }

      // Propagation paths: `via` lists dependency links from the changed component outward.
      const via: string[] = Array.isArray(link.via) ? link.via : [];
      const path = via.map((ref) => links.get(ref));
      for (const [index, ref] of via.entries()) if (!path[index]) add('chain.unknown_reference', `${label} goes via unknown link ${ref}`);
      const resolved = path.filter((entry): entry is Json => entry !== undefined);
      if (resolved.some((entry) => entry.kind !== 'dependency')) add('chain.path_invalid', `${label} goes via a link that is not a dependency`);
      if (link.kind === 'mechanism' && via.length === 0) add('chain.path_invalid', `${label} is a mechanism without a dependency path`);
      if (link.consequence === 'indirect' && via.length < 2) add('chain.path_invalid', `${label} is an indirect consequence with fewer than two dependency links`);
      if (link.consequence === 'direct' && via.length > 1) add('chain.path_invalid', `${label} is a direct consequence through ${via.length} dependency links`);
      if (resolved.length === via.length && via.length > 0 && resolved.every((entry) => entry.kind === 'dependency')) {
        const connected =
          actionComponents.has(resolved[0]?.to) &&
          resolved.every((entry, index) => index === 0 || entry.to === resolved[index - 1]?.from) &&
          resolved[resolved.length - 1]?.from === link.to;
        if (!connected) add('chain.path_invalid', `${label} dependency path does not lead from a changed component to ${link.to}`);
      }
    }
  }

  // Candidate lessons distilled from a chain never claim more than the links they cite.
  for (const lesson of input.candidateLessons ?? []) {
    const claim = lesson.consequence_chain;
    if (!claim) continue;
    const chain = chains.get(claim.chain_ref);
    if (!chain) {
      add('chain.unknown_reference', `${lesson.id} cites unknown consequence chain ${claim.chain_ref}`);
      continue;
    }
    const links: Json[] = [];
    for (const ref of claim.link_refs as string[]) {
      const link = (chain.links as Json[]).find((entry) => entry.id === ref);
      if (!link) add('chain.unknown_reference', `${lesson.id} cites unknown link ${claim.chain_ref}/${ref}`);
      else links.push(link);
    }
    const weakest = Math.min(...links.map((link) => EPISTEMIC_RANK[link.epistemic_status as EpistemicStatus] ?? 0));
    if (links.length > 0 && EPISTEMIC_RANK[claim.epistemic_status as EpistemicStatus] > weakest) {
      add('chain.claim_overstated', `${lesson.id} claims ${claim.epistemic_status} but the weakest cited link is weaker`);
    }
    if (links.length > 0) checkClaimConsistency(lesson.id as string, claim, chain, links, add);
  }
  return problems;
}

/**
 * A claim restates what its chain shows (QA3-L3): the effect every cited link records, the
 * components the chain's action changed, checks a cited link or the initial conditions name,
 * and downstream components that are link endpoints of the chain.
 */
function checkClaimConsistency(lessonId: string, claim: Json, chain: Json, links: Json[], add: (code: ChainCode, message: string) => void): void {
  const ref = claim.chain_ref as string;
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []);
  const effects = links.map((link) => link.effect).filter((effect): effect is string => typeof effect === 'string');
  if (typeof claim.effect === 'string' && effects.some((effect) => effect !== claim.effect)) {
    add('chain.claim_inconsistent', `${lessonId} claims effect ${claim.effect}, but a cited link of ${ref} records another effect`);
  }
  const changed = new Set(strings((chain.action as Json | undefined)?.components));
  for (const component of strings(claim.action_components)) {
    if (!changed.has(component)) add('chain.claim_inconsistent', `${lessonId} names action component ${component}, which ${ref} did not change`);
  }
  const checks = new Set([
    ...links.map((link) => link.check).filter((check): check is string => typeof check === 'string'),
    ...((((chain.initial_conditions as Json | undefined)?.checks as Json[] | undefined) ?? []).map((entry) => entry.check).filter((check): check is string => typeof check === 'string')),
  ].map(normalizeCheck));
  for (const check of strings(claim.checks)) {
    if (!checks.has(normalizeCheck(check))) add('chain.claim_inconsistent', `${lessonId} names check ${check}, which no cited link or initial condition of ${ref} names`);
  }
  const endpoints = new Set((chain.links as Json[]).flatMap((link) => [link.from, link.to]).filter((node): node is string => typeof node === 'string'));
  for (const component of [...strings(claim.affected_components), ...strings(claim.via_components)]) {
    if (!endpoints.has(component)) add('chain.claim_inconsistent', `${lessonId} names component ${component}, which no link of ${ref} connects`);
  }
}

// ------------------------------------------------------------------ lesson claims

/** `applicability.consequence_chain` of a lesson distilled from a chain (aeos.experience-lesson-version/v1). */
export interface ConsequenceClaim {
  chain_ref: string;
  repository_ref: string;
  action_components: string[];
  affected_components: string[];
  via_components: string[];
  checks: string[];
  effect: 'regressed' | 'recovered' | 'unaffected';
  epistemic_status: EpistemicStatus;
  link_refs: string[];
}

const normalizeCheck = (check: string) => check.trim().replace(/\s+/g, ' ');
const normalizeRepository = (ref: string) => ref.trim().toLowerCase();
const intersects = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) => a.some((item) => b.includes(item));

/**
 * Two lesson claims conflict when, in the same repository, changes to a shared component
 * were followed by conflicting observed effects on the same check (one `regressed`, the
 * other `unaffected`), and neither change also touched the components the claims say
 * were affected or passed through (then the changes are not comparable).
 */
export function consequenceClaimsConflict(a: ConsequenceClaim | null | undefined, b: ConsequenceClaim | null | undefined): boolean {
  if (!a || !b) return false;
  if (normalizeRepository(a.repository_ref) !== normalizeRepository(b.repository_ref)) return false;
  if (!intersects(a.action_components, b.action_components)) return false;
  if (!intersects(a.checks.map(normalizeCheck), b.checks.map(normalizeCheck))) return false;
  const effects = new Set([a.effect, b.effect]);
  if (!(effects.has('regressed') && effects.has('unaffected'))) return false;
  const downstream = [...a.affected_components, ...a.via_components, ...b.affected_components, ...b.via_components];
  return !intersects(a.action_components, downstream) && !intersects(b.action_components, downstream);
}

export interface DownstreamCheckObservation {
  check: string;
  observed: ConsequenceEffect | 'not_run';
}

/** What a later run did with respect to a lesson's consequence claim (applicability evaluation, ADR-0031). */
export interface ConsequenceApplicability {
  touched_action_components: string[];
  touched_downstream_components: string[];
  same_dependency_touched: boolean;
  downstream_checks: DownstreamCheckObservation[];
  /** True when every downstream check ran and none regressed or kept failing; null when not observable. */
  downstream_failure_avoided: boolean | null;
}

/** Files changed by action and repair steps of an episode. */
export function changedComponents(episode: Json): string[] {
  const steps: Json[] = Array.isArray(episode.timeline) ? episode.timeline : [];
  return [...new Set(steps.filter((step) => step.kind === 'action' || step.kind === 'repair').flatMap((step) => (step.targets as string[]) ?? []))].sort();
}

/**
 * Evaluates a lesson's consequence claim against a later episode: did the later run
 * change the claim's action component, did it also change the downstream components,
 * and what did its own before/after observations show for the claim's checks.
 */
export function evaluateConsequenceApplicability(claim: ConsequenceClaim | null | undefined, episode: Json): ConsequenceApplicability | null {
  if (!claim) return null;
  const changed = changedComponents(episode);
  const observations = new Map<string, ConsequenceEffect>();
  for (const chain of (episode.consequence_chains as Json[] | undefined) ?? []) {
    for (const link of chain.links as Json[]) {
      if (link.kind === 'observation' && typeof link.check === 'string' && typeof link.effect === 'string') observations.set(normalizeCheck(link.check), link.effect as ConsequenceEffect);
    }
  }
  const touchedAction = claim.action_components.filter((component) => changed.includes(component)).sort();
  const touchedDownstream = [...new Set([...claim.via_components, ...claim.affected_components])].filter((component) => changed.includes(component)).sort();
  const downstream = claim.checks.map((check) => ({ check, observed: observations.get(normalizeCheck(check)) ?? ('not_run' as const) }));
  const ran = downstream.filter((entry) => entry.observed !== 'not_run');
  let avoided: boolean | null = null;
  if (touchedAction.length > 0 && ran.length === downstream.length && ran.length > 0) {
    if (ran.some((entry) => entry.observed === 'regressed')) avoided = false;
    else if (ran.every((entry) => entry.observed === 'unaffected' || entry.observed === 'recovered')) avoided = true;
  }
  return {
    touched_action_components: touchedAction,
    touched_downstream_components: touchedDownstream,
    same_dependency_touched: touchedAction.length > 0,
    downstream_checks: downstream,
    downstream_failure_avoided: avoided,
  };
}

export type OutcomeAssociation = 'helped' | 'harmed' | 'no_observable_effect';

/**
 * Association label of an outcome of a run that received a lesson. It records what was
 * observed together, never a cause: there is no counterfactual run, and the model may
 * not have used the lesson at all.
 */
export function outcomeAssociation(facts: {
  regression_count: number;
  outcome_status: string;
  applicability: ConsequenceApplicability | null;
}): { association: OutcomeAssociation; basis: string[]; causal: false } {
  const applicability = facts.applicability;
  const recurred = applicability?.downstream_failure_avoided === false;
  if (facts.regression_count > 0 || recurred) {
    return { association: 'harmed', basis: [...(facts.regression_count > 0 ? ['regression_observed'] : []), ...(recurred ? ['downstream_failure_recurred'] : [])], causal: false };
  }
  if (!applicability) return { association: 'no_observable_effect', basis: ['no_checkable_claim'], causal: false };
  if (!applicability.same_dependency_touched) return { association: 'no_observable_effect', basis: ['dependency_not_touched'], causal: false };
  if (applicability.downstream_failure_avoided !== true) return { association: 'no_observable_effect', basis: ['downstream_check_not_observed'], causal: false };
  if (facts.outcome_status !== 'accepted') return { association: 'no_observable_effect', basis: ['downstream_failure_avoided', 'outcome_not_accepted'], causal: false };
  return { association: 'helped', basis: ['downstream_failure_avoided'], causal: false };
}

// ------------------------------------------------------------------ lesson review dates

/** Days from verification to the review date when the verifier names none (ADR-0031). */
export const LESSON_REVIEW_DEFAULT_DAYS = 90;
/** Longest review period a verifier may set. */
export const LESSON_REVIEW_MAX_DAYS = 365;
/** Statuses whose lessons reach agents as experience and therefore expire. */
export const REVIEWED_STATUSES: ReadonlyArray<string> = ['verified', 'monitored'];

/**
 * Whether a lesson is stale (evaluation at read): status `stale`, or a verified or
 * monitored lesson not carried by the registry whose review date has passed or is
 * missing. Stale lessons are never retrieved or disclosed; a person re-verifies them
 * (stale → evaluated → verified) or retires them.
 */
export function lessonReviewDecision(facts: { status: string; registry_ref: boolean; review_by: string | null; now: string }): {
  stale: boolean;
  reason: 'status_stale' | 'review_due' | 'review_date_missing' | null;
} {
  if (facts.status === 'stale') return { stale: true, reason: 'status_stale' };
  if (!REVIEWED_STATUSES.includes(facts.status) || facts.registry_ref) return { stale: false, reason: null };
  if (facts.review_by === null || Number.isNaN(Date.parse(facts.review_by))) return { stale: true, reason: 'review_date_missing' };
  return Date.parse(facts.review_by) <= Date.parse(facts.now) ? { stale: true, reason: 'review_due' } : { stale: false, reason: null };
}
