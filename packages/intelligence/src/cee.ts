import {
  checkEpisode,
  checkExecutionMetadata,
  checkPrediction,
  digestOf,
  STRONG_CAUSAL_EVIDENCE,
  type InvariantProblem,
} from '@aeos/contracts';

// ---------------------------------------------------------------------------
// Contract-aligned types (aeos.experience-episode/v1, impact-prediction/v1,
// execution-metadata/v1 — ADR-0012)
// ---------------------------------------------------------------------------

export type DataOrigin = 'production' | 'research' | 'synthetic_fixture';
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type EvidenceLevel = 'observation' | 'hypothesis' | 'supported' | 'refuted' | 'inconclusive';
export type AccessClassification = 'internal' | 'confidential' | 'restricted';
export type AccessVisibility = 'work_order' | 'company' | 'enterprise';
export type StepKind = 'action' | 'observation' | 'verification' | 'repair' | 'decision';
export type NodeKind =
  | 'step'
  | 'component'
  | 'invariant'
  | 'test'
  | 'regression'
  | 'lesson'
  | 'episode'
  | 'prediction'
  | 'predicted_effect';

export const RELATION_TYPES = [
  'depends_on',
  'modified_by',
  'potentially_affects',
  'observed_after',
  'hypothesized_cause_of',
  'supported_cause_of',
  'violates_invariant',
  'detected_by_test',
  'prevented_by_test',
  'resolved_by',
  'contradicts_experience',
  'generalizes_to',
] as const;

export type RelationType = (typeof RELATION_TYPES)[number];

export type EvidenceKind =
  | 'test_run'
  | 'build'
  | 'static_analysis'
  | 'diff'
  | 'log_excerpt'
  | 'reproduction'
  | 'patch_reversal'
  | 'baseline_comparison'
  | 'before_after_test'
  | 'dependency_analysis'
  | 'review'
  | 'measurement';

export type PredictionAssessmentResult =
  | 'materialized'
  | 'partially_materialized'
  | 'not_materialized'
  | 'unpredicted';

export interface Seal {
  readonly algorithm: 'sha256-canonical-json';
  readonly digest: string;
}

export interface TargetRef {
  readonly kind: 'file' | 'module' | 'endpoint' | 'table' | 'job' | 'config' | 'contract' | 'ui_component';
  readonly ref: string;
}

export interface PredictedEffect {
  readonly id: string;
  readonly target: TargetRef;
  readonly effect: string;
  readonly category: 'functional' | 'data_integrity' | 'api_contract' | 'security' | 'performance' | 'operational';
  readonly likelihood: 'low' | 'medium' | 'high';
  readonly confidence: 'low' | 'medium' | 'high';
  readonly evidence_refs: readonly { readonly kind: string; readonly ref: string }[];
}

export interface InvariantAtRisk {
  readonly id: string;
  readonly statement: string;
  readonly source: 'business_rule' | 'db_constraint' | 'api_contract' | 'security_policy' | 'test' | 'documentation';
}

export interface ImpactPrediction {
  readonly schema: 'aeos.impact-prediction/v1';
  readonly id: string;
  readonly scope: {
    readonly enterprise_id: string;
    readonly company_id: string | null;
    readonly company_key: string | null;
    readonly work_order_id: string | null;
    readonly execution_id: string;
  };
  readonly recorded_at: string;
  readonly recorded_by: {
    readonly handle: string;
    readonly agent_id: string | null;
  };
  readonly risk_level: RiskLevel;
  readonly depth: 'light' | 'standard' | 'deep';
  readonly change_summary: string;
  readonly repository_revision: string;
  readonly targets: readonly TargetRef[];
  readonly predicted_effects: readonly PredictedEffect[];
  readonly invariants_at_risk: readonly InvariantAtRisk[];
  readonly existing_tests: readonly { readonly ref: string; readonly covers: readonly string[] }[];
  readonly missing_tests: readonly { readonly description: string; readonly would_detect: readonly string[] }[];
  readonly uncertainty: string;
  readonly supersedes: { readonly id: string; readonly digest: string } | null;
  readonly seal: Seal;
}

export interface ExecutionMetadata {
  readonly schema: 'aeos.execution-metadata/v1';
  readonly execution_id: string;
  readonly started_at: string;
  readonly ended_at: string | null;
  readonly scope: {
    readonly enterprise_id: string;
    readonly company_id: string | null;
    readonly company_key: string | null;
    readonly agent_handle: string;
    readonly agent_id: string | null;
    readonly work_order_id: string | null;
  };
  readonly backend: {
    readonly key: string;
    readonly contract: 'model_execution' | 'agent_session';
    readonly client_version: string | null;
  };
  readonly model: {
    readonly provider: string;
    readonly requested: string;
    readonly resolved: string | null;
    readonly pinned: boolean;
    readonly parameters?: Readonly<Record<string, string | number | boolean>>;
  };
  readonly harness: {
    readonly name: string;
    readonly version: string;
    readonly prompt_template_digest?: string | null;
    readonly tools: readonly string[];
    readonly memory_mode: 'none' | 'episodic' | 'experience_graph' | 'consequence_aware' | 'other';
    readonly experience_refs: readonly {
      readonly kind: 'episode' | 'lesson';
      readonly id: string;
      readonly version: number;
      readonly digest: string;
      readonly disclosure_level: 'insight' | 'relations' | 'evidence' | 'trace';
    }[];
    readonly skip_experience: boolean;
    readonly standards_lock_digest: string | null;
  };
  readonly repository: {
    readonly ref: string;
    readonly revision: string;
    readonly dirty: boolean;
  };
  readonly environment: {
    readonly os: string;
    readonly arch: string;
    readonly runtimes: readonly { readonly name: string; readonly version: string }[];
    readonly container_image_digest?: string | null;
  };
  readonly budgets: {
    readonly token_limit: number | null;
    readonly cost_limit: string | null;
    readonly currency: string;
    readonly max_wall_clock_minutes: number;
    readonly max_retries: number;
  };
  readonly usage: readonly {
    readonly kind: string;
    readonly amount: string | null;
    readonly unit: string;
    readonly measurement: 'actual' | 'estimated' | 'allocated_subscription' | 'unknown';
    readonly source: 'provider_telemetry' | 'runner_measurement' | 'control_plane_estimate' | 'manual';
    readonly phase: string;
    readonly rate_card_ref?: string | null;
  }[];
  readonly research: {
    readonly data_origin: DataOrigin;
    readonly experiment_id: string | null;
    readonly condition: string | null;
    readonly track: 'model_capability' | 'adaptive_agent' | null;
    readonly seed: number | null;
  };
}

export interface EpisodeNodeRef {
  readonly kind: NodeKind;
  readonly ref: string;
}

export interface EpisodeTimelineStep {
  readonly id: string;
  readonly kind: StepKind;
  readonly at: string;
  readonly actor: string;
  readonly execution_id: string | null;
  readonly summary: string;
  readonly targets: readonly string[];
  readonly patch_ref: string | null;
  readonly evidence_refs: readonly string[];
}

export interface EpisodeEvidence {
  readonly id: string;
  readonly kind: EvidenceKind;
  readonly ref: string;
  readonly digest: string | null;
  readonly command: string | null;
  readonly exit_code: number | null;
  readonly summary: string;
  readonly captured_at: string;
  readonly produced_by: {
    readonly type: 'tool' | 'agent' | 'human' | 'external';
    readonly execution_id: string | null;
    readonly tool: string | null;
  };
  readonly paired_runs?: readonly {
    readonly revision: string;
    readonly command: string;
    readonly exit_code: number;
    readonly output_digest: string;
  }[];
}

export interface EpisodeRelation {
  readonly id: string;
  readonly type: RelationType;
  readonly from: EpisodeNodeRef;
  readonly to: EpisodeNodeRef;
  readonly evidence_level: EvidenceLevel;
  readonly evidence_refs: readonly string[];
  readonly rationale: string;
  readonly asserted_by: {
    readonly type: 'agent' | 'human' | 'tool' | 'system';
    readonly id: string;
  };
}

export interface EpisodeRegression {
  readonly id: string;
  readonly description: string;
  readonly detected_by: string;
  readonly status: 'open' | 'resolved' | 'accepted_risk';
  readonly related_relations: readonly string[];
}

export interface EpisodePredictionAssessment {
  readonly id: string;
  readonly ref: string;
  readonly result: PredictionAssessmentResult;
  readonly regression_refs: readonly string[];
  readonly evidence_refs: readonly string[];
}

export interface EpisodeCandidateLesson {
  readonly id: string;
  readonly status: 'candidate';
  readonly statement: string;
  readonly mechanism: string;
  readonly evidence_level: 'hypothesis' | 'supported';
  readonly supporting_relations: readonly string[];
  readonly applicability: {
    readonly technologies: readonly { readonly name: string; readonly range?: string }[];
    readonly conditions: readonly string[];
    readonly not_applicable_when: readonly string[];
  };
  readonly limitations: readonly string[];
}

export interface ExperienceEpisode {
  readonly schema: 'aeos.experience-episode/v1';
  readonly id: string;
  readonly recorded_at: string;
  readonly data_origin: DataOrigin;
  readonly governing_risk: RiskLevel;
  readonly scope: {
    readonly enterprise_id: string;
    readonly company_id: string | null;
    readonly company_key: string | null;
    readonly project_key: string | null;
    readonly work_order_id: string | null;
    readonly repository: {
      readonly ref: string;
      readonly base_revision: string;
      readonly final_revision: string | null;
    };
  };
  readonly agents: readonly {
    readonly handle: string;
    readonly agent_id: string | null;
    readonly role_key: string | null;
    readonly participation: 'author' | 'repairer' | 'reviewer' | 'advisor';
  }[];
  readonly executions: readonly {
    readonly execution_id: string;
    readonly agent_handle: string;
    readonly backend_key: string;
    readonly model_resolved: string | null;
    readonly harness_version: string;
    readonly metadata_digest: string;
  }[];
  readonly problem: {
    readonly statement: string;
    readonly requirement_refs: readonly string[];
    readonly constraints: readonly string[];
    readonly environment: readonly { readonly name: string; readonly version: string | null }[];
  };
  readonly predictions: readonly {
    readonly prediction_id: string;
    readonly digest: string;
    readonly recorded_at: string;
    readonly received_at: string | null;
  }[];
  readonly prediction_assessments: readonly EpisodePredictionAssessment[];
  readonly timeline: readonly EpisodeTimelineStep[];
  readonly evidence: readonly EpisodeEvidence[];
  readonly relations: readonly EpisodeRelation[];
  readonly regressions: readonly EpisodeRegression[];
  readonly outcome: {
    readonly status: 'accepted' | 'rejected' | 'abandoned' | 'partially_resolved';
    readonly verification: readonly {
      readonly criterion_ref: string;
      readonly result: 'pass' | 'fail' | 'not_verified';
      readonly evidence_refs: readonly string[];
    }[];
    readonly verified_by: string | null;
  };
  readonly candidate_lessons: readonly EpisodeCandidateLesson[];
  readonly known_limitations: readonly string[];
  readonly usage: readonly {
    readonly execution_id: string | null;
    readonly kind: string;
    readonly amount: string | null;
    readonly unit: string;
    readonly measurement: 'actual' | 'estimated' | 'allocated_subscription' | 'unknown';
    readonly source: 'provider_telemetry' | 'runner_measurement' | 'control_plane_estimate' | 'manual';
    readonly phase: 'validation' | 'learning' | 'storage';
    readonly rate_card_ref?: string | null;
  }[];
  readonly access: {
    readonly classification: AccessClassification;
    readonly visibility: AccessVisibility;
    readonly shareable_across_companies: boolean;
  };
  readonly retention: {
    readonly policy: string;
    readonly retain_until: string | null;
    readonly legal_hold: boolean;
  };
  readonly redaction: {
    readonly applied: boolean;
    readonly redactor: string | null;
    readonly redacted_kinds: readonly string[];
  };
  readonly provenance: {
    readonly version: number;
    readonly recorded_by: {
      readonly type: 'human' | 'ai' | 'service' | 'system';
      readonly id: string;
    };
    readonly source: string;
    readonly supersedes: {
      readonly episode_id: string;
      readonly version: number;
      readonly digest: string;
    } | null;
  };
  readonly seal: Seal;
}

export interface EpisodeValidationContext {
  readonly predictions: readonly ImpactPrediction[];
  readonly metadata: readonly ExecutionMetadata[];
}

// ---------------------------------------------------------------------------
// ExperienceGraph (M8, ADR-0012 §6)
// ---------------------------------------------------------------------------

export type ExperienceGraphErrorCode =
  | 'synthetic_fixture_rejected'
  | 'invalid_schema'
  | 'duplicate_episode'
  | 'prediction_invariant_failed'
  | 'metadata_invariant_failed'
  | 'episode_invariant_failed';

export class ExperienceGraphError extends Error {
  readonly code: ExperienceGraphErrorCode;
  readonly problems: readonly InvariantProblem[];

  constructor(code: ExperienceGraphErrorCode, message: string, problems: readonly InvariantProblem[] = []) {
    super(message);
    this.name = 'ExperienceGraphError';
    this.code = code;
    this.problems = problems;
  }
}

export interface GraphNode {
  readonly id: string;
  readonly kind: NodeKind;
  readonly ref: string;
  readonly label: string;
  readonly episodeKeys: readonly string[];
  readonly enterpriseIds: readonly string[];
  readonly companyIds: readonly (string | null)[];
  readonly attributes: Readonly<Record<string, unknown>>;
}

export interface GraphEdge {
  readonly id: string;
  readonly relationId: string;
  readonly type: RelationType;
  readonly from: string;
  readonly to: string;
  readonly evidenceLevel: EvidenceLevel;
  readonly evidenceRefs: readonly string[];
  readonly rationale: string;
  readonly assertedBy: { readonly type: string; readonly id: string };
  readonly episodeKey: string;
  readonly episodeId: string;
  readonly episodeVersion: number;
  readonly episodeDigest: string;
  readonly enterpriseId: string;
  readonly companyId: string | null;
}

export interface ConsequenceChainHop {
  readonly phase: 'action' | 'consequence' | 'repair' | 'secondary_consequence' | 'resolution' | 'invariant' | 'prevention';
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly relationType: RelationType | 'detected_at' | 'followed_by_repair';
  readonly evidenceLevel: EvidenceLevel | 'structural';
  readonly evidenceRefs: readonly string[];
  readonly summary: string;
}

export interface RegressionChainDetail {
  readonly regressionId: string;
  readonly description: string;
  readonly status: 'open' | 'resolved' | 'accepted_risk';
  readonly detectedByStepId: string;
  readonly causedByStepIds: readonly string[];
  readonly causedByEvidenceLevels: readonly EvidenceLevel[];
  readonly resolvedByStepIds: readonly string[];
  readonly preventedByTests: readonly string[];
}

export interface ConsequenceChain {
  readonly episodeKey: string;
  readonly episodeId: string;
  readonly episodeVersion: number;
  readonly episodeDigest: string;
  readonly problemStatement: string;
  readonly hops: readonly ConsequenceChainHop[];
  readonly regressions: readonly RegressionChainDetail[];
  readonly hasMultiStepConsequenceChain: boolean;
  readonly allRegressionsResolved: boolean;
}

export interface RelationPath {
  readonly nodeIds: readonly string[];
  readonly edges: readonly GraphEdge[];
}

export interface SubgraphQuery {
  readonly target?: string;
  readonly component?: string;
  readonly invariant?: string;
  readonly enterpriseId?: string;
  readonly companyId?: string | null;
  readonly relationTypes?: readonly RelationType[];
  readonly maxDepth?: number;
}

export interface ExperienceSubgraph {
  readonly seedNodeIds: readonly string[];
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly episodeKeys: readonly string[];
}

export interface ExperienceGraphOptions {
  readonly allowSyntheticFixtures?: boolean;
}

const RELATION_TYPE_SET: ReadonlySet<string> = new Set(RELATION_TYPES);
const LOCAL_NODE_KINDS: ReadonlySet<NodeKind> = new Set(['step', 'regression', 'lesson']);

function episodeKeyOf(episode: Pick<ExperienceEpisode, 'id' | 'provenance'>): string {
  return `${episode.id}@${episode.provenance.version}`;
}

function canonicalNodeId(episodeKey: string, node: EpisodeNodeRef): string {
  if (LOCAL_NODE_KINDS.has(node.kind)) {
    return `${episodeKey}::${node.kind}:${node.ref}`;
  }
  return `${node.kind}:${node.ref}`;
}

interface MutableGraphNode {
  id: string;
  kind: NodeKind;
  ref: string;
  label: string;
  episodeKeys: Set<string>;
  enterpriseIds: Set<string>;
  companyIds: Set<string | null>;
  attributes: Record<string, unknown>;
}

export class ExperienceGraph {
  private readonly allowSyntheticFixtures: boolean;
  private readonly episodes = new Map<string, ExperienceEpisode>();
  private readonly episodePredictions = new Map<string, readonly ImpactPrediction[]>();
  private readonly nodes = new Map<string, MutableGraphNode>();
  private readonly edges: GraphEdge[] = [];
  private readonly outgoing = new Map<string, GraphEdge[]>();
  private readonly incoming = new Map<string, GraphEdge[]>();
  private readonly targetIndex = new Map<string, Set<string>>();

  constructor(options: ExperienceGraphOptions = {}) {
    this.allowSyntheticFixtures = options.allowSyntheticFixtures ?? false;
  }

  ingestEpisode(episode: ExperienceEpisode, context: EpisodeValidationContext): { episodeKey: string; edgeCount: number } {
    if (episode.schema !== 'aeos.experience-episode/v1') {
      throw new ExperienceGraphError('invalid_schema', `Expected aeos.experience-episode/v1, got ${String(episode.schema)}`);
    }

    if (episode.data_origin === 'synthetic_fixture' && !this.allowSyntheticFixtures) {
      throw new ExperienceGraphError(
        'synthetic_fixture_rejected',
        `Episode ${episode.id} has data_origin "synthetic_fixture" and cannot be ingested outside fixture-test mode`,
      );
    }

    const epKey = episodeKeyOf(episode);
    if (this.episodes.has(epKey)) {
      throw new ExperienceGraphError('duplicate_episode', `Episode ${epKey} is already present in the graph`);
    }

    // Validate predictions and execution metadata via @aeos/contracts before checkEpisode
    for (const prediction of context.predictions) {
      const predProblems = checkPrediction(prediction as unknown as Record<string, unknown>);
      if (predProblems.length > 0) {
        throw new ExperienceGraphError(
          'prediction_invariant_failed',
          `Prediction ${prediction.id} failed invariants: ${predProblems.map((p) => p.code).join(', ')}`,
          predProblems,
        );
      }
    }

    for (const meta of context.metadata) {
      const metaProblems = checkExecutionMetadata(meta as unknown as Record<string, unknown>);
      if (metaProblems.length > 0) {
        throw new ExperienceGraphError(
          'metadata_invariant_failed',
          `Execution metadata ${meta.execution_id} failed invariants: ${metaProblems.map((p) => p.code).join(', ')}`,
          metaProblems,
        );
      }
    }

    const episodeProblems = checkEpisode(episode as unknown as Record<string, unknown>, {
      predictions: context.predictions as unknown as Record<string, unknown>[],
      metadata: context.metadata as unknown as Record<string, unknown>[],
    });
    if (episodeProblems.length > 0) {
      throw new ExperienceGraphError(
        'episode_invariant_failed',
        `Episode ${epKey} failed invariants: ${episodeProblems.map((p) => p.code).join(', ')}`,
        episodeProblems,
      );
    }

    for (const rel of episode.relations) {
      if (!RELATION_TYPE_SET.has(rel.type)) {
        throw new ExperienceGraphError('invalid_schema', `Unsupported relation type "${String(rel.type)}" in relation ${rel.id}`);
      }
    }

    // All checks passed — commit atomically to graph indices.
    this.episodes.set(epKey, episode);
    const referencedPredIds = new Set(episode.predictions.map((p) => p.prediction_id));
    const linkedPredictions = context.predictions.filter((p) => referencedPredIds.has(p.id));
    this.episodePredictions.set(epKey, linkedPredictions);

    const enterpriseId = episode.scope.enterprise_id;
    const companyId = episode.scope.company_id;

    // 1. Episode node
    this.upsertNode({
      id: `episode:${epKey}`,
      kind: 'episode',
      ref: epKey,
      label: episode.problem.statement,
      episodeKey: epKey,
      enterpriseId,
      companyId,
      attributes: {
        outcomeStatus: episode.outcome.status,
        verifiedBy: episode.outcome.verified_by,
        governingRisk: episode.governing_risk,
        sealDigest: episode.seal.digest,
        repository: episode.scope.repository.ref,
      },
    });

    // 2. Timeline step nodes + target indexing
    for (const step of episode.timeline) {
      const stepNodeId = canonicalNodeId(epKey, { kind: 'step', ref: step.id });
      this.upsertNode({
        id: stepNodeId,
        kind: 'step',
        ref: step.id,
        label: step.summary,
        episodeKey: epKey,
        enterpriseId,
        companyId,
        attributes: {
          stepKind: step.kind,
          at: step.at,
          actor: step.actor,
          targets: [...step.targets],
          evidenceRefs: [...step.evidence_refs],
        },
      });
      for (const target of step.targets) {
        this.indexTarget(target, stepNodeId);
        const compNodeId = canonicalNodeId(epKey, { kind: 'component', ref: target });
        this.upsertNode({
          id: compNodeId,
          kind: 'component',
          ref: target,
          label: target,
          episodeKey: epKey,
          enterpriseId,
          companyId,
          attributes: { observedInSteps: [stepNodeId] },
        });
        this.indexTarget(target, compNodeId);
      }
    }

    // 3. Regression nodes
    for (const regression of episode.regressions) {
      const rgNodeId = canonicalNodeId(epKey, { kind: 'regression', ref: regression.id });
      this.upsertNode({
        id: rgNodeId,
        kind: 'regression',
        ref: regression.id,
        label: regression.description,
        episodeKey: epKey,
        enterpriseId,
        companyId,
        attributes: {
          detectedBy: regression.detected_by,
          status: regression.status,
          relatedRelations: [...regression.related_relations],
        },
      });
      const detectedStep = episode.timeline.find((s) => s.id === regression.detected_by);
      if (detectedStep) {
        for (const target of detectedStep.targets) {
          this.indexTarget(target, rgNodeId);
        }
      }
    }

    // 4. Prediction, predicted_effect, and invariant nodes from linked sealed predictions
    for (const prediction of linkedPredictions) {
      const predNodeId = canonicalNodeId(epKey, { kind: 'prediction', ref: prediction.id });
      this.upsertNode({
        id: predNodeId,
        kind: 'prediction',
        ref: prediction.id,
        label: prediction.change_summary,
        episodeKey: epKey,
        enterpriseId,
        companyId,
        attributes: {
          riskLevel: prediction.risk_level,
          depth: prediction.depth,
          sealDigest: prediction.seal.digest,
        },
      });
      for (const target of prediction.targets) {
        this.indexTarget(target.ref, predNodeId);
      }
      for (const effect of prediction.predicted_effects) {
        const qualRef = `${prediction.id}#${effect.id}`;
        const peNodeId = canonicalNodeId(epKey, { kind: 'predicted_effect', ref: qualRef });
        this.upsertNode({
          id: peNodeId,
          kind: 'predicted_effect',
          ref: qualRef,
          label: effect.effect,
          episodeKey: epKey,
          enterpriseId,
          companyId,
          attributes: {
            target: effect.target,
            category: effect.category,
            likelihood: effect.likelihood,
            confidence: effect.confidence,
          },
        });
        this.indexTarget(effect.target.ref, peNodeId);
      }
      for (const inv of prediction.invariants_at_risk) {
        const qualRef = `${prediction.id}#${inv.id}`;
        const invNodeId = canonicalNodeId(epKey, { kind: 'invariant', ref: qualRef });
        this.upsertNode({
          id: invNodeId,
          kind: 'invariant',
          ref: qualRef,
          label: inv.statement,
          episodeKey: epKey,
          enterpriseId,
          companyId,
          attributes: {
            localId: inv.id,
            source: inv.source,
            statement: inv.statement,
          },
        });
      }
    }

    // 5. Candidate lesson nodes (always tagged candidate)
    for (const lesson of episode.candidate_lessons) {
      const lessonNodeId = canonicalNodeId(epKey, { kind: 'lesson', ref: lesson.id });
      this.upsertNode({
        id: lessonNodeId,
        kind: 'lesson',
        ref: lesson.id,
        label: lesson.statement,
        episodeKey: epKey,
        enterpriseId,
        companyId,
        attributes: {
          status: 'candidate',
          evidenceLevel: lesson.evidence_level,
          mechanism: lesson.mechanism,
        },
      });
    }

    // 6. Explicit typed edges for all 12 relation types
    for (const relation of episode.relations) {
      const fromId = canonicalNodeId(epKey, relation.from);
      const toId = canonicalNodeId(epKey, relation.to);

      if (!this.nodes.has(fromId)) {
        this.upsertNode({
          id: fromId,
          kind: relation.from.kind,
          ref: relation.from.ref,
          label: relation.from.ref,
          episodeKey: epKey,
          enterpriseId,
          companyId,
          attributes: {},
        });
      }
      if (!this.nodes.has(toId)) {
        this.upsertNode({
          id: toId,
          kind: relation.to.kind,
          ref: relation.to.ref,
          label: relation.to.ref,
          episodeKey: epKey,
          enterpriseId,
          companyId,
          attributes: {},
        });
      }

      if (relation.from.kind === 'component' || relation.from.kind === 'test') {
        this.indexTarget(relation.from.ref, fromId);
      }
      if (relation.to.kind === 'component' || relation.to.kind === 'test') {
        this.indexTarget(relation.to.ref, toId);
      }

      const edge: GraphEdge = {
        id: `${epKey}::${relation.id}`,
        relationId: relation.id,
        type: relation.type,
        from: fromId,
        to: toId,
        evidenceLevel: relation.evidence_level,
        evidenceRefs: [...relation.evidence_refs],
        rationale: relation.rationale,
        assertedBy: { ...relation.asserted_by },
        episodeKey: epKey,
        episodeId: episode.id,
        episodeVersion: episode.provenance.version,
        episodeDigest: episode.seal.digest,
        enterpriseId,
        companyId,
      };
      this.edges.push(edge);
      const outList = this.outgoing.get(fromId) ?? [];
      outList.push(edge);
      this.outgoing.set(fromId, outList);

      const inList = this.incoming.get(toId) ?? [];
      inList.push(edge);
      this.incoming.set(toId, inList);
    }

    return { episodeKey: epKey, edgeCount: episode.relations.length };
  }

  getEpisodes(): readonly ExperienceEpisode[] {
    return [...this.episodes.values()];
  }

  getNodes(): readonly GraphNode[] {
    return [...this.nodes.values()].map((n) => this.freezeNode(n));
  }

  getEdges(filter?: {
    readonly type?: RelationType | readonly RelationType[];
    readonly evidenceLevel?: EvidenceLevel | readonly EvidenceLevel[];
    readonly episodeKey?: string;
    readonly enterpriseId?: string;
  }): readonly GraphEdge[] {
    if (!filter) return [...this.edges];
    const typeSet = filter.type
      ? new Set(Array.isArray(filter.type) ? filter.type : [filter.type])
      : null;
    const levelSet = filter.evidenceLevel
      ? new Set(Array.isArray(filter.evidenceLevel) ? filter.evidenceLevel : [filter.evidenceLevel])
      : null;
    return this.edges.filter((edge) => {
      if (typeSet && !typeSet.has(edge.type)) return false;
      if (levelSet && !levelSet.has(edge.evidenceLevel)) return false;
      if (filter.episodeKey && edge.episodeKey !== filter.episodeKey) return false;
      if (filter.enterpriseId && edge.enterpriseId !== filter.enterpriseId) return false;
      return true;
    });
  }

  /**
   * Traces directed relation paths starting from `startNodeId`, optionally to `targetNodeId`.
   */
  findRelationPaths(
    startNodeId: string,
    options: {
      readonly targetNodeId?: string;
      readonly allowedTypes?: readonly RelationType[];
      readonly allowedEvidenceLevels?: readonly EvidenceLevel[];
      readonly maxDepth?: number;
    } = {},
  ): readonly RelationPath[] {
    const maxDepth = options.maxDepth ?? 6;
    const allowedTypes = options.allowedTypes ? new Set(options.allowedTypes) : null;
    const allowedLevels = options.allowedEvidenceLevels ? new Set(options.allowedEvidenceLevels) : null;
    const results: RelationPath[] = [];

    if (!this.nodes.has(startNodeId)) return results;

    const dfs = (current: string, visited: Set<string>, nodeIds: string[], edges: GraphEdge[]) => {
      if (edges.length > 0) {
        if (!options.targetNodeId || current === options.targetNodeId) {
          results.push({ nodeIds: [...nodeIds], edges: [...edges] });
        }
        if (options.targetNodeId && current === options.targetNodeId) return;
      }
      if (edges.length >= maxDepth) return;

      const out = this.outgoing.get(current) ?? [];
      for (const edge of out) {
        if (allowedTypes && !allowedTypes.has(edge.type)) continue;
        if (allowedLevels && !allowedLevels.has(edge.evidenceLevel)) continue;
        if (visited.has(edge.to)) continue;
        visited.add(edge.to);
        nodeIds.push(edge.to);
        edges.push(edge);
        dfs(edge.to, visited, nodeIds, edges);
        edges.pop();
        nodeIds.pop();
        visited.delete(edge.to);
      }
    };

    dfs(startNodeId, new Set([startNodeId]), [startNodeId], []);
    return results;
  }

  /**
   * Reconstructs multi-step causal consequence chains (Problem A -> Action A ->
   * Consequence B -> Repair B -> Consequence C -> resolved_by) across ingested episodes.
   */
  queryConsequenceChains(options: { readonly episodeKey?: string; readonly includeHypotheses?: boolean } = {}): readonly ConsequenceChain[] {
    const includeHypotheses = options.includeHypotheses ?? false;
    const targetEpisodes = options.episodeKey
      ? (() => {
          const ep = this.episodes.get(options.episodeKey);
          return ep ? [ep] : [];
        })()
      : [...this.episodes.values()];

    const chains: ConsequenceChain[] = [];

    for (const ep of targetEpisodes) {
      const epKey = episodeKeyOf(ep);
      const epNodeId = `episode:${epKey}`;
      const hops: ConsequenceChainHop[] = [];
      const epEdges = this.edges.filter((e) => e.episodeKey === epKey);
      const stepById = new Map(ep.timeline.map((s) => [s.id, s]));
      const stepIndexById = new Map(ep.timeline.map((s, idx) => [s.id, idx]));

      const firstAction = ep.timeline.find((s) => s.kind === 'action');
      if (firstAction) {
        hops.push({
          phase: 'action',
          fromNodeId: epNodeId,
          toNodeId: canonicalNodeId(epKey, { kind: 'step', ref: firstAction.id }),
          relationType: 'modified_by',
          evidenceLevel: 'structural',
          evidenceRefs: [...firstAction.evidence_refs],
          summary: firstAction.summary,
        });
      }

      const regressionDetails: RegressionChainDetail[] = [];
      let repairCausedRegression = false;

      for (const rg of ep.regressions) {
        const rgNodeId = canonicalNodeId(epKey, { kind: 'regression', ref: rg.id });
        const causalEdges = epEdges.filter(
          (e) =>
            e.to === rgNodeId &&
            (e.type === 'supported_cause_of' || (includeHypotheses && e.type === 'hypothesized_cause_of')),
        );
        const resolutionEdges = epEdges.filter((e) => e.from === rgNodeId && e.type === 'resolved_by');

        const causedByStepIds: string[] = [];
        const causedByLevels: EvidenceLevel[] = [];

        for (const ce of causalEdges) {
          const fromNode = this.nodes.get(ce.from);
          if (fromNode?.kind === 'step') {
            causedByStepIds.push(fromNode.ref);
            const causeStep = stepById.get(fromNode.ref);
            if (causeStep?.kind === 'repair') {
              repairCausedRegression = true;
            }
            hops.push({
              phase: causeStep?.kind === 'repair' ? 'secondary_consequence' : 'consequence',
              fromNodeId: ce.from,
              toNodeId: rgNodeId,
              relationType: ce.type,
              evidenceLevel: ce.evidenceLevel,
              evidenceRefs: ce.evidenceRefs,
              summary: `${fromNode.ref} -> ${rg.id}: ${ce.rationale}`,
            });
          } else {
            hops.push({
              phase: 'consequence',
              fromNodeId: ce.from,
              toNodeId: rgNodeId,
              relationType: ce.type,
              evidenceLevel: ce.evidenceLevel,
              evidenceRefs: ce.evidenceRefs,
              summary: ce.rationale,
            });
          }
          causedByLevels.push(ce.evidenceLevel);
        }

        // Link regression detection to the next chronological repair step if one exists
        const detectedIdx = stepIndexById.get(rg.detected_by);
        if (detectedIdx !== undefined) {
          const nextRepair = ep.timeline.slice(detectedIdx + 1).find((s) => s.kind === 'repair');
          if (nextRepair) {
            hops.push({
              phase: 'repair',
              fromNodeId: rgNodeId,
              toNodeId: canonicalNodeId(epKey, { kind: 'step', ref: nextRepair.id }),
              relationType: 'followed_by_repair',
              evidenceLevel: 'structural',
              evidenceRefs: [...nextRepair.evidence_refs],
              summary: `Repair step ${nextRepair.id} attempted after ${rg.id}: ${nextRepair.summary}`,
            });
          }
        }

        const resolvedByStepIds: string[] = [];
        for (const re of resolutionEdges) {
          const toNode = this.nodes.get(re.to);
          if (toNode?.kind === 'step') {
            resolvedByStepIds.push(toNode.ref);
          }
          hops.push({
            phase: 'resolution',
            fromNodeId: rgNodeId,
            toNodeId: re.to,
            relationType: 'resolved_by',
            evidenceLevel: re.evidenceLevel,
            evidenceRefs: re.evidenceRefs,
            summary: re.rationale,
          });
        }

        // Collect invariant violations and tests preventing regressions for causing steps
        const preventedByTests: string[] = [];
        for (const causeStepId of causedByStepIds) {
          const causeNodeId = canonicalNodeId(epKey, { kind: 'step', ref: causeStepId });
          const invEdges = epEdges.filter((e) => e.from === causeNodeId && e.type === 'violates_invariant');
          for (const ie of invEdges) {
            hops.push({
              phase: 'invariant',
              fromNodeId: causeNodeId,
              toNodeId: ie.to,
              relationType: 'violates_invariant',
              evidenceLevel: ie.evidenceLevel,
              evidenceRefs: ie.evidenceRefs,
              summary: ie.rationale,
            });
            const prevEdges = epEdges.filter((e) => e.from === ie.to && e.type === 'prevented_by_test');
            for (const pe of prevEdges) {
              const testNode = this.nodes.get(pe.to);
              if (testNode) preventedByTests.push(testNode.ref);
              hops.push({
                phase: 'prevention',
                fromNodeId: ie.to,
                toNodeId: pe.to,
                relationType: 'prevented_by_test',
                evidenceLevel: pe.evidenceLevel,
                evidenceRefs: pe.evidenceRefs,
                summary: pe.rationale,
              });
            }
          }
        }

        regressionDetails.push({
          regressionId: rg.id,
          description: rg.description,
          status: rg.status,
          detectedByStepId: rg.detected_by,
          causedByStepIds,
          causedByEvidenceLevels: causedByLevels,
          resolvedByStepIds,
          preventedByTests: [...new Set(preventedByTests)],
        });
      }

      chains.push({
        episodeKey: epKey,
        episodeId: ep.id,
        episodeVersion: ep.provenance.version,
        episodeDigest: ep.seal.digest,
        problemStatement: ep.problem.statement,
        hops,
        regressions: regressionDetails,
        hasMultiStepConsequenceChain: repairCausedRegression || regressionDetails.length > 1,
        allRegressionsResolved:
          regressionDetails.length > 0 && regressionDetails.every((r) => r.status === 'resolved' && r.resolvedByStepIds.length > 0),
      });
    }

    return chains;
  }

  /**
   * Looks up a subgraph by target, component, or invariant, expanding connected edges up to `maxDepth`.
   */
  querySubgraph(query: SubgraphQuery): ExperienceSubgraph {
    const maxDepth = query.maxDepth ?? 2;
    const allowedRelTypes = query.relationTypes ? new Set(query.relationTypes) : null;
    const seedIds = new Set<string>();

    const matchesTenant = (node: MutableGraphNode): boolean => {
      if (query.enterpriseId && !node.enterpriseIds.has(query.enterpriseId)) return false;
      if (query.companyId !== undefined && !node.companyIds.has(query.companyId)) return false;
      return true;
    };

    const matchSubstring = (haystack: string, needle: string): boolean =>
      haystack.toLowerCase().includes(needle.toLowerCase());

    if (query.target) {
      for (const [indexedTarget, nodeSet] of this.targetIndex.entries()) {
        if (matchSubstring(indexedTarget, query.target)) {
          for (const nodeId of nodeSet) {
            const node = this.nodes.get(nodeId);
            if (node && matchesTenant(node)) seedIds.add(nodeId);
          }
        }
      }
      for (const node of this.nodes.values()) {
        if (!matchesTenant(node)) continue;
        if (matchSubstring(node.ref, query.target) || matchSubstring(node.label, query.target)) {
          seedIds.add(node.id);
        }
      }
    }

    if (query.component) {
      for (const node of this.nodes.values()) {
        if (!matchesTenant(node)) continue;
        if (node.kind === 'component' && (matchSubstring(node.ref, query.component) || matchSubstring(node.label, query.component))) {
          seedIds.add(node.id);
        }
      }
      for (const [indexedTarget, nodeSet] of this.targetIndex.entries()) {
        if (matchSubstring(indexedTarget, query.component)) {
          for (const nodeId of nodeSet) {
            const node = this.nodes.get(nodeId);
            if (node && matchesTenant(node)) seedIds.add(nodeId);
          }
        }
      }
    }

    if (query.invariant) {
      for (const node of this.nodes.values()) {
        if (!matchesTenant(node)) continue;
        if (
          node.kind === 'invariant' &&
          (matchSubstring(node.ref, query.invariant) || matchSubstring(node.label, query.invariant))
        ) {
          seedIds.add(node.id);
        }
      }
    }

    // BFS expansion along both outgoing and incoming edges
    const visitedNodes = new Set<string>(seedIds);
    const collectedEdgeIds = new Set<string>();
    const collectedEdges: GraphEdge[] = [];
    let frontier = [...seedIds];

    for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
      const nextFrontier: string[] = [];
      for (const nodeId of frontier) {
        const incident = [...(this.outgoing.get(nodeId) ?? []), ...(this.incoming.get(nodeId) ?? [])];
        for (const edge of incident) {
          if (allowedRelTypes && !allowedRelTypes.has(edge.type)) continue;
          if (query.enterpriseId && edge.enterpriseId !== query.enterpriseId) continue;
          if (query.companyId !== undefined && edge.companyId !== query.companyId) continue;

          if (!collectedEdgeIds.has(edge.id)) {
            collectedEdgeIds.add(edge.id);
            collectedEdges.push(edge);
          }
          const neighbor = edge.from === nodeId ? edge.to : edge.from;
          if (!visitedNodes.has(neighbor)) {
            visitedNodes.add(neighbor);
            nextFrontier.push(neighbor);
          }
        }
      }
      frontier = nextFrontier;
    }

    const resultNodes: GraphNode[] = [];
    const episodeKeySet = new Set<string>();
    for (const nodeId of visitedNodes) {
      const node = this.nodes.get(nodeId);
      if (!node) continue;
      resultNodes.push(this.freezeNode(node));
      for (const epKey of node.episodeKeys) episodeKeySet.add(epKey);
    }

    return {
      seedNodeIds: [...seedIds].sort(),
      nodes: resultNodes,
      edges: collectedEdges,
      episodeKeys: [...episodeKeySet].sort(),
    };
  }

  private upsertNode(input: {
    id: string;
    kind: NodeKind;
    ref: string;
    label: string;
    episodeKey: string;
    enterpriseId: string;
    companyId: string | null;
    attributes: Record<string, unknown>;
  }): void {
    const existing = this.nodes.get(input.id);
    if (existing) {
      existing.episodeKeys.add(input.episodeKey);
      existing.enterpriseIds.add(input.enterpriseId);
      existing.companyIds.add(input.companyId);
      Object.assign(existing.attributes, input.attributes);
      return;
    }
    this.nodes.set(input.id, {
      id: input.id,
      kind: input.kind,
      ref: input.ref,
      label: input.label,
      episodeKeys: new Set([input.episodeKey]),
      enterpriseIds: new Set([input.enterpriseId]),
      companyIds: new Set([input.companyId]),
      attributes: { ...input.attributes },
    });
  }

  private indexTarget(target: string, nodeId: string): void {
    const set = this.targetIndex.get(target) ?? new Set<string>();
    set.add(nodeId);
    this.targetIndex.set(target, set);
  }

  private freezeNode(node: MutableGraphNode): GraphNode {
    return {
      id: node.id,
      kind: node.kind,
      ref: node.ref,
      label: node.label,
      episodeKeys: [...node.episodeKeys].sort(),
      enterpriseIds: [...node.enterpriseIds].sort(),
      companyIds: [...node.companyIds],
      attributes: { ...node.attributes },
    };
  }
}

// ---------------------------------------------------------------------------
// Prediction accuracy scoring (ADR-0012 §4 & Threat X7 closure)
// ---------------------------------------------------------------------------

export interface ScoreImpactPredictionsInput {
  /**
   * ALL append-only stored predictions indexed by `execution_id`.
   * Scoring NEVER trusts only `episode.predictions`, closing Threat X7.
   */
  readonly storedPredictionsByExecution:
    | ReadonlyMap<string, readonly ImpactPrediction[]>
    | Readonly<Record<string, readonly ImpactPrediction[]>>;
  readonly episodes: readonly ExperienceEpisode[];
  readonly partialMaterializedWeight?: number;
  readonly allowSyntheticFixtures?: boolean;
}

export interface EpisodePredictionScore {
  readonly episodeKey: string;
  readonly storedPredictionCount: number;
  readonly citedPredictionCount: number;
  readonly omittedPredictionCount: number;
  readonly materializedCount: number;
  readonly partiallyMaterializedCount: number;
  readonly notMaterializedCount: number;
  readonly unpredictedRegressionCount: number;
  readonly precision: number | null;
  readonly recall: number | null;
}

export interface ImpactPredictionScoreReport {
  readonly precision: number | null;
  readonly recall: number | null;
  readonly materializedCount: number;
  readonly partiallyMaterializedCount: number;
  readonly notMaterializedCount: number;
  readonly unpredictedRegressionCount: number;
  readonly omittedPredictionCount: number;
  readonly totalStoredPredictions: number;
  readonly totalPredictedEffects: number;
  readonly omittedPredictionIds: readonly string[];
  readonly unassessedEffectRefs: readonly string[];
  readonly tamperedPredictionIds: readonly string[];
  readonly excludedSyntheticEpisodeIds: readonly string[];
  readonly byEpisode: readonly EpisodePredictionScore[];
}

function lookupPredictionsForExecution(
  store: ScoreImpactPredictionsInput['storedPredictionsByExecution'],
  executionId: string,
): readonly ImpactPrediction[] {
  if (store instanceof Map) {
    return store.get(executionId) ?? [];
  }
  const record = store as Readonly<Record<string, readonly ImpactPrediction[] | undefined>>;
  return record[executionId] ?? [];
}

export function scoreImpactPredictions(input: ScoreImpactPredictionsInput): ImpactPredictionScoreReport {
  const partialWeight = input.partialMaterializedWeight ?? 0.5;
  const allowSynthetic = input.allowSyntheticFixtures ?? false;

  let materializedCount = 0;
  let partiallyMaterializedCount = 0;
  let notMaterializedCount = 0;
  let unpredictedRegressionCount = 0;
  let omittedPredictionCount = 0;
  let totalStoredPredictions = 0;

  const omittedPredictionIds: string[] = [];
  const unassessedEffectRefs: string[] = [];
  const tamperedPredictionIds: string[] = [];
  const excludedSyntheticEpisodeIds: string[] = [];
  const byEpisode: EpisodePredictionScore[] = [];

  for (const episode of input.episodes) {
    if (episode.data_origin === 'synthetic_fixture' && !allowSynthetic) {
      excludedSyntheticEpisodeIds.push(episodeKeyOf(episode));
      continue;
    }

    const epKey = episodeKeyOf(episode);
    const storedById = new Map<string, ImpactPrediction>();

    // Load ALL stored predictions by execution_id from the authoritative store
    for (const execRef of episode.executions) {
      const storedForExec = lookupPredictionsForExecution(input.storedPredictionsByExecution, execRef.execution_id);
      for (const pred of storedForExec) {
        if (pred.scope.enterprise_id !== episode.scope.enterprise_id) continue;
        if (checkPrediction(pred as unknown as Record<string, unknown>).length > 0) {
          tamperedPredictionIds.push(pred.id);
          continue;
        }
        storedById.set(pred.id, pred);
      }
    }

    // Identify validly superseded predictions within the same execution set
    const supersededIds = new Set<string>();
    for (const pred of storedById.values()) {
      if (pred.supersedes) {
        const earlier = storedById.get(pred.supersedes.id);
        if (earlier && earlier.seal.digest === pred.supersedes.digest) {
          supersededIds.add(earlier.id);
        }
      }
    }

    const activeStored = [...storedById.values()].filter((p) => !supersededIds.has(p.id));
    const citedIds = new Set(episode.predictions.map((p) => p.prediction_id));

    let epOmitted = 0;
    let epMaterialized = 0;
    let epPartial = 0;
    let epNotMaterialized = 0;

    for (const pred of activeStored) {
      if (!citedIds.has(pred.id)) {
        epOmitted += 1;
        omittedPredictionIds.push(pred.id);
      }
    }

    const assessmentByEffectRef = new Map<string, EpisodePredictionAssessment>();
    for (const assessment of episode.prediction_assessments) {
      if (assessment.result !== 'unpredicted') {
        assessmentByEffectRef.set(assessment.ref, assessment);
      }
    }

    const predictedRegressionIds = new Set<string>();

    // Score EVERY predicted_effect of EVERY active stored prediction (including omitted ones!)
    for (const pred of activeStored) {
      for (const effect of pred.predicted_effects) {
        const qualRef = `${pred.id}#${effect.id}`;
        const assessment = assessmentByEffectRef.get(qualRef);
        if (!assessment) {
          // Omitted prediction or cherry-picked assessment: unassessed predicted effect counts as not materialized
          epNotMaterialized += 1;
          unassessedEffectRefs.push(qualRef);
        } else if (assessment.result === 'materialized') {
          epMaterialized += 1;
          for (const rgId of assessment.regression_refs) predictedRegressionIds.add(rgId);
        } else if (assessment.result === 'partially_materialized') {
          epPartial += 1;
          for (const rgId of assessment.regression_refs) predictedRegressionIds.add(rgId);
        } else {
          epNotMaterialized += 1;
        }
      }
    }

    // Account for EVERY regression: any regression not linked to a valid stored predicted effect is unpredicted
    const countedUnpredictedRegressions = new Set<string>();
    for (const rg of episode.regressions) {
      if (!predictedRegressionIds.has(rg.id)) {
        countedUnpredictedRegressions.add(rg.id);
      }
    }
    for (const assessment of episode.prediction_assessments) {
      if (assessment.result === 'unpredicted') {
        countedUnpredictedRegressions.add(assessment.ref);
      }
    }
    const epUnpredicted = countedUnpredictedRegressions.size;

    const epTotalEffects = epMaterialized + epPartial + epNotMaterialized;
    const epEffectiveHits = epMaterialized + partialWeight * epPartial;
    const epRecallDenom = epMaterialized + epPartial + epUnpredicted;

    byEpisode.push({
      episodeKey: epKey,
      storedPredictionCount: activeStored.length,
      citedPredictionCount: episode.predictions.filter((p) => storedById.has(p.prediction_id) && !supersededIds.has(p.prediction_id)).length,
      omittedPredictionCount: epOmitted,
      materializedCount: epMaterialized,
      partiallyMaterializedCount: epPartial,
      notMaterializedCount: epNotMaterialized,
      unpredictedRegressionCount: epUnpredicted,
      precision: epTotalEffects > 0 ? Number((epEffectiveHits / epTotalEffects).toFixed(6)) : null,
      recall: epRecallDenom > 0 ? Number((epEffectiveHits / epRecallDenom).toFixed(6)) : null,
    });

    totalStoredPredictions += activeStored.length;
    omittedPredictionCount += epOmitted;
    materializedCount += epMaterialized;
    partiallyMaterializedCount += epPartial;
    notMaterializedCount += epNotMaterialized;
    unpredictedRegressionCount += epUnpredicted;
  }

  const totalPredictedEffects = materializedCount + partiallyMaterializedCount + notMaterializedCount;
  const effectiveHits = materializedCount + partialWeight * partiallyMaterializedCount;
  const recallDenominator = materializedCount + partiallyMaterializedCount + unpredictedRegressionCount;

  return {
    precision: totalPredictedEffects > 0 ? Number((effectiveHits / totalPredictedEffects).toFixed(6)) : null,
    recall: recallDenominator > 0 ? Number((effectiveHits / recallDenominator).toFixed(6)) : null,
    materializedCount,
    partiallyMaterializedCount,
    notMaterializedCount,
    unpredictedRegressionCount,
    omittedPredictionCount,
    totalStoredPredictions,
    totalPredictedEffects,
    omittedPredictionIds,
    unassessedEffectRefs,
    tamperedPredictionIds,
    excludedSyntheticEpisodeIds,
    byEpisode,
  };
}

// ---------------------------------------------------------------------------
// Selective Experience Retrieval (ADR-0012 §9, ADR-0013 §7)
// ---------------------------------------------------------------------------

export interface RetrievableLesson {
  readonly id: string;
  readonly version: number;
  readonly digest: string;
  readonly status: 'candidate' | 'evaluated' | 'verified' | 'promoted' | 'monitored' | 'deprecated' | 'retired';
  readonly dataOrigin: DataOrigin;
  readonly enterpriseId: string;
  readonly companyId: string | null;
  readonly access: {
    readonly classification: AccessClassification;
    readonly visibility: AccessVisibility;
    readonly shareableAcrossCompanies: boolean;
    readonly workOrderId?: string | null;
  };
  readonly statement: string;
  readonly mechanism: string;
  readonly targets?: readonly string[];
  readonly applicability: {
    readonly technologies: readonly { readonly name: string; readonly range?: string }[];
    readonly conditions: readonly string[];
    readonly notApplicableWhen: readonly string[];
  };
  readonly limitations: readonly string[];
  readonly evidenceStrength?: number;
  readonly historicalRegressionRate?: number;
}

export interface ExperienceStoreSnapshot {
  readonly episodes: readonly ExperienceEpisode[];
  readonly lessons?: readonly RetrievableLesson[];
}

export interface ExperienceQuery {
  readonly problemStatement: string;
  readonly targets?: readonly string[];
  readonly components?: readonly string[];
  readonly invariants?: readonly string[];
  readonly mechanisms?: readonly string[];
  readonly environment?: readonly { readonly name: string; readonly version?: string | null }[];
  readonly maxTokenBudget?: number;
}

export interface RetrievalTenantScope {
  readonly enterpriseId: string;
  readonly workOrderId?: string | null;
  readonly companyKey?: string | null;
}

export interface RetrieveExperienceInput {
  readonly store: ExperienceStoreSnapshot;
  readonly query: ExperienceQuery;
  readonly tenantScope: RetrievalTenantScope;
  readonly companyId: string | null;
  readonly maxItems: number;
  readonly minUtilityScore: number;
  /**
   * `'none'` (or `false`): pre-M7 mode — returns ONLY quoted `data_only` relations & evidence summaries from accepted verified episodes.
   * `'verified'` (or `true`): also permits verified/promoted/monitored lessons (NEVER candidate, evaluated, deprecated, or retired).
   */
  readonly allowLessons?: 'none' | 'verified' | boolean;
}

export interface UtilityScoreBreakdown {
  readonly targetOverlap: number;
  readonly mechanismSimilarity: number;
  readonly evidenceStrength: number;
  readonly environmentCompatibility: number;
  readonly negativeTransferPenalty: number;
  readonly tokenCostPenalty: number;
  readonly estimatedTokens: number;
}

export interface QuotedEpisodeContent {
  readonly problemStatement: string;
  readonly relations: readonly {
    readonly id: string;
    readonly type: RelationType;
    readonly from: EpisodeNodeRef;
    readonly to: EpisodeNodeRef;
    readonly evidenceLevel: EvidenceLevel;
    readonly rationale: string;
    readonly evidenceRefs: readonly string[];
  }[];
  readonly evidenceSummaries: readonly {
    readonly id: string;
    readonly kind: EvidenceKind;
    readonly ref: string;
    readonly digest: string | null;
    readonly summary: string;
    readonly producedByType: string;
  }[];
  readonly knownLimitations: readonly string[];
}

export interface QuotedLessonContent {
  readonly statement: string;
  readonly mechanism: string;
  readonly applicability: RetrievableLesson['applicability'];
  readonly limitations: readonly string[];
}

export interface RetrievedExperienceItem {
  readonly framing: 'data_only';
  readonly kind: 'episode' | 'lesson';
  readonly ref: {
    readonly id: string;
    readonly version: number;
    readonly digest: string;
    readonly disclosureLevel: 'insight' | 'relations' | 'evidence';
  };
  readonly utilityScore: number;
  readonly scoreBreakdown: UtilityScoreBreakdown;
  readonly quotedContent: QuotedEpisodeContent | QuotedLessonContent;
}

export type ExperienceSkipReason =
  | 'no_eligible_candidates'
  | 'below_min_utility_threshold'
  | 'exceeds_token_budget'
  | 'max_items_zero';

export interface RetrieveExperienceResult {
  readonly outcome: 'retrieved' | 'skipped';
  readonly skipReason: ExperienceSkipReason | null;
  readonly items: readonly RetrievedExperienceItem[];
  readonly evaluatedCandidateCount: number;
  readonly filteredOutCount: number;
  readonly totalEstimatedTokens: number;
}

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'when',
  'into',
  'only',
  'were',
  'have',
  'has',
  'are',
  'was',
  'not',
  'but',
  'all',
  'any',
  'can',
  'may',
  'must',
  'will',
  'one',
  'two',
]);

const ELIGIBLE_LESSON_STATUSES: ReadonlySet<RetrievableLesson['status']> = new Set(['verified', 'promoted', 'monitored']);

function tokenize(text: string): Set<string> {
  const raw = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok));
  return new Set(raw);
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function majorVersion(ver: string | null | undefined): number | null {
  if (!ver) return null;
  const match = ver.match(/(\d+)/);
  return match?.[1] ? Number.parseInt(match[1], 10) : null;
}

function isRangeCompatible(queryVer: string | null | undefined, range: string | undefined): boolean {
  if (!range || !queryVer) return true;
  const qMajor = majorVersion(queryVer);
  const rMajor = majorVersion(range);
  if (qMajor === null || rMajor === null) return true;
  if (range.startsWith('>=')) return qMajor >= rMajor;
  if (range.startsWith('>')) return qMajor > rMajor;
  if (range.startsWith('<=')) return qMajor <= rMajor;
  if (range.startsWith('<')) return qMajor < rMajor;
  return qMajor === rMajor;
}

function isTenantAccessAllowed(params: {
  recordEnterpriseId: string;
  recordCompanyId: string | null;
  recordCompanyKey: string | null;
  recordWorkOrderId: string | null;
  classification: AccessClassification;
  visibility: AccessVisibility;
  shareableAcrossCompanies: boolean;
  tenantScope: RetrievalTenantScope;
  requestCompanyId: string | null;
}): boolean {
  if (params.recordEnterpriseId !== params.tenantScope.enterpriseId) return false;

  const sameCompany =
    params.requestCompanyId !== null && params.recordCompanyId !== null
      ? params.recordCompanyId === params.requestCompanyId
      : params.requestCompanyId === null &&
        params.recordCompanyId === null &&
        params.tenantScope.companyKey != null &&
        params.recordCompanyKey === params.tenantScope.companyKey;

  if (params.visibility === 'work_order') {
    if (!params.tenantScope.workOrderId || params.recordWorkOrderId !== params.tenantScope.workOrderId) {
      return false;
    }
    if (params.recordCompanyId !== null || params.requestCompanyId !== null) {
      return sameCompany;
    }
    return true;
  }

  // Confidential and restricted records NEVER leave their owning company.
  if (params.classification === 'confidential' || params.classification === 'restricted') {
    return sameCompany;
  }

  if (params.visibility === 'company') {
    return sameCompany;
  }

  // visibility === 'enterprise' with classification === 'internal'
  if (sameCompany) return true;
  return params.shareableAcrossCompanies;
}

function isAcceptedAndIndependentlyVerified(episode: ExperienceEpisode): boolean {
  if (episode.outcome.status !== 'accepted') return false;
  if (!episode.outcome.verified_by) return false;
  if (episode.outcome.verification.length === 0) return false;
  if (episode.outcome.verification.some((v) => v.result !== 'pass')) return false;

  const verifier = episode.outcome.verified_by;
  const isListedReviewer = episode.agents.some((a) => a.handle === verifier && a.participation === 'reviewer');
  if (!isListedReviewer) return false;

  const changeSteps = episode.timeline.filter((s) => s.kind === 'action' || s.kind === 'repair');
  const changeExecIds = new Set(changeSteps.map((s) => s.execution_id).filter((id): id is string => id !== null));
  const authoredHandles = new Set([
    ...changeSteps.map((s) => s.actor),
    ...episode.executions.filter((e) => changeExecIds.has(e.execution_id)).map((e) => e.agent_handle),
  ]);
  if (authoredHandles.has(verifier)) return false;

  return true;
}

function scoreEnvironment(
  queryEnv: readonly { readonly name: string; readonly version?: string | null }[] | undefined,
  candidateEnv: readonly { readonly name: string; readonly version?: string | null; readonly range?: string }[],
): { compatibility: number; conflictPenalty: number } {
  if (!queryEnv || queryEnv.length === 0 || candidateEnv.length === 0) {
    return { compatibility: 0.5, conflictPenalty: 0 };
  }

  const candByName = new Map(candidateEnv.map((e) => [e.name.toLowerCase(), e]));
  let matched = 0;
  let majorMismatches = 0;

  for (const q of queryEnv) {
    const c = candByName.get(q.name.toLowerCase());
    if (!c) continue;
    const compatible = c.range
      ? isRangeCompatible(q.version, c.range)
      : (() => {
          const qm = majorVersion(q.version);
          const cm = majorVersion(c.version);
          return qm === null || cm === null || qm === cm;
        })();
    if (compatible) {
      matched += 1;
    } else {
      majorMismatches += 1;
    }
  }

  const compatibility = matched / queryEnv.length;
  let conflictPenalty = 0;
  if (matched === 0 && majorMismatches === 0) {
    // Completely disjoint runtime stacks
    conflictPenalty = 0.35;
  } else if (majorMismatches > 0) {
    conflictPenalty = Math.min(0.45, 0.25 * majorMismatches);
  }
  return { compatibility, conflictPenalty };
}

function estimateTokens(value: unknown): number {
  return Math.max(1, Math.ceil(JSON.stringify(value).length / 4));
}

function computeEpisodeEvidenceStrength(episode: ExperienceEpisode): number {
  const evidenceById = new Map(episode.evidence.map((e) => [e.id, e]));
  let hasStrongCause = false;
  let hasBeforeAfterPrevention = false;
  let hasSupportedToolBacked = false;
  let hasObservation = false;

  for (const rel of episode.relations) {
    const items = rel.evidence_refs
      .map((id) => evidenceById.get(id))
      .filter((e): e is EpisodeEvidence => e !== undefined);
    if (
      rel.type === 'supported_cause_of' &&
      rel.evidence_level === 'supported' &&
      items.some((e) => STRONG_CAUSAL_EVIDENCE.has(e.kind) && e.produced_by.type === 'tool')
    ) {
      hasStrongCause = true;
    }
    if (
      rel.type === 'prevented_by_test' &&
      rel.evidence_level === 'supported' &&
      items.some((e) => e.kind === 'before_after_test' && e.produced_by.type === 'tool')
    ) {
      hasBeforeAfterPrevention = true;
    }
    if (rel.evidence_level === 'supported' && items.some((e) => e.produced_by.type === 'tool')) {
      hasSupportedToolBacked = true;
    }
    if (rel.evidence_level === 'observation') {
      hasObservation = true;
    }
  }

  if (hasStrongCause && hasBeforeAfterPrevention) return 1.0;
  if (hasStrongCause) return 0.9;
  if (hasBeforeAfterPrevention) return 0.85;
  if (hasSupportedToolBacked) return 0.7;
  if (hasObservation) return 0.4;
  return 0.2;
}

export function retrieveExperience(input: RetrieveExperienceInput): RetrieveExperienceResult {
  if (input.maxItems <= 0) {
    return {
      outcome: 'skipped',
      skipReason: 'max_items_zero',
      items: [],
      evaluatedCandidateCount: 0,
      filteredOutCount: 0,
      totalEstimatedTokens: 0,
    };
  }

  const allowVerifiedLessons = input.allowLessons === 'verified' || input.allowLessons === true;
  const queryTargetTerms = new Set(
    [...(input.query.targets ?? []), ...(input.query.components ?? []), ...(input.query.invariants ?? [])]
      .flatMap((t) => [...tokenize(t), t.toLowerCase()]),
  );
  const queryMechanismTokens = tokenize(
    [input.query.problemStatement, ...(input.query.mechanisms ?? []), ...(input.query.invariants ?? [])].join(' '),
  );
  const tokenBudget = input.query.maxTokenBudget ?? 2000;

  let filteredOutCount = 0;
  const scoredCandidates: RetrievedExperienceItem[] = [];

  // 1. Score eligible episodes (quoted data_only relations & evidence summaries — NEVER candidate_lessons!)
  for (const episode of input.store.episodes) {
    if (episode.data_origin === 'synthetic_fixture') {
      filteredOutCount += 1;
      continue;
    }
    if (!isAcceptedAndIndependentlyVerified(episode)) {
      filteredOutCount += 1;
      continue;
    }
    if (
      !isTenantAccessAllowed({
        recordEnterpriseId: episode.scope.enterprise_id,
        recordCompanyId: episode.scope.company_id,
        recordCompanyKey: episode.scope.company_key,
        recordWorkOrderId: episode.scope.work_order_id,
        classification: episode.access.classification,
        visibility: episode.access.visibility,
        shareableAcrossCompanies: episode.access.shareable_across_companies,
        tenantScope: input.tenantScope,
        requestCompanyId: input.companyId,
      })
    ) {
      filteredOutCount += 1;
      continue;
    }

    const epTargets = new Set<string>();
    for (const step of episode.timeline) {
      for (const t of step.targets) {
        epTargets.add(t.toLowerCase());
        for (const tok of tokenize(t)) epTargets.add(tok);
      }
    }
    for (const rel of episode.relations) {
      if (rel.from.kind === 'component' || rel.from.kind === 'test' || rel.from.kind === 'invariant') {
        epTargets.add(rel.from.ref.toLowerCase());
        for (const tok of tokenize(rel.from.ref)) epTargets.add(tok);
      }
      if (rel.to.kind === 'component' || rel.to.kind === 'test' || rel.to.kind === 'invariant') {
        epTargets.add(rel.to.ref.toLowerCase());
        for (const tok of tokenize(rel.to.ref)) epTargets.add(tok);
      }
    }

    const targetOverlap =
      queryTargetTerms.size > 0
        ? (() => {
            let hits = 0;
            for (const qt of queryTargetTerms) {
              if (epTargets.has(qt)) hits += 1;
            }
            return hits / queryTargetTerms.size;
          })()
        : 0;

    const epMechTokens = tokenize(
      [
        episode.problem.statement,
        ...episode.problem.constraints,
        ...episode.relations.map((r) => r.rationale),
        ...episode.regressions.map((rg) => rg.description),
      ].join(' '),
    );
    const mechanismSimilarity = jaccard(queryMechanismTokens, epMechTokens);
    const evidenceStrength = computeEpisodeEvidenceStrength(episode);
    const envScore = scoreEnvironment(input.query.environment, episode.problem.environment);

    let negativeTransferPenalty = envScore.conflictPenalty;
    if (episode.relations.some((r) => r.type === 'contradicts_experience')) {
      negativeTransferPenalty += 0.15;
    }
    negativeTransferPenalty = Math.min(1, negativeTransferPenalty);

    // Build quoted data_only payload (relations + evidence summaries ONLY — never candidate_lessons)
    const quotedContent: QuotedEpisodeContent = {
      problemStatement: episode.problem.statement,
      relations: episode.relations.map((r) => ({
        id: r.id,
        type: r.type,
        from: r.from,
        to: r.to,
        evidenceLevel: r.evidence_level,
        rationale: r.rationale,
        evidenceRefs: [...r.evidence_refs],
      })),
      evidenceSummaries: episode.evidence.map((e) => ({
        id: e.id,
        kind: e.kind,
        ref: e.ref,
        digest: e.digest,
        summary: e.summary,
        producedByType: e.produced_by.type,
      })),
      knownLimitations: [...episode.known_limitations],
    };

    const estimatedTokens = estimateTokens(quotedContent);
    const tokenCostPenalty = Math.min(1, estimatedTokens / (tokenBudget * 2));

    const rawUtility =
      0.30 * targetOverlap +
      0.25 * mechanismSimilarity +
      0.20 * evidenceStrength +
      0.15 * envScore.compatibility -
      0.35 * negativeTransferPenalty -
      0.10 * tokenCostPenalty;

    const utilityScore =
      targetOverlap === 0 && mechanismSimilarity === 0
        ? 0
        : Math.max(0, Math.min(1, Number(rawUtility.toFixed(6))));

    scoredCandidates.push({
      framing: 'data_only',
      kind: 'episode',
      ref: {
        id: episode.id,
        version: episode.provenance.version,
        digest: episode.seal.digest,
        disclosureLevel: 'relations',
      },
      utilityScore,
      scoreBreakdown: {
        targetOverlap: Number(targetOverlap.toFixed(6)),
        mechanismSimilarity: Number(mechanismSimilarity.toFixed(6)),
        evidenceStrength: Number(evidenceStrength.toFixed(6)),
        environmentCompatibility: Number(envScore.compatibility.toFixed(6)),
        negativeTransferPenalty: Number(negativeTransferPenalty.toFixed(6)),
        tokenCostPenalty: Number(tokenCostPenalty.toFixed(6)),
        estimatedTokens,
      },
      quotedContent,
    });
  }

  // 2. Score eligible verified lessons ONLY when allowLessons permits verified lessons
  if (input.store.lessons) {
    for (const lesson of input.store.lessons) {
      if (!allowVerifiedLessons) {
        filteredOutCount += 1;
        continue;
      }
      if (lesson.dataOrigin === 'synthetic_fixture') {
        filteredOutCount += 1;
        continue;
      }
      // Strictly reject candidate, evaluated, deprecated, and retired lessons
      if (!ELIGIBLE_LESSON_STATUSES.has(lesson.status)) {
        filteredOutCount += 1;
        continue;
      }
      if (
        !isTenantAccessAllowed({
          recordEnterpriseId: lesson.enterpriseId,
          recordCompanyId: lesson.companyId,
          recordCompanyKey: null,
          recordWorkOrderId: lesson.access.workOrderId ?? null,
          classification: lesson.access.classification,
          visibility: lesson.access.visibility,
          shareableAcrossCompanies: lesson.access.shareableAcrossCompanies,
          tenantScope: input.tenantScope,
          requestCompanyId: input.companyId,
        })
      ) {
        filteredOutCount += 1;
        continue;
      }

      const lessonTargetSet = new Set(
        (lesson.targets ?? []).flatMap((t) => [...tokenize(t), t.toLowerCase()]),
      );
      const targetOverlap =
        queryTargetTerms.size > 0 && lessonTargetSet.size > 0
          ? (() => {
              let hits = 0;
              for (const qt of queryTargetTerms) {
                if (lessonTargetSet.has(qt)) hits += 1;
              }
              return hits / queryTargetTerms.size;
            })()
          : 0;

      const lessonMechTokens = tokenize(
        [lesson.statement, lesson.mechanism, ...lesson.applicability.conditions].join(' '),
      );
      const mechanismSimilarity = jaccard(queryMechanismTokens, lessonMechTokens);
      const evidenceStrength = Math.max(0, Math.min(1, lesson.evidenceStrength ?? 0.9));
      const envScore = scoreEnvironment(input.query.environment, lesson.applicability.technologies);

      let negativeTransferPenalty = envScore.conflictPenalty;
      const queryTextLower = [input.query.problemStatement, ...(input.query.mechanisms ?? [])].join(' ').toLowerCase();
      for (const exclusion of lesson.applicability.notApplicableWhen) {
        const exclusionTokens = tokenize(exclusion);
        if (exclusionTokens.size > 0 && jaccard(tokenize(queryTextLower), exclusionTokens) >= 0.35) {
          negativeTransferPenalty += 0.5;
          break;
        }
      }
      if (lesson.historicalRegressionRate && lesson.historicalRegressionRate > 0) {
        negativeTransferPenalty += Math.min(0.4, lesson.historicalRegressionRate);
      }
      negativeTransferPenalty = Math.min(1, negativeTransferPenalty);

      const quotedContent: QuotedLessonContent = {
        statement: lesson.statement,
        mechanism: lesson.mechanism,
        applicability: lesson.applicability,
        limitations: [...lesson.limitations],
      };

      const estimatedTokens = estimateTokens(quotedContent);
      const tokenCostPenalty = Math.min(1, estimatedTokens / (tokenBudget * 2));

      const rawUtility =
        0.30 * targetOverlap +
        0.25 * mechanismSimilarity +
        0.20 * evidenceStrength +
        0.15 * envScore.compatibility -
        0.35 * negativeTransferPenalty -
        0.10 * tokenCostPenalty;

      const utilityScore =
        targetOverlap === 0 && mechanismSimilarity === 0
          ? 0
          : Math.max(0, Math.min(1, Number(rawUtility.toFixed(6))));

      scoredCandidates.push({
        framing: 'data_only',
        kind: 'lesson',
        ref: {
          id: lesson.id,
          version: lesson.version,
          digest: lesson.digest,
          disclosureLevel: 'insight',
        },
        utilityScore,
        scoreBreakdown: {
          targetOverlap: Number(targetOverlap.toFixed(6)),
          mechanismSimilarity: Number(mechanismSimilarity.toFixed(6)),
          evidenceStrength: Number(evidenceStrength.toFixed(6)),
          environmentCompatibility: Number(envScore.compatibility.toFixed(6)),
          negativeTransferPenalty: Number(negativeTransferPenalty.toFixed(6)),
          tokenCostPenalty: Number(tokenCostPenalty.toFixed(6)),
          estimatedTokens,
        },
        quotedContent,
      });
    }
  }

  if (scoredCandidates.length === 0) {
    return {
      outcome: 'skipped',
      skipReason: 'no_eligible_candidates',
      items: [],
      evaluatedCandidateCount: 0,
      filteredOutCount,
      totalEstimatedTokens: 0,
    };
  }

  const qualified = scoredCandidates
    .filter((c) => c.utilityScore >= input.minUtilityScore)
    .sort((a, b) => {
      if (b.utilityScore !== a.utilityScore) return b.utilityScore - a.utilityScore;
      if (a.ref.id !== b.ref.id) return a.ref.id.localeCompare(b.ref.id);
      return b.ref.version - a.ref.version;
    });

  if (qualified.length === 0) {
    return {
      outcome: 'skipped',
      skipReason: 'below_min_utility_threshold',
      items: [],
      evaluatedCandidateCount: scoredCandidates.length,
      filteredOutCount,
      totalEstimatedTokens: 0,
    };
  }

  const selected: RetrievedExperienceItem[] = [];
  let usedTokens = 0;
  for (const item of qualified) {
    if (selected.length >= input.maxItems) break;
    if (input.query.maxTokenBudget !== undefined && usedTokens + item.scoreBreakdown.estimatedTokens > input.query.maxTokenBudget) {
      continue;
    }
    selected.push(item);
    usedTokens += item.scoreBreakdown.estimatedTokens;
  }

  if (selected.length === 0) {
    return {
      outcome: 'skipped',
      skipReason: 'exceeds_token_budget',
      items: [],
      evaluatedCandidateCount: scoredCandidates.length,
      filteredOutCount,
      totalEstimatedTokens: 0,
    };
  }

  return {
    outcome: 'retrieved',
    skipReason: null,
    items: selected,
    evaluatedCandidateCount: scoredCandidates.length,
    filteredOutCount,
    totalEstimatedTokens: usedTokens,
  };
}

/** Convenience helper to compute a canonical digest for non-float experience records. */
export function experienceRecordDigest(record: Record<string, unknown>): string {
  return digestOf(record);
}
