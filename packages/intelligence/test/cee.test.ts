import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digestOf, sealDigest } from '@aeos/contracts';
import { describe, expect, it } from 'vitest';
import {
  ExperienceGraph,
  ExperienceGraphError,
  RELATION_TYPES,
  retrieveExperience,
  scoreImpactPredictions,
  type EpisodeRelation,
  type ExecutionMetadata,
  type ExperienceEpisode,
  type ImpactPrediction,
  type RetrievableLesson,
} from '../src/cee.ts';

const here = dirname(fileURLToPath(import.meta.url));
const contractsExamples = join(here, '../../contracts/examples');

function loadFixture<T>(relPath: string): T {
  return JSON.parse(readFileSync(join(contractsExamples, relPath), 'utf8')) as T;
}

const fixtureEpisode = loadFixture<ExperienceEpisode>('experience-episode.v1/chain-a-b-c.json');
const fixturePrediction = loadFixture<ImpactPrediction>('impact-prediction.v1/medium-risk-scope-change.json');
const fixtureExec1 = loadFixture<ExecutionMetadata>('execution-metadata.v1/claude-code-session.json');
const fixtureExec2 = loadFixture<ExecutionMetadata>('execution-metadata.v1/qa-session.json');

function sealPrediction(pred: ImpactPrediction): ImpactPrediction {
  const digest = sealDigest(pred as unknown as Record<string, unknown>);
  return { ...pred, seal: { algorithm: 'sha256-canonical-json', digest } };
}

function sealEpisode(ep: ExperienceEpisode): ExperienceEpisode {
  const digest = sealDigest(ep as unknown as Record<string, unknown>);
  return { ...ep, seal: { algorithm: 'sha256-canonical-json', digest } };
}

const ENTERPRISE_A = '0193f3a0-0000-7000-8000-0000000000aa';
const ENTERPRISE_B = '0193f3a0-0000-7000-8000-0000000000bb';
const COMPANY_1 = '0193f3a0-0000-7000-8000-000000000101';
const COMPANY_2 = '0193f3a0-0000-7000-8000-000000000102';
const WO_1 = '0193f3a0-0000-7000-8000-000000000001';

/**
 * Builds a schema- and checkEpisode-valid production-origin episode cloned from the canonical
 * chain-a-b-c fixture, properly resealing metadata digests, prediction seals, and episode seal.
 */
function buildValidProductionBundle(overrides?: {
  episodeId?: string;
  enterpriseId?: string;
  companyId?: string | null;
  companyKey?: string | null;
  workOrderId?: string | null;
  dataOrigin?: 'production' | 'research' | 'synthetic_fixture';
  classification?: 'internal' | 'confidential' | 'restricted';
  visibility?: 'work_order' | 'company' | 'enterprise';
  shareableAcrossCompanies?: boolean;
  outcomeStatus?: 'accepted' | 'rejected' | 'abandoned' | 'partially_resolved';
  verifiedBy?: string | null;
  extraRelations?: readonly EpisodeRelation[];
  extraEvidence?: ExperienceEpisode['evidence'];
  environment?: ExperienceEpisode['problem']['environment'];
  problemStatement?: string;
}): {
  episode: ExperienceEpisode;
  predictions: ImpactPrediction[];
  metadata: ExecutionMetadata[];
} {
  const enterpriseId = overrides?.enterpriseId ?? ENTERPRISE_A;
  const companyId = overrides?.companyId !== undefined ? overrides.companyId : COMPANY_1;
  const companyKey = overrides?.companyKey !== undefined ? overrides.companyKey : 'software';
  const workOrderId = overrides?.workOrderId !== undefined ? overrides.workOrderId : WO_1;
  const dataOrigin = overrides?.dataOrigin ?? 'production';

  const exec1: ExecutionMetadata = {
    ...structuredClone(fixtureExec1),
    scope: {
      ...fixtureExec1.scope,
      enterprise_id: enterpriseId,
      company_id: companyId,
      company_key: companyKey,
      work_order_id: workOrderId,
    },
    research: {
      ...fixtureExec1.research,
      data_origin: dataOrigin,
    },
  };
  const exec2: ExecutionMetadata = {
    ...structuredClone(fixtureExec2),
    scope: {
      ...fixtureExec2.scope,
      enterprise_id: enterpriseId,
      company_id: companyId,
      company_key: companyKey,
      work_order_id: workOrderId,
    },
    research: {
      ...fixtureExec2.research,
      data_origin: dataOrigin,
    },
  };

  const pred = sealPrediction({
    ...structuredClone(fixturePrediction),
    scope: {
      ...fixturePrediction.scope,
      enterprise_id: enterpriseId,
      company_id: companyId,
      company_key: companyKey,
      work_order_id: workOrderId,
    },
  });

  const baseEp = structuredClone(fixtureEpisode);
  const baseExec0 = baseEp.executions[0];
  const baseExec1 = baseEp.executions[1];
  const basePredRef0 = baseEp.predictions[0];
  if (!baseExec0 || !baseExec1 || !basePredRef0) {
    throw new Error('Fixture episode missing executions or predictions');
  }
  const episode = sealEpisode({
    ...baseEp,
    id: overrides?.episodeId ?? baseEp.id,
    data_origin: dataOrigin,
    scope: {
      ...baseEp.scope,
      enterprise_id: enterpriseId,
      company_id: companyId,
      company_key: companyKey,
      work_order_id: workOrderId,
    },
    problem: {
      ...baseEp.problem,
      statement: overrides?.problemStatement ?? baseEp.problem.statement,
      environment: overrides?.environment ? [...overrides.environment] : baseEp.problem.environment,
    },
    executions: [
      { ...baseExec0, metadata_digest: digestOf(exec1) },
      { ...baseExec1, metadata_digest: digestOf(exec2) },
    ],
    predictions: [
      {
        ...basePredRef0,
        prediction_id: pred.id,
        digest: pred.seal.digest,
      },
    ],
    evidence: overrides?.extraEvidence ? [...baseEp.evidence, ...overrides.extraEvidence] : baseEp.evidence,
    relations: overrides?.extraRelations ? [...baseEp.relations, ...overrides.extraRelations] : baseEp.relations,
    outcome: {
      ...baseEp.outcome,
      status: overrides?.outcomeStatus ?? baseEp.outcome.status,
      verified_by: overrides?.verifiedBy !== undefined ? overrides.verifiedBy : baseEp.outcome.verified_by,
    },
    access: {
      classification: overrides?.classification ?? 'internal',
      visibility: overrides?.visibility ?? 'company',
      shareable_across_companies: overrides?.shareableAcrossCompanies ?? false,
    },
  });

  return { episode, predictions: [pred], metadata: [exec1, exec2] };
}

describe('ExperienceGraph (CEE M8)', () => {
  it('rejects synthetic_fixture episodes unless explicitly in fixture-test mode', () => {
    const prodGraph = new ExperienceGraph();
    expect(() =>
      prodGraph.ingestEpisode(fixtureEpisode, {
        predictions: [fixturePrediction],
        metadata: [fixtureExec1, fixtureExec2],
      }),
    ).toThrow(ExperienceGraphError);

    try {
      prodGraph.ingestEpisode(fixtureEpisode, {
        predictions: [fixturePrediction],
        metadata: [fixtureExec1, fixtureExec2],
      });
    } catch (err) {
      expect(err).toBeInstanceOf(ExperienceGraphError);
      expect((err as ExperienceGraphError).code).toBe('synthetic_fixture_rejected');
    }
    expect(prodGraph.getEpisodes()).toHaveLength(0);

    const fixtureGraph = new ExperienceGraph({ allowSyntheticFixtures: true });
    const ingested = fixtureGraph.ingestEpisode(fixtureEpisode, {
      predictions: [fixturePrediction],
      metadata: [fixtureExec1, fixtureExec2],
    });
    expect(ingested.episodeKey).toBe(`${fixtureEpisode.id}@1`);
    expect(ingested.edgeCount).toBe(9);
  });

  it('enforces checkEpisode before ingesting and refuses invalid or self-verified episodes atomically', () => {
    const graph = new ExperienceGraph();
    const { episode, predictions, metadata } = buildValidProductionBundle();

    // Tamper seal after sealing -> episode.seal_mismatch
    const tampered: ExperienceEpisode = {
      ...episode,
      problem: { ...episode.problem, statement: 'Tampered problem statement after sealing.' },
    };
    expect(() => graph.ingestEpisode(tampered, { predictions, metadata })).toThrow(ExperienceGraphError);
    expect(graph.getEpisodes()).toHaveLength(0);
    expect(graph.getNodes()).toHaveLength(0);

    // Self-verified episode (author verifies own changes)
    const selfVerified = buildValidProductionBundle({
      verifiedBy: 'software.backend-api-engineering.backend-engineer',
    });
    try {
      graph.ingestEpisode(selfVerified.episode, {
        predictions: selfVerified.predictions,
        metadata: selfVerified.metadata,
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ExperienceGraphError);
      const graphErr = err as ExperienceGraphError;
      expect(graphErr.code).toBe('episode_invariant_failed');
      expect(graphErr.problems.some((p) => p.code === 'verification.self_verified')).toBe(true);
    }
    expect(graph.getEpisodes()).toHaveLength(0);
  });

  it('supports all 12 relation types, multi-step causal chains, and target/component/invariant subgraph lookup', () => {
    const extraEvidence: ExperienceEpisode['evidence'] = [
      {
        id: 'EV-9',
        kind: 'dependency_analysis',
        ref: 'artifact://wo-0001/deps-9.json',
        digest: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
        command: 'grep -rn MonthlyActivityQuery app/',
        exit_code: 0,
        summary: 'DashboardTotalsWidget depends on MonthlyActivityQuery',
        captured_at: '2026-11-22T09:14:00Z',
        produced_by: {
          type: 'tool',
          execution_id: fixtureExec1.execution_id,
          tool: 'ripgrep',
        },
      },
    ];
    const extraRelations: EpisodeRelation[] = [
      {
        id: 'R-10',
        type: 'depends_on',
        from: { kind: 'component', ref: 'DashboardTotalsWidget' },
        to: { kind: 'component', ref: 'app/queries/monthly_activity_query.rb' },
        evidence_level: 'supported',
        evidence_refs: ['EV-9'],
        rationale: 'Static dependency scan confirms widget imports MonthlyActivityQuery.',
        asserted_by: { type: 'tool', id: 'ripgrep' },
      },
      {
        id: 'R-11',
        type: 'modified_by',
        from: { kind: 'component', ref: 'app/queries/monthly_activity_query.rb' },
        to: { kind: 'step', ref: 'S-1' },
        evidence_level: 'observation',
        evidence_refs: ['EV-1'],
        rationale: 'Patch 1 modified MonthlyActivityQuery.',
        asserted_by: { type: 'tool', id: 'git diff' },
      },
      {
        id: 'R-12',
        type: 'potentially_affects',
        from: { kind: 'component', ref: 'app/queries/monthly_activity_query.rb' },
        to: { kind: 'component', ref: 'GET /reports/monthly.csv' },
        evidence_level: 'hypothesis',
        evidence_refs: [],
        rationale: 'Shared query may impact CSV export consumer.',
        asserted_by: { type: 'agent', id: 'software.backend-api-engineering.backend-engineer' },
      },
      {
        id: 'R-13',
        type: 'detected_by_test',
        from: { kind: 'regression', ref: 'RG-1' },
        to: { kind: 'test', ref: 'test/integration/dashboard_totals_test.rb' },
        evidence_level: 'supported',
        evidence_refs: ['EV-2'],
        rationale: 'Dashboard totals integration test failed after patch 1.',
        asserted_by: { type: 'tool', id: 'minitest' },
      },
      {
        id: 'R-14',
        type: 'contradicts_experience',
        from: { kind: 'step', ref: 'S-5' },
        to: { kind: 'episode', ref: '0193f3a0-0000-7000-8000-0000000000f9@1' },
        evidence_level: 'inconclusive',
        evidence_refs: ['EV-5'],
        rationale: 'Prior assumption that UTC midnight boundaries match local account dates failed here.',
        asserted_by: { type: 'agent', id: 'software.backend-api-engineering.backend-engineer' },
      },
      {
        id: 'R-15',
        type: 'generalizes_to',
        from: { kind: 'lesson', ref: 'L-1' },
        to: { kind: 'component', ref: 'shared-time-boundary-queries' },
        evidence_level: 'hypothesis',
        evidence_refs: [],
        rationale: 'Single-source boundary helpers may generalize across shared reporting queries.',
        asserted_by: { type: 'agent', id: 'software.backend-api-engineering.backend-engineer' },
      },
    ];

    const bundle = buildValidProductionBundle({ extraEvidence, extraRelations });
    const graph = new ExperienceGraph();
    graph.ingestEpisode(bundle.episode, {
      predictions: bundle.predictions,
      metadata: bundle.metadata,
    });

    // All 12 relation types represented in the graph!
    const presentTypes = new Set(graph.getEdges().map((e) => e.type));
    for (const relType of RELATION_TYPES) {
      expect(presentTypes.has(relType), `Missing relation type ${relType}`).toBe(true);
    }

    // Multi-step chain A -> B -> repair B -> C -> resolved_by
    const chains = graph.queryConsequenceChains();
    expect(chains).toHaveLength(1);
    const chain = chains[0];
    expect(chain).toBeDefined();
    if (!chain) throw new Error('Expected chain');
    expect(chain.hasMultiStepConsequenceChain).toBe(true);
    expect(chain.allRegressionsResolved).toBe(true);
    expect(chain.regressions.map((r) => r.regressionId)).toEqual(['RG-1', 'RG-2']);
    expect(chain.regressions[0]?.causedByStepIds).toEqual(['S-1']);
    expect(chain.regressions[1]?.causedByStepIds).toEqual(['S-4']);
    expect(chain.regressions[0]?.resolvedByStepIds).toEqual(['S-6']);
    expect(chain.regressions[1]?.resolvedByStepIds).toEqual(['S-6']);
    expect(chain.regressions[0]?.preventedByTests).toContain('test/integration/totals_equivalence_test.rb');
    expect(chain.hops.some((h) => h.phase === 'secondary_consequence')).toBe(true);
    expect(chain.hops.some((h) => h.relationType === 'resolved_by')).toBe(true);

    // Directed path from S-1 -> RG-1 -> S-6
    const epKey = `${bundle.episode.id}@1`;
    const paths = graph.findRelationPaths(`${epKey}::step:S-1`, {
      targetNodeId: `${epKey}::step:S-6`,
    });
    expect(paths.length).toBeGreaterThanOrEqual(1);
    expect(paths[0]?.edges.map((e) => e.type)).toEqual(['supported_cause_of', 'resolved_by']);

    // Subgraph lookups by target, component, and invariant
    const byTarget = graph.querySubgraph({ target: 'monthly_activity_query.rb', enterpriseId: ENTERPRISE_A });
    expect(byTarget.episodeKeys).toEqual([epKey]);
    expect(byTarget.edges.some((e) => e.type === 'supported_cause_of')).toBe(true);

    const byComponent = graph.querySubgraph({ component: 'DashboardTotalsWidget', enterpriseId: ENTERPRISE_A });
    expect(byComponent.edges.some((e) => e.type === 'depends_on')).toBe(true);

    const byInvariant = graph.querySubgraph({ invariant: 'Dashboard totals equal', enterpriseId: ENTERPRISE_A });
    expect(byInvariant.edges.some((e) => e.type === 'violates_invariant')).toBe(true);
    expect(byInvariant.edges.some((e) => e.type === 'prevented_by_test')).toBe(true);

    // Cross-tenant subgraph query returns empty
    const wrongTenant = graph.querySubgraph({ target: 'monthly_activity_query.rb', enterpriseId: ENTERPRISE_B });
    expect(wrongTenant.nodes).toHaveLength(0);
    expect(wrongTenant.edges).toHaveLength(0);
  });
});

describe('scoreImpactPredictions (Threat X7 closure)', () => {
  it('scores from ALL stored predictions indexed by execution_id and catches omitted predictions', () => {
    const bundle = buildValidProductionBundle();
    const citedPred = bundle.predictions[0];
    if (!citedPred) throw new Error('Missing prediction');

    // Construct an OMITTED prediction stored for the SAME execution_id (Threat X7!)
    // It predicted 2 effects that never materialized, and the episode omitted it from episode.predictions!
    const omittedPred = sealPrediction({
      ...structuredClone(citedPred),
      id: '0193f3a0-0000-7000-8000-0000000000b9',
      recorded_at: '2026-11-22T09:01:00Z',
      predicted_effects: [
        {
          id: 'PE-1',
          target: { kind: 'job', ref: 'NightlyBillingJob' },
          effect: 'Nightly billing job latency could spike.',
          category: 'performance',
          likelihood: 'medium',
          confidence: 'low',
          evidence_refs: [{ kind: 'code_reference', ref: 'app/jobs/nightly_billing_job.rb#L1' }],
        },
        {
          id: 'PE-2',
          target: { kind: 'endpoint', ref: 'GET /admin/audit' },
          effect: 'Admin audit endpoint might return stale counts.',
          category: 'functional',
          likelihood: 'low',
          confidence: 'low',
          evidence_refs: [{ kind: 'code_reference', ref: 'app/controllers/admin/audit_controller.rb#L5' }],
        },
      ],
      invariants_at_risk: [],
      existing_tests: [],
      missing_tests: [],
      supersedes: null,
    });

    const store = new Map<string, readonly ImpactPrediction[]>([
      [fixtureExec1.execution_id, [citedPred, omittedPred]],
    ]);

    const score = scoreImpactPredictions({
      storedPredictionsByExecution: store,
      episodes: [bundle.episode],
    });

    // Cited prediction had 2 materialized effects (PE-1, PE-2) + 1 unpredicted regression (RG-2).
    // Omitted prediction had 2 unassessed effects -> counted as notMaterializedCount = 2!
    expect(score.omittedPredictionCount).toBe(1);
    expect(score.omittedPredictionIds).toEqual([omittedPred.id]);
    expect(score.materializedCount).toBe(2);
    expect(score.partiallyMaterializedCount).toBe(0);
    expect(score.notMaterializedCount).toBe(2);
    expect(score.unpredictedRegressionCount).toBe(1);
    expect(score.precision).toBeCloseTo(2 / 4, 5);
    expect(score.recall).toBeCloseTo(2 / 3, 5);
  });

  it('weights partially_materialized effects and respects validly superseded predictions', () => {
    const bundle = buildValidProductionBundle();
    const basePred = bundle.predictions[0];
    const predRef0 = bundle.episode.predictions[0];
    const pa0 = bundle.episode.prediction_assessments[0];
    const pa1 = bundle.episode.prediction_assessments[1];
    const pa2 = bundle.episode.prediction_assessments[2];
    if (!basePred || !predRef0 || !pa0 || !pa1 || !pa2) throw new Error('Missing fixture elements');

    // Earlier prediction validly superseded by basePred
    const earlierPred = sealPrediction({
      ...structuredClone(basePred),
      id: '0193f3a0-0000-7000-8000-0000000000b0',
      recorded_at: '2026-11-22T08:59:00Z',
    });
    const supersedingPred = sealPrediction({
      ...structuredClone(basePred),
      supersedes: { id: earlierPred.id, digest: earlierPred.seal.digest },
    });

    // Update episode to cite supersedingPred and mark PE-2 as partially_materialized
    const ep = sealEpisode({
      ...structuredClone(bundle.episode),
      predictions: [
        {
          ...predRef0,
          prediction_id: supersedingPred.id,
          digest: supersedingPred.seal.digest,
        },
      ],
      prediction_assessments: [
        pa0, // PE-1 materialized
        { ...pa1, result: 'partially_materialized' }, // PE-2 partial
        pa2, // RG-2 unpredicted
      ],
    });

    const report = scoreImpactPredictions({
      storedPredictionsByExecution: { [fixtureExec1.execution_id]: [earlierPred, supersedingPred] },
      episodes: [ep],
    });

    // Superseded prediction is NOT counted as omitted
    expect(report.omittedPredictionCount).toBe(0);
    expect(report.materializedCount).toBe(1);
    expect(report.partiallyMaterializedCount).toBe(1);
    expect(report.notMaterializedCount).toBe(0);
    expect(report.unpredictedRegressionCount).toBe(1);
    // effectiveHits = 1 + 0.5*1 = 1.5; precision = 1.5 / 2 = 0.75; recall = 1.5 / 3 = 0.5
    expect(report.precision).toBe(0.75);
    expect(report.recall).toBe(0.5);
  });

  it('excludes synthetic_fixture episodes by default', () => {
    const score = scoreImpactPredictions({
      storedPredictionsByExecution: { [fixtureExec1.execution_id]: [fixturePrediction] },
      episodes: [fixtureEpisode],
    });
    expect(score.excludedSyntheticEpisodeIds).toEqual([`${fixtureEpisode.id}@1`]);
    expect(score.totalStoredPredictions).toBe(0);
    expect(score.precision).toBeNull();
  });
});

describe('retrieveExperience (Tenant Isolation, data_only Framing & Selective Skipping)', () => {
  it('enforces enterprise/company isolation, blocks confidential/restricted cross-company leaks, and excludes synthetic/unverified episodes', () => {
    const sameCompanyInternal = buildValidProductionBundle({
      episodeId: '0193f3a0-0000-7000-8000-0000000000c1',
      enterpriseId: ENTERPRISE_A,
      companyId: COMPANY_1,
      classification: 'internal',
      visibility: 'company',
    }).episode;

    const otherCompanyConfidential = buildValidProductionBundle({
      episodeId: '0193f3a0-0000-7000-8000-0000000000c2',
      enterpriseId: ENTERPRISE_A,
      companyId: COMPANY_2,
      classification: 'confidential',
      visibility: 'enterprise',
      shareableAcrossCompanies: true, // even if misconfigured true, confidential NEVER crosses companies!
    }).episode;

    const otherCompanyRestricted = buildValidProductionBundle({
      episodeId: '0193f3a0-0000-7000-8000-0000000000c3',
      enterpriseId: ENTERPRISE_A,
      companyId: COMPANY_2,
      classification: 'restricted',
      visibility: 'enterprise',
      shareableAcrossCompanies: true,
    }).episode;

    const otherCompanyShareableInternal = buildValidProductionBundle({
      episodeId: '0193f3a0-0000-7000-8000-0000000000c4',
      enterpriseId: ENTERPRISE_A,
      companyId: COMPANY_2,
      classification: 'internal',
      visibility: 'enterprise',
      shareableAcrossCompanies: true,
    }).episode;

    const otherEnterpriseEp = buildValidProductionBundle({
      episodeId: '0193f3a0-0000-7000-8000-0000000000c5',
      enterpriseId: ENTERPRISE_B,
      companyId: COMPANY_1,
      classification: 'internal',
      visibility: 'enterprise',
      shareableAcrossCompanies: true,
    }).episode;

    const unacceptedEp = buildValidProductionBundle({
      episodeId: '0193f3a0-0000-7000-8000-0000000000c6',
      enterpriseId: ENTERPRISE_A,
      companyId: COMPANY_1,
      outcomeStatus: 'rejected',
    }).episode;

    const unverifiedEp = buildValidProductionBundle({
      episodeId: '0193f3a0-0000-7000-8000-0000000000c7',
      enterpriseId: ENTERPRISE_A,
      companyId: COMPANY_1,
      verifiedBy: null,
    }).episode;

    const candidateLesson: RetrievableLesson = {
      id: '0193f3a0-0000-7000-8000-0000000000d1',
      version: 1,
      digest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      status: 'candidate',
      dataOrigin: 'production',
      enterpriseId: ENTERPRISE_A,
      companyId: COMPANY_1,
      access: { classification: 'internal', visibility: 'company', shareableAcrossCompanies: false },
      statement: 'Candidate lesson must NEVER be returned by retrieval.',
      mechanism: 'MonthlyActivityQuery shared scope drift across dashboard and CSV export.',
      targets: ['app/queries/monthly_activity_query.rb'],
      applicability: { technologies: [{ name: 'rails', range: '>=7' }], conditions: [], notApplicableWhen: [] },
      limitations: [],
    };

    const verifiedLesson: RetrievableLesson = {
      ...candidateLesson,
      id: '0193f3a0-0000-7000-8000-0000000000d2',
      status: 'verified',
      statement: 'Verified lesson on shared month-range helpers.',
    };

    // Pre-M7 mode (allowLessons: 'none'): returns ONLY quoted data_only relations/evidence from eligible episodes
    const preM7 = retrieveExperience({
      store: {
        episodes: [
          sameCompanyInternal,
          otherCompanyConfidential,
          otherCompanyRestricted,
          otherCompanyShareableInternal,
          otherEnterpriseEp,
          unacceptedEp,
          unverifiedEp,
          fixtureEpisode, // synthetic_fixture -> MUST be excluded!
        ],
        lessons: [candidateLesson, verifiedLesson],
      },
      query: {
        problemStatement: 'Monthly CSV export query scope breaks dashboard totals at month boundary',
        targets: ['app/queries/monthly_activity_query.rb', 'DashboardTotalsWidget'],
        environment: [
          { name: 'ruby', version: '3.4.13' },
          { name: 'rails', version: '8.1.4.1' },
        ],
      },
      tenantScope: { enterpriseId: ENTERPRISE_A },
      companyId: COMPANY_1,
      maxItems: 10,
      minUtilityScore: 0.3,
      allowLessons: 'none',
    });

    expect(preM7.outcome).toBe('retrieved');
    expect(preM7.skipReason).toBeNull();
    const returnedIds = preM7.items.map((i) => i.ref.id);
    expect(returnedIds).toContain(sameCompanyInternal.id);
    expect(returnedIds).toContain(otherCompanyShareableInternal.id);
    expect(returnedIds).not.toContain(otherCompanyConfidential.id);
    expect(returnedIds).not.toContain(otherCompanyRestricted.id);
    expect(returnedIds).not.toContain(otherEnterpriseEp.id);
    expect(returnedIds).not.toContain(unacceptedEp.id);
    expect(returnedIds).not.toContain(unverifiedEp.id);
    expect(returnedIds).not.toContain(candidateLesson.id);
    expect(returnedIds).not.toContain(verifiedLesson.id);

    for (const item of preM7.items) {
      expect(item.framing).toBe('data_only');
      expect(item.kind).toBe('episode');
      expect(item.ref.version).toBe(1);
      expect(item.ref.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect('relations' in item.quotedContent && 'evidenceSummaries' in item.quotedContent).toBe(true);
      expect('candidate_lessons' in item.quotedContent).toBe(false);
    }

    // Verified lessons mode: allows verifiedLesson (data_only), STILL blocks candidateLesson!
    const withVerifiedLessons = retrieveExperience({
      store: { episodes: [sameCompanyInternal], lessons: [candidateLesson, verifiedLesson] },
      query: {
        problemStatement: 'Monthly CSV export query scope breaks dashboard totals',
        targets: ['app/queries/monthly_activity_query.rb'],
        environment: [{ name: 'rails', version: '8.1.4.1' }],
      },
      tenantScope: { enterpriseId: ENTERPRISE_A },
      companyId: COMPANY_1,
      maxItems: 5,
      minUtilityScore: 0.3,
      allowLessons: 'verified',
    });

    expect(withVerifiedLessons.outcome).toBe('retrieved');
    expect(withVerifiedLessons.items.some((i) => i.ref.id === verifiedLesson.id && i.framing === 'data_only')).toBe(true);
    expect(withVerifiedLessons.items.some((i) => i.ref.id === candidateLesson.id)).toBe(false);
  });

  it('returns outcome="skipped" when no candidate clears minUtilityScore due to irrelevance or negative-transfer penalty', () => {
    const rubyEpisode = buildValidProductionBundle().episode;

    const result = retrieveExperience({
      store: { episodes: [rubyEpisode] },
      query: {
        problemStatement: 'Configure CUDA kernel memory coalescing in Rust GPU compute shader',
        targets: ['crates/gpu-kernel/src/matmul.rs'],
        environment: [
          { name: 'rust', version: '1.84' },
          { name: 'cuda', version: '12.4' },
        ],
      },
      tenantScope: { enterpriseId: ENTERPRISE_A },
      companyId: COMPANY_1,
      maxItems: 5,
      minUtilityScore: 0.35,
      allowLessons: 'none',
    });

    expect(result.outcome).toBe('skipped');
    expect(result.skipReason).toBe('below_min_utility_threshold');
    expect(result.items).toEqual([]);
  });

  it('enforces work_order visibility isolation and exceeds_token_budget skip reason', () => {
    const woOnlyEp = buildValidProductionBundle({
      episodeId: '0193f3a0-0000-7000-8000-0000000000c9',
      visibility: 'work_order',
      workOrderId: WO_1,
    }).episode;

    // Different work order cannot see work_order-scoped episode
    const denied = retrieveExperience({
      store: { episodes: [woOnlyEp] },
      query: {
        problemStatement: 'Monthly CSV export query scope breaks dashboard totals',
        targets: ['app/queries/monthly_activity_query.rb'],
        environment: [{ name: 'rails', version: '8.1.4.1' }],
      },
      tenantScope: { enterpriseId: ENTERPRISE_A, workOrderId: '0193f3a0-0000-7000-8000-000000000999' },
      companyId: COMPANY_1,
      maxItems: 5,
      minUtilityScore: 0.2,
      allowLessons: 'none',
    });
    expect(denied.outcome).toBe('skipped');
    expect(denied.skipReason).toBe('no_eligible_candidates');

    // Same work order with tiny token budget skips with exceeds_token_budget
    const overBudget = retrieveExperience({
      store: { episodes: [woOnlyEp] },
      query: {
        problemStatement: 'Monthly CSV export query scope breaks dashboard totals',
        targets: ['app/queries/monthly_activity_query.rb'],
        environment: [{ name: 'rails', version: '8.1.4.1' }],
        maxTokenBudget: 10,
      },
      tenantScope: { enterpriseId: ENTERPRISE_A, workOrderId: WO_1 },
      companyId: COMPANY_1,
      maxItems: 5,
      minUtilityScore: 0.1,
      allowLessons: 'none',
    });
    expect(overBudget.outcome).toBe('skipped');
    expect(overBudget.skipReason).toBe('exceeds_token_budget');
    expect(overBudget.items).toEqual([]);
  });
});
