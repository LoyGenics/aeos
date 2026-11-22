/**
 * Named aliases over the generated OpenAPI types (`schema.d.ts`).
 * These are references, not copies: every shape comes from the contract.
 */
import type { components, paths } from './schema';

export type { components, paths };

type Schemas = components['schemas'];

export type Problem = Schemas['Problem'];
export type SessionResponse = Schemas['SessionResponse'];
export type Grant = Schemas['Grant'];
export type BlueprintRef = Schemas['BlueprintRef'];
export type EnterpriseOverview = Schemas['EnterpriseOverview'];
export type LifecycleState = Schemas['LifecycleState'];
export type OrgUnitKind = Schemas['OrgUnitKind'];
export type PageMeta = Schemas['PageMeta'];
export type AgentRef = Schemas['AgentRef'];
export type RoleRef = Schemas['RoleRef'];
export type PositionSummary = Schemas['PositionSummary'];
export type CompanyRef = Schemas['CompanyRef'];
export type CompanySummary = Schemas['CompanySummary'];
export type CompanyDetail = Schemas['CompanyDetail'];
export type OrgUnitNode = Schemas['OrgUnitNode'];
export type OrgUnitRef = Schemas['OrgUnitRef'];
export type OrgUnitDetail = Schemas['OrgUnitDetail'];
export type ActivitySnapshot = Schemas['ActivitySnapshot'];
export type AgentPosition = Schemas['AgentPosition'];
export type AgentSummary = Schemas['AgentSummary'];
export type AgentDetail = Schemas['AgentDetail'];
export type Role = Schemas['Role'];
export type CapabilityRef = Schemas['CapabilityRef'];
export type Capability = Schemas['Capability'];
export type SearchResult = Schemas['SearchResult'];
export type BlueprintImport = Schemas['BlueprintImport'];
export type AuditEvent = Schemas['AuditEvent'];

export type ReportingChainEntry = AgentDetail['reporting_chain'][number];
export type CapabilityOwner = Capability['owners'][number];

export type RegistrySummary = Schemas['RegistrySummary'];
export type RegistryVersion = Schemas['RegistryVersion'];
export type RegistryStandard = Schemas['RegistryStandard'];
export type RegistrySkill = Schemas['RegistrySkill'];
export type RegistryGoldenPath = Schemas['RegistryGoldenPath'];

export type StandardStatus = RegistryStandard['status'];
export type StandardKind = RegistryStandard['kind'];
export type StandardSource = RegistryStandard['sources'][number];
export type QualityCheck = RegistryStandard['quality_checks'][number];
export type SkillStatus = RegistrySkill['status'];
export type SkillTrust = RegistrySkill['trust'];
