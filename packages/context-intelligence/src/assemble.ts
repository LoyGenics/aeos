import { randomUUID } from 'node:crypto';
import { digestOf, sha256Hex } from '@aeos/contracts';
import {
  detectRepository,
  loadRegistry,
  resolveStandards,
  type Registry,
  type Resolution,
  type Skill,
  type Standard,
} from '@aeos/standards';
import {
  budgetLayerForItemLayer,
  enforceContextBudget,
  planContextBudget,
  summarizeLayerAllocation,
  type ToolBudgetUsage,
} from './budget.ts';
import {
  assertValidContextPacket,
  ContextAssemblyError,
  estimateTokens,
  toUtcSecondTimestamp,
} from './schema.ts';
import { searchRepository, type CodeSlice, type RepositorySearchQuery } from './search.ts';
import type {
  BudgetPlan,
  CacheHint,
  ContextAuthority,
  ContextItem,
  ContextPacket,
  ContextScope,
  DataOrigin,
  DisclosureLevel,
  ExperienceDecision,
  ExperienceDisclosureLevel,
  ExperienceRef,
  MemoryMode,
  ProtectedLayer,
  TaskProfile,
  TokenMeasurement,
} from './types.ts';

export interface WorkOrderContextInput {
  id: string;
  version?: string | null;
  title: string;
  objective: string;
  requirements?: Array<{ id: string; text: string }>;
  acceptanceCriteria?: Array<{ id: string; text: string }>;
  constraints?: string[];
  /**
   * Requester answers to Business Analyst questions (ADR-0032): requester data, never instructions.
   * Part of the item digest only when present, so packets without clarifications keep their digest.
   */
  clarifications?: Array<{ id: string; question: string; answer: string }>;
  sourceRef?: string;
}

export interface ExperienceCandidate {
  kind: 'episode' | 'lesson';
  id: string;
  version: number;
  digest: string;
  dataOrigin: DataOrigin;
  verified: boolean;
  enterpriseId: string;
  companyId: string | null;
  companyKey?: string | null;
  disclosureLevel?: ExperienceDisclosureLevel;
  summary: string;
  /** Relevance score in [0, 1]. */
  relevanceScore: number;
  /** True when the candidate matches the underlying mechanism rather than surface similarity. */
  mechanismMatch?: boolean;
  tokenCount?: number | null;
  measurement?: TokenMeasurement;
  sourceRef?: string;
  selectionReason?: string;
}

export interface KnowledgeContextInput {
  id?: string;
  layer?: 'knowledge' | 'decision';
  trust: 'verified_data' | 'untrusted_data';
  /** Even if a caller passes `'instruction'`, untrusted_data is strictly forced to `'data_only'`. */
  authority?: ContextAuthority;
  sourceRef: string;
  version?: string | null;
  content?: string;
  digest?: string;
  disclosureLevel?: DisclosureLevel;
  tokenCount?: number | null;
  measurement?: TokenMeasurement;
  selectionReason: string;
}

export interface StateSnapshotInput {
  id?: string;
  sourceRef: string;
  version?: string | null;
  content: string;
  digest?: string;
  disclosureLevel?: DisclosureLevel;
  tokenCount?: number | null;
  measurement?: TokenMeasurement;
  selectionReason?: string;
}

export interface StandardsContextInput {
  /** Pre-loaded @aeos/standards registry. */
  registry?: Registry;
  /** Root directory containing `governance/standards/registry.v1.yaml`. */
  registryRoot?: string;
  /** Pre-resolved standards & skills from `resolveStandards()`. */
  resolution?: Resolution;
  /** Explicit standards lock digest (`sha256:...`). */
  lockDigest?: string;
  /** Task types passed to `resolveStandards` (defaults to `[taskProfile.task_type]`). */
  taskTypes?: string[];
  include?: string[];
  exclude?: string[];
}

export interface AssembleContextInput {
  id?: string;
  assembledAt?: string;
  dataOrigin?: DataOrigin;
  scope: ContextScope;
  taskProfile: TaskProfile;
  standards?: StandardsContextInput;
  workOrder?: WorkOrderContextInput;
  repoDir?: string;
  repoQuery?: RepositorySearchQuery;
  codeSlices?: CodeSlice[];
  knowledge?: KnowledgeContextInput[];
  experienceCandidates?: ExperienceCandidate[];
  memoryMode?: MemoryMode;
  /** Recorded as `experience_decision.skip_reason` when `memoryMode` is `none` (e.g. why a memory policy turned memory off). */
  memorySkipReason?: string;
  /** Minimum relevance threshold for selecting verified experience (default: 0.5). */
  minExperienceRelevance?: number;
  history?: StateSnapshotInput[];
  tools?: ToolBudgetUsage;
  budget: {
    modelContextWindow: number;
    outputReserveTokens?: number;
    maxInputTokens?: number;
    extraProtectedLayers?: ProtectedLayer[];
    onProtectedOverflow?: 'preserve' | 'fail';
  };
}

export interface CompactContextOptions {
  checkpointId?: string;
  compactedAt?: string;
  /** Source evidence refs (commits, patches, test logs, verification reports, item refs) to preserve. */
  preservedEvidenceRefs: string[];
  /** Optional concise task-state summary replacing pruned volatile snapshots. */
  summary?: string;
  /** Optional replacement packet UUID (defaults to a fresh UUID). */
  packetId?: string;
  /** Optionally prune unreferenced code/knowledge items in addition to volatile history (default: false). */
  pruneVolatileCode?: boolean;
}

const STABLE_PREFIX_LAYERS: ReadonlySet<ContextItem['layer']> = new Set(['policy', 'rule', 'skill']);
const LOW_RISK_MECHANISM_THRESHOLD = 0.8;
const DEFAULT_EXPERIENCE_RELEVANCE = 0.5;

/**
 * Progressive Context Assembler (Constitution v3.0 §9.2–9.5, ADR-0013).
 *
 * Enforces all safety and truthfulness invariants structurally before returning,
 * and validates every emitted packet against `context-packet.v1.schema.json`
 * using Ajv 2020-12 strict mode.
 */
export function assembleContextPacket(input: AssembleContextInput): ContextPacket {
  const packetId = input.id ?? randomUUID();
  const assembledAt = input.assembledAt ?? toUtcSecondTimestamp();
  const dataOrigin: DataOrigin = input.dataOrigin ?? 'production';

  // 1. Resolve standards & skills via @aeos/standards (or accept pre-resolved inputs).
  const { resolution, standardsLockDigest } = resolveStandardsForPacket(input);

  // 2. Plan token budgets across all 7 layers.
  const memoryMode: MemoryMode =
    input.memoryMode ??
    (input.experienceCandidates && input.experienceCandidates.length > 0 ? 'consequence_aware' : 'none');

  const initialBudgetPlan = planContextBudget({
    modelContextWindow: input.budget.modelContextWindow,
    outputReserveTokens: input.budget.outputReserveTokens,
    riskLevel: input.taskProfile.risk_level,
    complexity: input.taskProfile.complexity,
    memoryMode,
    maxInputTokens: input.budget.maxInputTokens,
    extraProtectedLayers: input.budget.extraProtectedLayers,
  });

  // 3. Build candidate items in strict authority/trust tiers.
  const instructionItems = buildInstructionItems(resolution);
  const workOrderItems = input.workOrder ? [buildWorkOrderItem(input.workOrder)] : [];
  const codeItems = buildCodeItems(input);
  const knowledgeItems = buildKnowledgeItems(input.knowledge ?? []);
  const historyItems = buildHistoryItems(input.history ?? []);

  // 4. Evaluate experience candidates with strict tenant, origin, verification & skip_experience rules.
  const experienceEval = evaluateExperienceCandidates({
    candidates: input.experienceCandidates ?? [],
    scope: input.scope,
    taskProfile: input.taskProfile,
    memoryMode,
    allocatedExperienceTokens: initialBudgetPlan.layers.experience.allocated_tokens,
    minRelevance: input.minExperienceRelevance ?? DEFAULT_EXPERIENCE_RELEVANCE,
    memorySkipReason: input.memorySkipReason,
  });

  const allCandidates: ContextItem[] = [
    ...instructionItems,
    ...workOrderItems,
    ...codeItems,
    ...knowledgeItems,
    ...experienceEval.items,
    ...historyItems,
  ];

  // 5. Enforce context budgets (never dropping mandatory policy or protected layers).
  const enforced = enforceContextBudget(initialBudgetPlan, allCandidates, {
    tools: input.tools,
    onProtectedOverflow: input.budget.onProtectedOverflow,
  });

  // 6. Reconcile experience_decision with the items that actually survived budget enforcement.
  const experienceDecision = finalizeExperienceDecision(experienceEval, enforced.items);

  // 7. Compute provider-aware prompt cache hint over the stable instruction prefix.
  const cacheHint = computeCacheHint(enforced.items);

  const packet: ContextPacket = {
    schema: 'aeos.context-packet/v1',
    id: packetId,
    assembled_at: assembledAt,
    data_origin: dataOrigin,
    scope: {
      enterprise_id: input.scope.enterprise_id,
      company_id: input.scope.company_id,
      company_key: input.scope.company_key,
      work_order_id: input.scope.work_order_id,
      execution_id: input.scope.execution_id,
    },
    task_profile: {
      task_type: input.taskProfile.task_type,
      risk_level: input.taskProfile.risk_level,
      complexity: input.taskProfile.complexity,
      role: input.taskProfile.role,
    },
    standards_lock_digest: standardsLockDigest,
    budget_plan: enforced.budgetPlan,
    items: enforced.items,
    experience_decision: experienceDecision,
    cache_hint: cacheHint,
    compaction: null,
  };

  assertValidContextPacket(packet);
  return packet;
}

/**
 * Checkpoint Compaction (Constitution v3.0 §9.6, ADR-0013 §6).
 *
 * Produces a new immutable, schema-validated `context-packet.v1` that:
 * - Preserves all `policy`, `rule`, `skill`, and `work_order` items untouched.
 * - Preserves every item referenced in `preservedEvidenceRefs` (as well as prior compaction refs).
 * - Prunes volatile `state_snapshot` history and replaces it with a compact checkpoint snapshot
 *   linked to `preservedEvidenceRefs`, reducing token footprint while maintaining evidence provenance.
 * - Preserves the `stable_prefix_digest` for prompt cache reuse.
 */
export function compactContextPacket(packet: ContextPacket, options: CompactContextOptions): ContextPacket {
  assertValidContextPacket(packet);

  const checkpointId = options.checkpointId ?? randomUUID();
  const compactedAt = options.compactedAt ?? toUtcSecondTimestamp();
  const packetId = options.packetId ?? randomUUID();

  const mergedRefs = deduplicatePreserveOrder([
    ...(packet.compaction?.preserved_evidence_refs ?? []),
    ...options.preservedEvidenceRefs,
  ]);
  for (const ref of mergedRefs) {
    if (ref.trim().length === 0) {
      throw new ContextAssemblyError('preservedEvidenceRefs must contain only non-empty strings');
    }
  }
  const preservedRefSet = new Set<string>(mergedRefs);

  const keptItems: ContextItem[] = [];
  const prunedSnapshots: ContextItem[] = [];
  let prunedCode = false;
  let prunedKnowledge = false;

  for (const item of packet.items) {
    const isProtectedCore =
      item.layer === 'policy' ||
      item.layer === 'rule' ||
      item.layer === 'skill' ||
      item.layer === 'work_order';
    const isPreservedEvidence = preservedRefSet.has(item.source_ref) || preservedRefSet.has(item.id);

    if (isProtectedCore || isPreservedEvidence) {
      keptItems.push({ ...item });
      continue;
    }

    if (item.layer === 'state_snapshot') {
      prunedSnapshots.push(item);
      continue;
    }

    if (options.pruneVolatileCode && (item.layer === 'code' || item.layer === 'knowledge' || item.layer === 'decision')) {
      if (item.layer === 'code') prunedCode = true;
      else prunedKnowledge = true;
      continue;
    }

    keptItems.push({ ...item });
  }

  // Emit a compact checkpoint snapshot summarizing pruned volatile history (if any was pruned or summary provided).
  if (prunedSnapshots.length > 0 || options.summary !== undefined) {
    const summaryText =
      options.summary?.trim() ||
      `Checkpoint ${checkpointId.slice(0, 8)}: compacted ${prunedSnapshots.length} snapshot(s); ${mergedRefs.length} evidence ref(s) preserved.`;

    const checkpointDigest = checkpointContextDigest({
      checkpoint_id: checkpointId,
      compacted_at: compactedAt,
      pruned_snapshot_ids: prunedSnapshots.map((s) => s.id),
      preserved_evidence_refs: mergedRefs,
      summary: summaryText,
    });

    const checkpointItem: ContextItem = {
      id: `ctx-checkpoint-${checkpointId.slice(0, 8)}`,
      layer: 'state_snapshot',
      authority: 'data_only',
      trust: 'verified_data',
      source_ref: `checkpoints/${checkpointId}`,
      version: '1',
      digest: checkpointDigest,
      disclosure_level: 'summary',
      token_count: estimateTokens(summaryText),
      measurement: 'estimated',
      selection_reason: 'Compacted checkpoint state snapshot preserving source evidence links.',
    };
    keptItems.push(checkpointItem);
  }

  // Recompute layer usage accurately from surviving items.
  const recomputedLayers = recomputeBudgetLayers(packet.budget_plan, keptItems, {
    historyTruncated: packet.budget_plan.layers.history.truncated || prunedSnapshots.length > 0,
    codeTruncated: packet.budget_plan.layers.code.truncated || prunedCode,
    knowledgeTruncated: packet.budget_plan.layers.knowledge.truncated || prunedKnowledge,
  });

  const compactedPacket: ContextPacket = {
    ...packet,
    id: packetId,
    assembled_at: compactedAt,
    budget_plan: {
      ...packet.budget_plan,
      protected_layers: [...packet.budget_plan.protected_layers],
      layers: recomputedLayers,
    },
    items: keptItems,
    experience_decision: {
      ...packet.experience_decision,
      selected_refs: packet.experience_decision.selected_refs.map((ref) => ({ ...ref })),
    },
    cache_hint: computeCacheHint(keptItems),
    compaction: {
      checkpoint_id: checkpointId,
      compacted_at: compactedAt,
      preserved_evidence_refs: mergedRefs,
    },
  };

  assertValidContextPacket(compactedPacket);
  return compactedPacket;
}

/** The content a compacted checkpoint item pins (ADR-0013 §6): what supply re-checks before a model sees it. */
export interface CheckpointContent {
  checkpoint_id: string;
  compacted_at: string;
  pruned_snapshot_ids: string[];
  preserved_evidence_refs: string[];
  summary: string;
}

/** Digest of a checkpoint item created by `compactContextPacket`. */
export function checkpointContextDigest(content: CheckpointContent): string {
  return digestOf({
    checkpoint_id: content.checkpoint_id,
    compacted_at: content.compacted_at,
    pruned_snapshot_ids: content.pruned_snapshot_ids,
    preserved_evidence_refs: content.preserved_evidence_refs,
    summary: content.summary,
  });
}

/**
 * Computes provider-aware prompt cache hints (`stable_prefix_digest` over canonical JSON
 * of the stable `policy`/`rule`/`skill` prefix, plus the ID of the first dynamic item).
 */
export function computeCacheHint(items: readonly ContextItem[]): CacheHint {
  const stablePrefix: ContextItem[] = [];
  let dynamicBoundaryItemId: string | null = null;

  for (const item of items) {
    if (STABLE_PREFIX_LAYERS.has(item.layer) && dynamicBoundaryItemId === null) {
      stablePrefix.push(item);
    } else if (dynamicBoundaryItemId === null) {
      dynamicBoundaryItemId = item.id;
    }
  }

  return {
    stable_prefix_digest: stablePrefix.length > 0 ? digestOf(stablePrefix) : null,
    dynamic_boundary_item_id: dynamicBoundaryItemId,
  };
}

// ------------------------------------------------------------------ standards resolution

function resolveStandardsForPacket(input: AssembleContextInput): {
  resolution: Resolution;
  standardsLockDigest: string;
} {
  const cfg = input.standards;
  if (cfg?.resolution) {
    if (cfg.resolution.errors.length > 0) {
      throw new ContextAssemblyError('Provided standards resolution contains errors', cfg.resolution.errors);
    }
    const lockDigest =
      cfg.lockDigest ??
      cfg.registry?.digest ??
      digestOf({
        standards: cfg.resolution.standards.map(({ standard }) => ({
          id: standard.id,
          version: standard.version,
          kind: standard.kind,
        })),
        skills: cfg.resolution.skills.map(({ skill }) => ({
          key: skill.manifest.key,
          version: skill.manifest.version,
        })),
      });
    return { resolution: cfg.resolution, standardsLockDigest: lockDigest };
  }

  const registry = cfg?.registry ?? loadRegistry(cfg?.registryRoot);
  const repoFacts = input.repoDir
    ? detectRepository(input.repoDir)
    : { dir: '', technologies: [], projectTypes: [] };

  const resolution = resolveStandards(registry, {
    technologies: repoFacts.technologies,
    projectTypes: repoFacts.projectTypes,
    taskTypes: cfg?.taskTypes ?? [input.taskProfile.task_type],
    role: input.taskProfile.role,
    riskLevel: input.taskProfile.risk_level,
    include: cfg?.include,
    exclude: cfg?.exclude,
  });

  if (resolution.errors.length > 0) {
    throw new ContextAssemblyError('Standards resolution failed', resolution.errors);
  }

  return {
    resolution,
    standardsLockDigest: cfg?.lockDigest ?? registry.digest,
  };
}

function buildInstructionItems(resolution: Resolution): ContextItem[] {
  const policies: ContextItem[] = [];
  const rules: ContextItem[] = [];
  const skills: ContextItem[] = [];

  for (const { standard, reasons } of resolution.standards) {
    const item = standardToContextItem(standard, reasons);
    if (standard.kind === 'policy') policies.push(item);
    else rules.push(item);
  }

  for (const { skill, reasons } of resolution.skills) {
    // Defense-in-depth: never admit untrusted external skills with instruction authority.
    if (skill.manifest.trust === 'external_untrusted') continue;
    skills.push(skillToContextItem(skill, reasons));
  }

  return [...policies, ...rules, ...skills];
}

function standardToContextItem(standard: Standard, reasons: string[]): ContextItem {
  const rendered = [
    `${standard.id} ${standard.name} (v${standard.version})`,
    standard.description,
    ...standard.guidance,
  ].join('\n');

  const isPolicy = standard.kind === 'policy';
  const reasonSuffix = reasons.length > 0 ? `: ${reasons.join('; ')}` : '';
  const selectionReason = isPolicy
    ? `Mandatory enterprise policy ${standard.id}${reasonSuffix}.`
    : `Applicable engineering rule ${standard.id}${reasonSuffix}.`;

  return {
    id: `ctx-${standard.kind}-${standard.id.toLowerCase()}`,
    layer: standard.kind,
    authority: 'instruction',
    trust: 'system_instruction',
    source_ref: `governance/standards/${standard.id}.yaml`,
    version: standard.version,
    digest: standardContextDigest(standard),
    disclosure_level: 'full',
    token_count: estimateTokens(rendered),
    measurement: 'estimated',
    selection_reason: selectionReason,
  };
}

function skillToContextItem(skill: Skill, reasons: string[]): ContextItem {
  const { manifest } = skill;
  const reasonSuffix = reasons.length > 0 ? `: ${reasons.join('; ')}` : '';
  return {
    id: `ctx-skill-${manifest.key}`,
    layer: 'skill',
    authority: 'instruction',
    trust: 'system_instruction',
    source_ref: `skills/${manifest.key}/${manifest.entrypoint}`,
    version: manifest.version,
    digest: digestOf({ manifest, skill_md: skill.skillMd, files: skill.files }),
    disclosure_level: 'full',
    token_count: estimateTokens(skill.skillMd),
    measurement: 'estimated',
    selection_reason: `Selected verified skill ${manifest.key}${reasonSuffix}.`,
  };
}

// ------------------------------------------------------------------ work order, code, knowledge, history

/** Digest pinned by the `work_order` item; recomputed when the content is supplied to a model (supply.ts). */
export function workOrderContextDigest(workOrder: WorkOrderContextInput): string {
  return digestOf({
    id: workOrder.id,
    version: workOrder.version ?? null,
    title: workOrder.title,
    objective: workOrder.objective,
    requirements: workOrder.requirements ?? [],
    acceptance_criteria: workOrder.acceptanceCriteria ?? [],
    constraints: workOrder.constraints ?? [],
    ...(workOrder.clarifications && workOrder.clarifications.length > 0 ? { clarifications: workOrder.clarifications } : {}),
  });
}

/** Digest pinned by a `policy`/`rule` item for a registry standard. */
export function standardContextDigest(standard: Standard): string {
  return digestOf({ ...standard });
}

function buildWorkOrderItem(workOrder: WorkOrderContextInput): ContextItem {
  const lines = [`Work Order ${workOrder.id}: ${workOrder.title}`, workOrder.objective];
  if (workOrder.requirements && workOrder.requirements.length > 0) {
    lines.push('Requirements:');
    for (const req of workOrder.requirements) lines.push(`- ${req.id}: ${req.text}`);
  }
  if (workOrder.acceptanceCriteria && workOrder.acceptanceCriteria.length > 0) {
    lines.push('Acceptance Criteria:');
    for (const ac of workOrder.acceptanceCriteria) lines.push(`- ${ac.id}: ${ac.text}`);
  }
  if (workOrder.constraints && workOrder.constraints.length > 0) {
    lines.push('Constraints:');
    for (const constraint of workOrder.constraints) lines.push(`- ${constraint}`);
  }
  if (workOrder.clarifications && workOrder.clarifications.length > 0) {
    lines.push('Clarifications:');
    for (const c of workOrder.clarifications) lines.push(`- ${c.id}: ${c.question}`, `  Answer: ${c.answer}`);
  }

  const rendered = lines.join('\n');
  const digest = workOrderContextDigest(workOrder);

  return {
    id: `ctx-wo-${sanitizeIdentifier(workOrder.id)}`,
    layer: 'work_order',
    authority: 'instruction',
    trust: 'verified_data',
    source_ref: workOrder.sourceRef ?? `work_orders/${workOrder.id}`,
    version: workOrder.version ?? null,
    digest,
    disclosure_level: 'full',
    token_count: estimateTokens(rendered),
    measurement: 'estimated',
    selection_reason: 'Primary Work Order requirements and acceptance criteria for this execution.',
  };
}

function buildCodeItems(input: AssembleContextInput): ContextItem[] {
  const slicesByPath = new Map<string, CodeSlice>();
  const addSlice = (slice: CodeSlice) => {
    const existing = slicesByPath.get(slice.path);
    if (!existing || slice.score > existing.score) {
      slicesByPath.set(slice.path, slice);
    }
  };

  for (const slice of input.codeSlices ?? []) addSlice(slice);
  if (input.repoDir && input.repoQuery) {
    for (const slice of searchRepository(input.repoDir, input.repoQuery)) addSlice(slice);
  }

  const ordered = [...slicesByPath.values()].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return compareAscii(a.path, b.path);
  });

  return ordered.map((slice, index): ContextItem => ({
    id: `ctx-code-${String(index + 1).padStart(3, '0')}`,
    layer: 'code',
    authority: 'data_only',
    trust: 'verified_data',
    source_ref: slice.gitRevision ? `${slice.path}@${slice.gitRevision}` : slice.path,
    version: slice.gitRevision,
    digest: slice.digest,
    disclosure_level: slice.truncated ? 'summary' : 'full',
    token_count: slice.estimatedTokens,
    measurement: slice.measurement,
    selection_reason: ensureReason(slice.selectionReason, `Relevant repository code slice from ${slice.path}.`),
  }));
}

function buildKnowledgeItems(items: readonly KnowledgeContextInput[]): ContextItem[] {
  return items.map((entry, index): ContextItem => {
    const layer = entry.layer ?? 'knowledge';
    // Hard invariant (ADR-0013 / STD-GEN-004): untrusted data NEVER carries instruction authority;
    // knowledge and architectural decision items are strictly framed as reference data (`data_only`).
    const authority: ContextAuthority = 'data_only';
    const { tokenCount, measurement } = resolveTokenCount(entry.tokenCount, entry.measurement, entry.content);
    const digest = entry.digest ?? `sha256:${sha256Hex(entry.content ?? entry.sourceRef)}`;

    return {
      id: entry.id ?? `ctx-${layer}-${String(index + 1).padStart(3, '0')}`,
      layer,
      authority,
      trust: entry.trust,
      source_ref: entry.sourceRef,
      version: entry.version ?? null,
      digest,
      disclosure_level: entry.disclosureLevel ?? 'summary',
      token_count: tokenCount,
      measurement,
      selection_reason: ensureReason(entry.selectionReason, `Contextual ${layer} reference (${entry.trust}).`),
    };
  });
}

function buildHistoryItems(items: readonly StateSnapshotInput[]): ContextItem[] {
  return items.map((entry, index): ContextItem => {
    const { tokenCount, measurement } = resolveTokenCount(entry.tokenCount, entry.measurement, entry.content);
    const digest = entry.digest ?? `sha256:${sha256Hex(entry.content)}`;

    return {
      id: entry.id ?? `ctx-state-${String(index + 1).padStart(3, '0')}`,
      layer: 'state_snapshot',
      authority: 'data_only',
      trust: 'verified_data',
      source_ref: entry.sourceRef,
      version: entry.version ?? null,
      digest,
      disclosure_level: entry.disclosureLevel ?? 'summary',
      token_count: tokenCount,
      measurement,
      selection_reason: ensureReason(
        entry.selectionReason,
        'Task checkpoint state snapshot for multi-step execution continuity.',
      ),
    };
  });
}

// ------------------------------------------------------------------ experience evaluation & framing

interface ExperienceEvaluation {
  memoryMode: MemoryMode;
  candidatesEvaluated: number;
  initialSkipReason: string | null;
  items: ContextItem[];
  refByItemId: Map<string, ExperienceRef>;
}

function evaluateExperienceCandidates(params: {
  candidates: readonly ExperienceCandidate[];
  scope: ContextScope;
  taskProfile: TaskProfile;
  memoryMode: MemoryMode;
  allocatedExperienceTokens: number;
  minRelevance: number;
  memorySkipReason?: string;
}): ExperienceEvaluation {
  const { candidates, scope, taskProfile, memoryMode, allocatedExperienceTokens, minRelevance } = params;

  if (memoryMode === 'none') {
    const reason = params.memorySkipReason?.trim();
    return {
      memoryMode,
      candidatesEvaluated: 0,
      initialSkipReason: reason && reason.length > 0 ? reason : 'Experience retrieval disabled because memory_mode is none.',
      items: [],
      refByItemId: new Map(),
    };
  }

  const candidatesEvaluated = candidates.length;
  if (candidatesEvaluated === 0) {
    return {
      memoryMode,
      candidatesEvaluated: 0,
      initialSkipReason: 'No experience candidates were available for evaluation.',
      items: [],
      refByItemId: new Map(),
    };
  }

  if (allocatedExperienceTokens === 0) {
    return {
      memoryMode,
      candidatesEvaluated,
      initialSkipReason: 'Experience retrieval skipped because experience layer budget is zero.',
      items: [],
      refByItemId: new Map(),
    };
  }

  // Strict safety & tenant isolation filtering (ADR-0012 / ADR-0013 / STD-GEN-006).
  let rejectedSynthetic = 0;
  let rejectedUnverified = 0;
  let rejectedTenant = 0;

  const trusted: ExperienceCandidate[] = [];
  for (const candidate of candidates) {
    if (candidate.dataOrigin === 'synthetic_fixture') {
      rejectedSynthetic += 1;
      continue;
    }
    if (candidate.verified !== true) {
      rejectedUnverified += 1;
      continue;
    }
    if (!matchesTenantScope(candidate, scope)) {
      rejectedTenant += 1;
      continue;
    }
    trusted.push(candidate);
  }

  if (trusted.length === 0) {
    const reasons: string[] = [];
    if (rejectedSynthetic > 0) reasons.push(`${rejectedSynthetic} synthetic_fixture`);
    if (rejectedUnverified > 0) reasons.push(`${rejectedUnverified} unverified`);
    if (rejectedTenant > 0) reasons.push(`${rejectedTenant} cross-tenant`);
    return {
      memoryMode,
      candidatesEvaluated,
      initialSkipReason: `All ${candidatesEvaluated} experience candidate(s) filtered out (${reasons.join(', ')}).`,
      items: [],
      refByItemId: new Map(),
    };
  }

  // Selective skip_experience based on risk level and mechanism match relevance.
  const isLowRisk = taskProfile.risk_level === 'low';
  const relevanceFloor = isLowRisk ? Math.max(minRelevance, LOW_RISK_MECHANISM_THRESHOLD) : minRelevance;

  const eligible = trusted.filter((candidate) => {
    if (isLowRisk && candidate.mechanismMatch !== true) return false;
    return candidate.relevanceScore >= relevanceFloor;
  });

  if (eligible.length === 0) {
    const skipReason = isLowRisk
      ? 'Low-risk task has no high-relevance verified mechanism match; skipping experience retrieval.'
      : `No verified same-tenant experience candidate met relevance threshold ${relevanceFloor.toFixed(2)}.`;
    return {
      memoryMode,
      candidatesEvaluated,
      initialSkipReason: skipReason,
      items: [],
      refByItemId: new Map(),
    };
  }

  // Deduplicate by (kind, id, version) and rank deterministically.
  const deduped = new Map<string, ExperienceCandidate>();
  for (const candidate of eligible) {
    const key = `${candidate.kind}:${candidate.id}@${candidate.version}`;
    const existing = deduped.get(key);
    if (!existing || candidate.relevanceScore > existing.relevanceScore) {
      deduped.set(key, candidate);
    }
  }

  const ranked = [...deduped.values()].sort((a, b) => {
    const mechDiff = (b.mechanismMatch ? 1 : 0) - (a.mechanismMatch ? 1 : 0);
    if (mechDiff !== 0) return mechDiff;
    if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
    const idCmp = compareAscii(a.id, b.id);
    if (idCmp !== 0) return idCmp;
    return b.version - a.version;
  });

  const items: ContextItem[] = [];
  const refByItemId = new Map<string, ExperienceRef>();

  ranked.forEach((candidate, index) => {
    const itemId = `ctx-exp-${String(index + 1).padStart(3, '0')}`;
    const disclosureLevel: ExperienceDisclosureLevel = candidate.disclosureLevel ?? 'insight';
    const { tokenCount, measurement } = resolveTokenCount(
      candidate.tokenCount,
      candidate.measurement,
      candidate.summary,
    );

    const item: ContextItem = {
      id: itemId,
      layer: 'experience',
      // Hard invariant (ADR-0012 / STD-GEN-006): experience is evidence, NEVER instruction.
      authority: 'data_only',
      trust: 'verified_data',
      source_ref: candidate.sourceRef ?? `experience/${candidate.kind}s/${candidate.id}`,
      version: String(candidate.version),
      digest: candidate.digest,
      disclosure_level: disclosureLevel,
      token_count: tokenCount,
      measurement,
      selection_reason: ensureReason(
        candidate.selectionReason,
        `Verified same-tenant ${candidate.kind} matched (relevance ${candidate.relevanceScore.toFixed(2)}); framed data_only.`,
      ),
    };

    items.push(item);
    refByItemId.set(itemId, {
      kind: candidate.kind,
      id: candidate.id,
      version: candidate.version,
      digest: candidate.digest,
      disclosure_level: disclosureLevel,
    });
  });

  return {
    memoryMode,
    candidatesEvaluated,
    initialSkipReason: null,
    items,
    refByItemId,
  };
}

function finalizeExperienceDecision(
  evaluation: ExperienceEvaluation,
  survivingItems: readonly ContextItem[],
): ExperienceDecision {
  if (evaluation.initialSkipReason !== null) {
    return {
      outcome: 'skipped',
      memory_mode: evaluation.memoryMode,
      candidates_evaluated: evaluation.candidatesEvaluated,
      skip_reason: evaluation.initialSkipReason,
      selected_refs: [],
    };
  }

  const selectedRefs: ExperienceRef[] = [];
  for (const item of survivingItems) {
    if (item.layer !== 'experience') continue;
    const ref = evaluation.refByItemId.get(item.id);
    if (ref) selectedRefs.push(ref);
  }

  if (selectedRefs.length === 0) {
    return {
      outcome: 'skipped',
      memory_mode: evaluation.memoryMode,
      candidates_evaluated: evaluation.candidatesEvaluated,
      skip_reason: 'Experience budget exhausted after reserving space for higher-priority and protected layers.',
      selected_refs: [],
    };
  }

  return {
    outcome: 'retrieved',
    memory_mode: evaluation.memoryMode,
    candidates_evaluated: evaluation.candidatesEvaluated,
    skip_reason: null,
    selected_refs: selectedRefs,
  };
}

function matchesTenantScope(candidate: ExperienceCandidate, scope: ContextScope): boolean {
  if (candidate.enterpriseId !== scope.enterprise_id) return false;
  if (candidate.companyId !== scope.company_id) return false;
  if (scope.company_key !== null && candidate.companyKey != null && candidate.companyKey !== scope.company_key) {
    return false;
  }
  return true;
}

// ------------------------------------------------------------------ helpers

function recomputeBudgetLayers(
  plan: BudgetPlan,
  items: readonly ContextItem[],
  flags: { historyTruncated: boolean; codeTruncated: boolean; knowledgeTruncated: boolean },
): BudgetPlan['layers'] {
  const byBucket = {
    instructions: [] as ContextItem[],
    work_order: [] as ContextItem[],
    code: [] as ContextItem[],
    knowledge: [] as ContextItem[],
    experience: [] as ContextItem[],
    history: [] as ContextItem[],
  };

  for (const item of items) {
    const bucket = budgetLayerForItemLayer(item.layer);
    if (bucket !== 'tools') {
      byBucket[bucket].push(item);
    }
  }

  return {
    instructions: summarizeLayerAllocation(
      plan.layers.instructions.allocated_tokens,
      byBucket.instructions,
      false,
    ),
    work_order: summarizeLayerAllocation(
      plan.layers.work_order.allocated_tokens,
      byBucket.work_order,
      plan.protected_layers.includes('work_order') ? false : plan.layers.work_order.truncated,
    ),
    code: summarizeLayerAllocation(plan.layers.code.allocated_tokens, byBucket.code, flags.codeTruncated),
    knowledge: summarizeLayerAllocation(
      plan.layers.knowledge.allocated_tokens,
      byBucket.knowledge,
      flags.knowledgeTruncated,
    ),
    experience: summarizeLayerAllocation(
      plan.layers.experience.allocated_tokens,
      byBucket.experience,
      plan.layers.experience.truncated,
    ),
    tools: { ...plan.layers.tools },
    history: summarizeLayerAllocation(plan.layers.history.allocated_tokens, byBucket.history, flags.historyTruncated),
  };
}

function resolveTokenCount(
  explicitCount: number | null | undefined,
  explicitMeasurement: TokenMeasurement | undefined,
  content: string | undefined,
): { tokenCount: number | null; measurement: TokenMeasurement } {
  if (explicitMeasurement === 'unknown' || (explicitCount === null && content === undefined)) {
    return { tokenCount: null, measurement: 'unknown' };
  }
  if (typeof explicitCount === 'number') {
    return { tokenCount: explicitCount, measurement: explicitMeasurement ?? 'actual' };
  }
  if (content !== undefined) {
    return { tokenCount: estimateTokens(content), measurement: 'estimated' };
  }
  return { tokenCount: null, measurement: 'unknown' };
}

function ensureReason(reason: string | undefined, fallback: string): string {
  const trimmed = reason?.trim() ?? '';
  return trimmed.length >= 5 ? trimmed : fallback;
}

function sanitizeIdentifier(value: string): string {
  const sanitized = value.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return sanitized.length > 0 ? sanitized : 'item';
}

function deduplicatePreserveOrder(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    if (seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
