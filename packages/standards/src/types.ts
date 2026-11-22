// Shapes mirror the JSON Schemas in packages/contracts/schemas/governance.
// The schemas are authoritative; these types describe validated documents.

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export const RISK_LEVELS: readonly RiskLevel[] = ['low', 'medium', 'high', 'critical'];

export interface TechnologyCondition {
  name: string;
  range?: string;
}

export interface AppliesWhen {
  technologies?: TechnologyCondition[];
  project_types?: string[];
  task_types?: string[];
  roles?: string[];
  risk_levels?: RiskLevel[];
}

export interface QualityCheck {
  command: string;
  tool?: string;
  runs_in_ci: boolean;
}

export interface Standard {
  id: string;
  kind: 'policy' | 'rule';
  name: string;
  description: string;
  domain: string;
  applies_when: AppliesWhen;
  guidance: string[];
  sources: { title: string; location: string; version?: string; reviewed: boolean; reviewed_at?: string }[];
  owner: string;
  verification_status: 'enforced' | 'documented' | 'proposed';
  dependencies?: string[];
  quality_checks: QualityCheck[];
  version: string;
  deprecated: boolean;
  superseded_by?: string;
  rollback?: string;
}

export interface StandardsRegistry {
  schema: 'aeos.standards-registry/v1';
  version: string;
  standards: Standard[];
}

export interface SkillManifest {
  schema: 'aeos.skill/v1';
  key: string;
  version: string;
  title: string;
  description: string;
  status: 'candidate' | 'verified' | 'deprecated';
  trust: 'internal' | 'external_untrusted' | 'external_reviewed';
  owner_role: string;
  applies_when: { roles?: string[]; task_types?: string[]; risk_levels?: RiskLevel[] };
  entrypoint: 'SKILL.md';
  resources?: string[];
  evaluation: {
    method: 'deterministic' | 'rubric' | 'human';
    evaluator: string;
    cases: { id: string; input: string; expected: 'pass' | 'fail' }[];
    evidence: { run_id: string; outcome: 'pass' | 'fail'; recorded_at: string; evaluator: string; model?: string }[];
  };
  provenance: { authored_by: string; sources: string[] };
}

export interface Skill {
  manifest: SkillManifest;
  dir: string;
  skillMd: string;
  files: FileDigest[]; // SKILL.md + resources + eval inputs, relative to dir
}

export type GoldenPathStep =
  | { kind: 'command'; description?: string; run: string[]; cwd: 'parent' | 'target'; timeout_seconds?: number; env?: Record<string, string> }
  | { kind: 'template'; description?: string; from: string }
  | { kind: 'compile_standards'; description?: string; task_types: string[]; risk_level?: RiskLevel };

export interface GoldenPathManifest {
  schema: 'aeos.golden-path/v1';
  key: string;
  version: string;
  title: string;
  description: string;
  status: 'candidate' | 'verified' | 'deprecated';
  project_type: string;
  technologies: { name: string; version: string }[];
  variables: { name: string; pattern: string; description: string }[];
  requirements: { description: string; command: string[]; expect: string }[];
  steps: GoldenPathStep[];
  verification: { description: string; command: string[]; timeout_seconds?: number; env?: Record<string, string> }[];
  standards: string[];
}

export interface GoldenPath {
  manifest: GoldenPathManifest;
  dir: string;
  files: FileDigest[]; // template files, relative to dir
}

export interface FileDigest {
  path: string;
  sha256: string;
}

export interface SnapshotItem {
  type: 'standard' | 'skill' | 'golden_path';
  key: string;
  version: string;
  status: string;
  digest: string;
  content: Record<string, unknown>;
}

export interface RegistrySnapshot {
  schema: 'aeos.registry-snapshot/v1';
  registry_version: string;
  digest: string;
  items: SnapshotItem[];
}

export interface Registry {
  root: string;
  version: string;
  digest: string;
  standards: Standard[];
  skills: Skill[];
  goldenPaths: GoldenPath[];
  snapshot: RegistrySnapshot;
}

export interface Technology {
  name: string;
  version: string | null;
  source: string;
}

export interface RepositoryFacts {
  dir: string;
  technologies: Technology[];
  projectTypes: string[];
}

export interface ResolveContext {
  technologies: Technology[];
  projectTypes: string[];
  taskTypes: string[];
  role: string | null;
  riskLevel: RiskLevel;
  include?: string[];
  exclude?: string[];
}

export interface Resolution {
  context: ResolveContext;
  standards: { standard: Standard; reasons: string[] }[];
  excluded: { id: string; reason: string }[];
  skills: { skill: Skill; reasons: string[] }[];
  skippedSkills: { key: string; reason: string }[];
  errors: string[];
}
