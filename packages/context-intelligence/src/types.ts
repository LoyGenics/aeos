import type { RiskLevel } from '@aeos/standards';

export type { RiskLevel };

export type DataOrigin = 'production' | 'research' | 'synthetic_fixture';

export type TaskComplexity = 'trivial' | 'standard' | 'complex' | 'high_stakes';

export type BudgetLayerName =
  | 'instructions'
  | 'work_order'
  | 'code'
  | 'knowledge'
  | 'experience'
  | 'tools'
  | 'history';

export type ContextItemLayer =
  | 'policy'
  | 'rule'
  | 'skill'
  | 'work_order'
  | 'code'
  | 'decision'
  | 'knowledge'
  | 'experience'
  | 'state_snapshot';

export type ProtectedLayer =
  | 'policy'
  | 'rule'
  | 'skill'
  | 'instructions'
  | 'work_order'
  | 'code'
  | 'decision'
  | 'knowledge'
  | 'experience'
  | 'state_snapshot'
  | 'tools'
  | 'history';

export type ContextAuthority = 'instruction' | 'data_only';

export type ContextTrust = 'system_instruction' | 'verified_data' | 'untrusted_data';

export type DisclosureLevel = 'full' | 'summary' | 'insight' | 'relations' | 'evidence' | 'trace';

export type ExperienceDisclosureLevel = 'insight' | 'relations' | 'evidence' | 'trace';

export type TokenMeasurement = 'actual' | 'estimated' | 'unknown';

export type MemoryMode = 'none' | 'episodic' | 'experience_graph' | 'consequence_aware' | 'other';

export interface ContextScope {
  enterprise_id: string;
  company_id: string | null;
  company_key: string | null;
  work_order_id: string | null;
  execution_id: string;
}

export interface TaskProfile {
  task_type: string;
  risk_level: RiskLevel;
  complexity: TaskComplexity;
  role: string | null;
}

export interface LayerAllocation {
  allocated_tokens: number;
  used_tokens: number | null;
  measurement: TokenMeasurement;
  truncated: boolean;
}

export type BudgetLayers = Record<BudgetLayerName, LayerAllocation>;

export interface BudgetPlan {
  model_context_window: number;
  output_reserve_tokens: number;
  total_allocated_tokens: number;
  protected_layers: ProtectedLayer[];
  layers: BudgetLayers;
}

export interface ContextItem {
  id: string;
  layer: ContextItemLayer;
  authority: ContextAuthority;
  trust: ContextTrust;
  source_ref: string;
  version: string | null;
  digest: string;
  disclosure_level: DisclosureLevel;
  token_count: number | null;
  measurement: TokenMeasurement;
  selection_reason: string;
}

export interface ExperienceRef {
  kind: 'episode' | 'lesson';
  id: string;
  version: number;
  digest: string;
  disclosure_level: ExperienceDisclosureLevel;
}

export interface ExperienceDecision {
  outcome: 'retrieved' | 'skipped';
  memory_mode: MemoryMode;
  candidates_evaluated: number;
  skip_reason: string | null;
  selected_refs: ExperienceRef[];
}

export interface CacheHint {
  stable_prefix_digest: string | null;
  dynamic_boundary_item_id: string | null;
}

export interface CompactionRecord {
  checkpoint_id: string;
  compacted_at: string;
  preserved_evidence_refs: string[];
}

export interface ContextPacket {
  schema: 'aeos.context-packet/v1';
  id: string;
  assembled_at: string;
  data_origin: DataOrigin;
  scope: ContextScope;
  task_profile: TaskProfile;
  standards_lock_digest: string;
  budget_plan: BudgetPlan;
  items: ContextItem[];
  experience_decision: ExperienceDecision;
  cache_hint: CacheHint;
  compaction: CompactionRecord | null;
}
