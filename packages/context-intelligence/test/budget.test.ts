import { describe, expect, it } from 'vitest';
import {
  BUDGET_LAYER_ORDER,
  enforceContextBudget,
  planContextBudget,
} from '../src/budget.ts';
import { ContextAssemblyError } from '../src/schema.ts';
import type { ContextItem } from '../src/types.ts';

const DIGEST = 'sha256:1111111111111111111111111111111111111111111111111111111111111111';

function makeItem(overrides: Partial<ContextItem> & Pick<ContextItem, 'id' | 'layer'>): ContextItem {
  return {
    authority: overrides.layer === 'policy' || overrides.layer === 'work_order' ? 'instruction' : 'data_only',
    trust: overrides.layer === 'policy' ? 'system_instruction' : 'verified_data',
    source_ref: `ref/${overrides.id}`,
    version: '1.0.0',
    digest: DIGEST,
    disclosure_level: 'full',
    token_count: 100,
    measurement: 'estimated',
    selection_reason: `Test context item ${overrides.id} for budget enforcement.`,
    ...overrides,
  };
}

describe('planContextBudget', () => {
  it('allocates proportional budgets across all 7 layers summing exactly to total_allocated_tokens', () => {
    const plan = planContextBudget({
      modelContextWindow: 200_000,
      outputReserveTokens: 16_384,
      riskLevel: 'medium',
      complexity: 'standard',
    });

    const sum = BUDGET_LAYER_ORDER.reduce((acc, key) => acc + plan.layers[key].allocated_tokens, 0);
    expect(sum).toBe(plan.total_allocated_tokens);
    expect(plan.total_allocated_tokens).toBeLessThanOrEqual(plan.model_context_window - plan.output_reserve_tokens);
    expect(plan.protected_layers).toContain('policy');
    expect(plan.protected_layers).not.toContain('work_order');
    expect(plan.layers.code.allocated_tokens).toBeGreaterThan(plan.layers.history.allocated_tokens);
  });

  it('always protects policy and adds work_order for high and critical risk levels', () => {
    const highPlan = planContextBudget({
      modelContextWindow: 128_000,
      outputReserveTokens: 8_192,
      riskLevel: 'high',
      complexity: 'complex',
    });
    const criticalPlan = planContextBudget({
      modelContextWindow: 128_000,
      outputReserveTokens: 8_192,
      riskLevel: 'critical',
      complexity: 'high_stakes',
    });

    expect(highPlan.protected_layers).toEqual(['policy', 'work_order']);
    expect(criticalPlan.protected_layers).toEqual(['policy', 'work_order']);
  });

  it('sets experience allocation to 0 when memoryMode is none or task is trivial low-risk', () => {
    const noMemory = planContextBudget({
      modelContextWindow: 64_000,
      outputReserveTokens: 4_096,
      riskLevel: 'medium',
      complexity: 'standard',
      memoryMode: 'none',
    });
    const trivialLow = planContextBudget({
      modelContextWindow: 64_000,
      outputReserveTokens: 4_096,
      riskLevel: 'low',
      complexity: 'trivial',
    });

    expect(noMemory.layers.experience.allocated_tokens).toBe(0);
    expect(trivialLow.layers.experience.allocated_tokens).toBe(0);
  });

  it('rejects invalid model context windows and output reserves', () => {
    expect(() =>
      planContextBudget({
        modelContextWindow: 512,
        outputReserveTokens: 256,
        riskLevel: 'low',
        complexity: 'trivial',
      }),
    ).toThrow(ContextAssemblyError);

    expect(() =>
      planContextBudget({
        modelContextWindow: 1024,
        outputReserveTokens: 1024,
        riskLevel: 'low',
        complexity: 'trivial',
      }),
    ).toThrow(ContextAssemblyError);
  });
});

describe('enforceContextBudget', () => {
  it('never drops mandatory policy items even at minimal context window (1024) and truncates lower layers cleanly', () => {
    const plan = planContextBudget({
      modelContextWindow: 1024,
      outputReserveTokens: 256,
      riskLevel: 'high',
      complexity: 'standard',
    });

    const items: ContextItem[] = [
      makeItem({ id: 'pol-1', layer: 'policy', token_count: 180 }),
      makeItem({ id: 'pol-2', layer: 'policy', token_count: 170 }),
      makeItem({ id: 'wo-1', layer: 'work_order', token_count: 150 }),
      makeItem({ id: 'code-1', layer: 'code', token_count: 160 }),
      makeItem({ id: 'code-2', layer: 'code', token_count: 250 }),
      makeItem({ id: 'exp-1', layer: 'experience', token_count: 140 }),
      makeItem({ id: 'hist-1', layer: 'state_snapshot', token_count: 120 }),
      makeItem({ id: 'hist-2', layer: 'state_snapshot', token_count: 120 }),
    ];

    const result = enforceContextBudget(plan, items);
    const keptIds = result.items.map((i) => i.id);

    // Protected policy + high-risk work_order are preserved untouched.
    expect(keptIds).toContain('pol-1');
    expect(keptIds).toContain('pol-2');
    expect(keptIds).toContain('wo-1');
    expect(result.budgetPlan.layers.instructions.truncated).toBe(false);
    expect(result.budgetPlan.layers.work_order.truncated).toBe(false);

    // Lower-priority layers were reclaimed / truncated cleanly.
    expect(keptIds).not.toContain('hist-1');
    expect(keptIds).not.toContain('hist-2');
    expect(result.budgetPlan.layers.history.truncated).toBe(true);
    expect(result.budgetPlan.layers.experience.truncated).toBe(true);
    expect(result.budgetPlan.layers.code.truncated).toBe(true);
    expect(keptIds).toContain('code-1');
    expect(keptIds).not.toContain('code-2');

    // Knowledge had no items, so it must not falsely report truncation.
    expect(result.budgetPlan.layers.knowledge.truncated).toBe(false);
    expect(result.protectedOverflowTokens).toBe(0);
  });

  it('never truncates the instructions layer (policies, rules, skills) by rebalancing from lower-priority layers', () => {
    const plan = planContextBudget({
      modelContextWindow: 1024,
      outputReserveTokens: 256,
      riskLevel: 'high',
      complexity: 'standard',
    });

    const items: ContextItem[] = [
      makeItem({ id: 'pol-1', layer: 'policy', token_count: 150 }),
      makeItem({ id: 'rule-1', layer: 'rule', authority: 'instruction', trust: 'system_instruction', token_count: 140 }),
      makeItem({ id: 'skill-1', layer: 'skill', authority: 'instruction', trust: 'system_instruction', token_count: 130 }),
      makeItem({ id: 'wo-1', layer: 'work_order', token_count: 120 }),
      makeItem({ id: 'code-1', layer: 'code', token_count: 200 }),
      makeItem({ id: 'code-2', layer: 'code', token_count: 200 }),
      makeItem({ id: 'exp-1', layer: 'experience', token_count: 100 }),
      makeItem({ id: 'hist-1', layer: 'state_snapshot', token_count: 100 }),
    ];

    const result = enforceContextBudget(plan, items);
    const keptIds = result.items.map((i) => i.id);

    expect(keptIds).toContain('pol-1');
    expect(keptIds).toContain('rule-1');
    expect(keptIds).toContain('skill-1');
    expect(keptIds).toContain('wo-1');
    expect(result.budgetPlan.layers.instructions.truncated).toBe(false);
    expect(result.budgetPlan.layers.instructions.allocated_tokens).toBeGreaterThanOrEqual(420);
    expect(result.budgetPlan.layers.work_order.truncated).toBe(false);
    expect(result.budgetPlan.layers.history.truncated).toBe(true);
    expect(result.budgetPlan.layers.experience.truncated).toBe(true);
    expect(result.budgetPlan.layers.code.truncated).toBe(true);
  });

  it('supports fail-closed escalation when mandatory protected layers exceed the entire input window', () => {
    const plan = planContextBudget({
      modelContextWindow: 1024,
      outputReserveTokens: 256,
      riskLevel: 'critical',
      complexity: 'standard',
    });

    const oversizedPolicies: ContextItem[] = [
      makeItem({ id: 'pol-huge', layer: 'policy', token_count: 900 }),
      makeItem({ id: 'hist-1', layer: 'state_snapshot', token_count: 100 }),
    ];

    expect(() =>
      enforceContextBudget(plan, oversizedPolicies, { onProtectedOverflow: 'fail' }),
    ).toThrow(ContextAssemblyError);

    // In default 'preserve' mode, policies still survive untouched while compressible items are dropped.
    const preserved = enforceContextBudget(plan, oversizedPolicies);
    expect(preserved.items.map((i) => i.id)).toEqual(['pol-huge']);
    expect(preserved.protectedOverflowTokens).toBe(900 - 768);
    expect(preserved.budgetPlan.layers.history.truncated).toBe(true);
  });

  it('keeps unknown token counts truthful (null) instead of fabricating zeroes', () => {
    const plan = planContextBudget({
      modelContextWindow: 16_000,
      outputReserveTokens: 1_024,
      riskLevel: 'medium',
      complexity: 'standard',
    });

    const items: ContextItem[] = [
      makeItem({ id: 'pol-1', layer: 'policy', token_count: 100, measurement: 'actual' }),
      makeItem({
        id: 'know-unknown',
        layer: 'knowledge',
        trust: 'untrusted_data',
        authority: 'data_only',
        token_count: null,
        measurement: 'unknown',
      }),
    ];

    const result = enforceContextBudget(plan, items);
    expect(result.budgetPlan.layers.knowledge.measurement).toBe('unknown');
    expect(result.budgetPlan.layers.knowledge.used_tokens).toBeNull();
  });
});
