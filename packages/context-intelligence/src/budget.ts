import { ContextAssemblyError } from './schema.ts';
import type {
  BudgetLayerName,
  BudgetLayers,
  BudgetPlan,
  ContextItem,
  ContextItemLayer,
  LayerAllocation,
  MemoryMode,
  ProtectedLayer,
  RiskLevel,
  TaskComplexity,
  TokenMeasurement,
} from './types.ts';

export const BUDGET_LAYER_ORDER: readonly BudgetLayerName[] = [
  'instructions',
  'work_order',
  'code',
  'knowledge',
  'experience',
  'tools',
  'history',
] as const;

/** Eviction/reclaim priority order: lowest priority layers are trimmed first. */
const RECLAIM_PRIORITY: readonly BudgetLayerName[] = [
  'history',
  'experience',
  'knowledge',
  'code',
  'tools',
  'work_order',
] as const;

export interface PlanContextBudgetInput {
  modelContextWindow: number;
  outputReserveTokens?: number;
  riskLevel: RiskLevel;
  complexity: TaskComplexity;
  memoryMode?: MemoryMode;
  maxInputTokens?: number;
  extraProtectedLayers?: ProtectedLayer[];
}

export interface ToolBudgetUsage {
  usedTokens: number | null;
  measurement: TokenMeasurement;
  truncated?: boolean;
}

export interface EnforceBudgetOptions {
  tools?: ToolBudgetUsage;
  /**
   * Behavior if protected layers alone exceed `modelContextWindow - outputReserveTokens`:
   * - `'preserve'` (default): never drop protected items; evict all compressible layers and report `protectedOverflowTokens > 0`.
   * - `'fail'`: throw `ContextAssemblyError` (ADR-0013 explicit escalation).
   */
  onProtectedOverflow?: 'preserve' | 'fail';
}

export interface EnforceBudgetResult {
  budgetPlan: BudgetPlan;
  items: ContextItem[];
  droppedItems: ContextItem[];
  protectedOverflowTokens: number;
}

const MIN_MODEL_CONTEXT_WINDOW = 1024;
const MIN_OUTPUT_RESERVE_TOKENS = 256;

const COMPLEXITY_MAX_INPUT: Record<TaskComplexity, number> = {
  trivial: 24_000,
  standard: 96_000,
  complex: 160_000,
  high_stakes: Number.MAX_SAFE_INTEGER,
};

const BASE_WEIGHTS: Record<TaskComplexity, Record<BudgetLayerName, number>> = {
  trivial: {
    instructions: 24,
    work_order: 16,
    code: 36,
    knowledge: 8,
    experience: 4,
    tools: 6,
    history: 6,
  },
  standard: {
    instructions: 14,
    work_order: 10,
    code: 46,
    knowledge: 10,
    experience: 8,
    tools: 6,
    history: 6,
  },
  complex: {
    instructions: 12,
    work_order: 10,
    code: 44,
    knowledge: 12,
    experience: 8,
    tools: 6,
    history: 8,
  },
  high_stakes: {
    instructions: 16,
    work_order: 12,
    code: 36,
    knowledge: 12,
    experience: 10,
    tools: 6,
    history: 8,
  },
};

/**
 * Maps a `ContextItem.layer` to its governing budget bucket in `BudgetPlan.layers`.
 */
export function budgetLayerForItemLayer(layer: ContextItemLayer): BudgetLayerName {
  switch (layer) {
    case 'policy':
    case 'rule':
    case 'skill':
      return 'instructions';
    case 'work_order':
      return 'work_order';
    case 'code':
      return 'code';
    case 'decision':
    case 'knowledge':
      return 'knowledge';
    case 'experience':
      return 'experience';
    case 'state_snapshot':
      return 'history';
  }
}

/**
 * Context Budget Planner (Constitution v3.0 §9.4, ADR-0013 §4).
 * Computes proportional layer budgets adapted to model context window, risk level,
 * and complexity. Guarantees `'policy'` is always in `protected_layers`, and adds
 * `'work_order'` for high/critical risk tasks.
 */
export function planContextBudget(input: PlanContextBudgetInput): BudgetPlan {
  const { modelContextWindow, riskLevel, complexity } = input;
  assertSafeInt(modelContextWindow, 'modelContextWindow', MIN_MODEL_CONTEXT_WINDOW);

  const outputReserveTokens =
    input.outputReserveTokens ??
    Math.max(MIN_OUTPUT_RESERVE_TOKENS, Math.min(16_384, Math.floor(modelContextWindow * 0.1)));
  assertSafeInt(outputReserveTokens, 'outputReserveTokens', MIN_OUTPUT_RESERVE_TOKENS);

  if (outputReserveTokens >= modelContextWindow) {
    throw new ContextAssemblyError(
      `outputReserveTokens (${outputReserveTokens}) must be less than modelContextWindow (${modelContextWindow})`,
    );
  }

  const availableInputTokens = modelContextWindow - outputReserveTokens;
  let targetTotal = Math.min(availableInputTokens, COMPLEXITY_MAX_INPUT[complexity]);
  if (input.maxInputTokens !== undefined) {
    assertSafeInt(input.maxInputTokens, 'maxInputTokens', 0);
    targetTotal = Math.min(availableInputTokens, input.maxInputTokens);
  }

  const weights: Record<BudgetLayerName, number> = { ...BASE_WEIGHTS[complexity] };

  if (riskLevel === 'low') {
    weights.experience = complexity === 'trivial' ? 0 : Math.floor(weights.experience / 2);
  } else if (riskLevel === 'high') {
    weights.instructions += 4;
    weights.work_order += 4;
    weights.experience += 2;
  } else if (riskLevel === 'critical') {
    weights.instructions += 6;
    weights.work_order += 6;
    weights.experience += 4;
  }

  if (input.memoryMode === 'none') {
    weights.experience = 0;
  }

  const allocations = allocateProportionally(targetTotal, weights);
  const protectedLayers = buildProtectedLayers(riskLevel, input.extraProtectedLayers);

  const layers: BudgetLayers = {
    instructions: makeEmptyAllocation(allocations.instructions),
    work_order: makeEmptyAllocation(allocations.work_order),
    code: makeEmptyAllocation(allocations.code),
    knowledge: makeEmptyAllocation(allocations.knowledge),
    experience: makeEmptyAllocation(allocations.experience),
    tools: makeEmptyAllocation(allocations.tools),
    history: makeEmptyAllocation(allocations.history),
  };

  return {
    model_context_window: modelContextWindow,
    output_reserve_tokens: outputReserveTokens,
    total_allocated_tokens: targetTotal,
    protected_layers: protectedLayers,
    layers,
  };
}

/**
 * Enforces a `BudgetPlan` against candidate `ContextItem`s.
 *
 * Hard invariants (`context-packet.v1.schema.json`, ADR-0013 §4):
 * - The `instructions` layer (`policy`, `rule`, `skill`) is NEVER truncated (`layers.instructions.truncated === false`).
 * - Any item whose layer (or governing budget layer) is in `protected_layers`
 *   (e.g., `'work_order'` on high/critical risk) is NEVER dropped or marked truncated.
 * - When `instructions` or protected items exceed their initial layer share, budget is first expanded
 *   up to `model_context_window - output_reserve_tokens`, then reclaimed from
 *   lower-priority non-protected layers (`history` -> `experience` -> `knowledge` -> `code` -> `tools`
 *   -> non-protected `work_order`).
 * - Lower-priority items exceeding remaining layer allocations are truncated cleanly,
 *   accurately marking `truncated: true` on affected layers.
 */
export function enforceContextBudget(
  plan: BudgetPlan,
  candidateItems: readonly ContextItem[],
  options: EnforceBudgetOptions = {},
): EnforceBudgetResult {
  const protectedSet = new Set<ProtectedLayer>(plan.protected_layers);
  protectedSet.add('policy');
  const protectedLayers: ProtectedLayer[] = [...protectedSet];

  const availableInputTokens = plan.model_context_window - plan.output_reserve_tokens;
  const allocated: Record<BudgetLayerName, number> = {
    instructions: plan.layers.instructions.allocated_tokens,
    work_order: plan.layers.work_order.allocated_tokens,
    code: plan.layers.code.allocated_tokens,
    knowledge: plan.layers.knowledge.allocated_tokens,
    experience: plan.layers.experience.allocated_tokens,
    tools: plan.layers.tools.allocated_tokens,
    history: plan.layers.history.allocated_tokens,
  };

  const isItemProtected = (item: ContextItem): boolean => {
    const budgetBucket = budgetLayerForItemLayer(item.layer);
    if (budgetBucket === 'instructions') return true;
    return protectedSet.has(item.layer) || protectedSet.has(budgetBucket);
  };

  // Group items by budget bucket, preserving relative order.
  const grouped: Record<BudgetLayerName, ContextItem[]> = {
    instructions: [],
    work_order: [],
    code: [],
    knowledge: [],
    experience: [],
    tools: [],
    history: [],
  };
  for (const item of candidateItems) {
    grouped[budgetLayerForItemLayer(item.layer)].push(item);
  }

  // Compute minimum tokens required by protected items in each bucket.
  const protectedRequired: Record<BudgetLayerName, number> = {
    instructions: 0,
    work_order: 0,
    code: 0,
    knowledge: 0,
    experience: 0,
    tools: 0,
    history: 0,
  };
  let totalProtectedTokens = 0;
  for (const layerName of BUDGET_LAYER_ORDER) {
    for (const item of grouped[layerName]) {
      if (isItemProtected(item) && item.token_count !== null) {
        protectedRequired[layerName] += item.token_count;
        totalProtectedTokens += item.token_count;
      }
    }
  }

  const protectedOverflowTokens = Math.max(0, totalProtectedTokens - availableInputTokens);
  if (protectedOverflowTokens > 0 && options.onProtectedOverflow === 'fail') {
    throw new ContextAssemblyError(
      `Mandatory protected layers require ${totalProtectedTokens} tokens, exceeding available model input budget of ${availableInputTokens} tokens`,
    );
  }

  // Rebalance allocations so every layer with protected items has enough allocation to cover them.
  let currentTotalAllocated = sumAllocated(allocated);
  for (const layerName of BUDGET_LAYER_ORDER) {
    const needed = protectedRequired[layerName];
    if (needed <= allocated[layerName]) continue;

    let deficit = needed - allocated[layerName];

    // Step 1: Use spare headroom between currentTotalAllocated and availableInputTokens.
    const headroom = Math.max(0, availableInputTokens - currentTotalAllocated);
    if (headroom > 0) {
      const fromHeadroom = Math.min(deficit, headroom);
      allocated[layerName] += fromHeadroom;
      currentTotalAllocated += fromHeadroom;
      deficit -= fromHeadroom;
    }

    // Step 2: Reclaim tokens from non-protected layers in reverse priority order.
    if (deficit > 0) {
      for (const donor of RECLAIM_PRIORITY) {
        if (deficit <= 0) break;
        if (donor === layerName) continue;
        const donorFloor = protectedRequired[donor];
        const reclaimable = Math.max(0, allocated[donor] - donorFloor);
        if (reclaimable === 0) continue;
        const taken = Math.min(deficit, reclaimable);
        allocated[donor] -= taken;
        allocated[layerName] += taken;
        deficit -= taken;
      }
    }

    // Step 3: If protected items exceed entire window (preserve mode), expand layer floor so policies are never dropped.
    if (deficit > 0) {
      allocated[layerName] += deficit;
      currentTotalAllocated += deficit;
    }
  }

  // Enforce budgets per layer cleanly.
  const keptByLayer: Record<BudgetLayerName, ContextItem[]> = {
    instructions: [],
    work_order: [],
    code: [],
    knowledge: [],
    experience: [],
    tools: [],
    history: [],
  };
  const droppedItems: ContextItem[] = [];
  const finalLayers: Record<BudgetLayerName, LayerAllocation> = {
    instructions: makeEmptyAllocation(allocated.instructions),
    work_order: makeEmptyAllocation(allocated.work_order),
    code: makeEmptyAllocation(allocated.code),
    knowledge: makeEmptyAllocation(allocated.knowledge),
    experience: makeEmptyAllocation(allocated.experience),
    tools: makeEmptyAllocation(allocated.tools),
    history: makeEmptyAllocation(allocated.history),
  };

  for (const layerName of BUDGET_LAYER_ORDER) {
    if (layerName === 'tools') {
      finalLayers.tools = resolveToolAllocation(allocated.tools, options.tools);
      continue;
    }

    const layerItems = grouped[layerName];
    const limit = allocated[layerName];
    const { kept, dropped, truncated } = selectLayerItems(layerName, layerItems, limit, isItemProtected);
    keptByLayer[layerName] = kept;
    droppedItems.push(...dropped);
    finalLayers[layerName] = summarizeLayerAllocation(limit, kept, truncated);
  }

  // Reassemble kept items in canonical stable-prefix-first order.
  const orderedKeptItems: ContextItem[] = [
    ...keptByLayer.instructions,
    ...keptByLayer.work_order,
    ...keptByLayer.code,
    ...keptByLayer.knowledge,
    ...keptByLayer.experience,
    ...keptByLayer.history,
  ];

  const budgetPlan: BudgetPlan = {
    model_context_window: plan.model_context_window,
    output_reserve_tokens: plan.output_reserve_tokens,
    total_allocated_tokens: sumAllocated(allocated),
    protected_layers: protectedLayers,
    layers: finalLayers,
  };

  return {
    budgetPlan,
    items: orderedKeptItems,
    droppedItems,
    protectedOverflowTokens,
  };
}

/**
 * Recomputes a `LayerAllocation` accurately from the surviving items in that bucket.
 * Preserves truthful `unknown` measurement (`used_tokens: null`) whenever any item has unknown tokens.
 */
export function summarizeLayerAllocation(
  allocatedTokens: number,
  items: readonly ContextItem[],
  truncated: boolean,
): LayerAllocation {
  if (items.length === 0) {
    return {
      allocated_tokens: allocatedTokens,
      used_tokens: 0,
      measurement: 'actual',
      truncated,
    };
  }

  let hasUnknown = false;
  let hasEstimated = false;
  let usedTokens = 0;

  for (const item of items) {
    if (item.measurement === 'unknown' || item.token_count === null) {
      hasUnknown = true;
    } else {
      usedTokens += item.token_count;
      if (item.measurement === 'estimated') hasEstimated = true;
    }
  }

  if (hasUnknown) {
    return {
      allocated_tokens: allocatedTokens,
      used_tokens: null,
      measurement: 'unknown',
      truncated,
    };
  }

  return {
    allocated_tokens: allocatedTokens,
    used_tokens: usedTokens,
    measurement: hasEstimated ? 'estimated' : 'actual',
    truncated,
  };
}

// ------------------------------------------------------------------ internals

function selectLayerItems(
  layerName: BudgetLayerName,
  layerItems: readonly ContextItem[],
  limit: number,
  isItemProtected: (item: ContextItem) => boolean,
): { kept: ContextItem[]; dropped: ContextItem[]; truncated: boolean } {
  const prioritized =
    layerName === 'instructions'
      ? [...layerItems].sort((a, b) => instructionRank(a.layer) - instructionRank(b.layer))
      : [...layerItems];

  const kept: ContextItem[] = [];
  const dropped: ContextItem[] = [];
  let runningTokens = 0;
  let truncated = false;

  // Pass 1: Reserve space for all protected items (never dropped).
  const protectedItems: ContextItem[] = [];
  const compressibleItems: ContextItem[] = [];
  for (const item of prioritized) {
    if (isItemProtected(item)) {
      protectedItems.push(item);
      if (item.token_count !== null) runningTokens += item.token_count;
    } else {
      compressibleItems.push(item);
    }
  }
  kept.push(...protectedItems);

  // Pass 2: Fill remaining layer budget with non-protected items in priority order.
  for (const item of compressibleItems) {
    if (item.token_count === null) {
      if (limit === 0) {
        dropped.push(item);
        truncated = true;
      } else {
        kept.push(item);
      }
      continue;
    }

    if (runningTokens + item.token_count <= limit) {
      kept.push(item);
      runningTokens += item.token_count;
    } else {
      dropped.push(item);
      truncated = true;
    }
  }

  return { kept, dropped, truncated };
}

function instructionRank(layer: ContextItemLayer): number {
  if (layer === 'policy') return 0;
  if (layer === 'rule') return 1;
  if (layer === 'skill') return 2;
  return 3;
}

function resolveToolAllocation(allocatedTokens: number, tools?: ToolBudgetUsage): LayerAllocation {
  if (!tools) {
    return makeEmptyAllocation(allocatedTokens);
  }
  if (tools.measurement === 'unknown' || tools.usedTokens === null) {
    return {
      allocated_tokens: allocatedTokens,
      used_tokens: null,
      measurement: 'unknown',
      truncated: Boolean(tools.truncated),
    };
  }
  assertSafeInt(tools.usedTokens, 'tools.usedTokens', 0);
  const exceeds = tools.usedTokens > allocatedTokens;
  return {
    allocated_tokens: allocatedTokens,
    used_tokens: exceeds ? allocatedTokens : tools.usedTokens,
    measurement: tools.measurement,
    truncated: Boolean(tools.truncated) || exceeds,
  };
}

function buildProtectedLayers(riskLevel: RiskLevel, extra?: ProtectedLayer[]): ProtectedLayer[] {
  const ordered: ProtectedLayer[] = ['policy'];
  if (riskLevel === 'high' || riskLevel === 'critical') {
    ordered.push('work_order');
  }
  if (extra) {
    for (const layer of extra) {
      if (!ordered.includes(layer)) ordered.push(layer);
    }
  }
  return ordered;
}

function allocateProportionally(
  totalTokens: number,
  weights: Record<BudgetLayerName, number>,
): Record<BudgetLayerName, number> {
  const result: Record<BudgetLayerName, number> = {
    instructions: 0,
    work_order: 0,
    code: 0,
    knowledge: 0,
    experience: 0,
    tools: 0,
    history: 0,
  };

  if (totalTokens === 0) return result;

  const weightSum = BUDGET_LAYER_ORDER.reduce((sum, key) => sum + weights[key], 0);
  if (weightSum <= 0) {
    result.instructions = totalTokens;
    return result;
  }

  const remainders: Array<{ layer: BudgetLayerName; remainder: number }> = [];
  let assigned = 0;

  for (const layer of BUDGET_LAYER_ORDER) {
    const exact = (totalTokens * weights[layer]) / weightSum;
    const floored = Math.floor(exact);
    result[layer] = floored;
    assigned += floored;
    remainders.push({ layer, remainder: exact - floored });
  }

  let leftover = totalTokens - assigned;
  remainders.sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder - a.remainder;
    return BUDGET_LAYER_ORDER.indexOf(a.layer) - BUDGET_LAYER_ORDER.indexOf(b.layer);
  });

  for (const entry of remainders) {
    if (leftover <= 0) break;
    if (weights[entry.layer] === 0) continue;
    result[entry.layer] += 1;
    leftover -= 1;
  }

  return result;
}

function makeEmptyAllocation(allocatedTokens: number): LayerAllocation {
  return {
    allocated_tokens: allocatedTokens,
    used_tokens: 0,
    measurement: 'actual',
    truncated: false,
  };
}

function sumAllocated(allocated: Record<BudgetLayerName, number>): number {
  return BUDGET_LAYER_ORDER.reduce((sum, key) => sum + allocated[key], 0);
}

function assertSafeInt(value: number, name: string, min: number): void {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new ContextAssemblyError(`${name} must be a safe integer >= ${min}, got ${String(value)}`);
  }
}
