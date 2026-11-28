import { digestOf } from '@aeos/contracts';

// ---------------------------------------------------------------------------
// 10-Step Capability Gap Hierarchy (Constitution v3.0 §14.1)
// ---------------------------------------------------------------------------

export const CAPABILITY_INTERVENTION_HIERARCHY = [
  { step: 1, key: 'existing_agent_reuse', label: 'Reuse existing agent in department' },
  { step: 2, key: 'existing_skill', label: 'Attach existing verified skill to existing agent' },
  { step: 3, key: 'train_existing_agent', label: 'Train existing agent/employee' },
  { step: 4, key: 'cross_department_help', label: 'Borrow capability from another department' },
  { step: 5, key: 'cross_company_collaboration', label: 'Collaborate with another subsidiary' },
  { step: 6, key: 'temporary_specialist', label: 'Create temporary specialist' },
  { step: 7, key: 'temporary_project_team', label: 'Form temporary project team' },
  { step: 8, key: 'permanent_role', label: 'Create permanent role' },
  { step: 9, key: 'new_department', label: 'Create new department' },
  { step: 10, key: 'new_subsidiary', label: 'Create new subsidiary' },
] as const;

export type CapabilityInterventionKey = (typeof CAPABILITY_INTERVENTION_HIERARCHY)[number]['key'];

export interface OrgCompany {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly status: 'active' | 'retired';
}

export interface OrgDepartment {
  readonly id: string;
  readonly companyId: string;
  readonly name: string;
  readonly managementDepth: number;
  readonly parentDepartmentId?: string | null;
  readonly status: 'active' | 'merged' | 'retired';
}

export interface OrgAgent {
  readonly id: string;
  readonly handle: string;
  readonly enterpriseId: string;
  readonly companyId: string;
  readonly departmentId: string;
  readonly roleKey: string;
  readonly capabilities: readonly string[];
  readonly responsibilities: readonly string[];
  readonly trainableCapabilities?: readonly string[];
  readonly utilization: number;
  readonly maxUtilization?: number;
  readonly status: 'active' | 'idle' | 'retired';
  readonly isTemporary?: boolean;
  readonly managerId?: string | null;
}

export interface OrgSkill {
  readonly key: string;
  readonly capabilities: readonly string[];
  readonly status: 'candidate' | 'verified' | 'deprecated';
  readonly applicableRoles?: readonly string[];
}

export interface OrgTemporaryTeam {
  readonly id: string;
  readonly companyId: string;
  readonly name: string;
  readonly memberAgentIds: readonly string[];
  readonly expiresAt: string;
  readonly status: 'active' | 'expired' | 'retired';
}

export interface OrgSnapshot {
  readonly enterpriseId: string;
  readonly capturedAt: string;
  readonly companies: readonly OrgCompany[];
  readonly departments: readonly OrgDepartment[];
  readonly agents: readonly OrgAgent[];
  readonly skills: readonly OrgSkill[];
  readonly temporaryTeams: readonly OrgTemporaryTeam[];
}

export interface CapabilityGapRequest {
  readonly gapId: string;
  readonly requestingCompanyId: string;
  readonly requestingDepartmentId: string;
  readonly requiredCapabilities: readonly string[];
  readonly estimatedWorkloadUtilization: number;
  readonly duration: 'one_off' | 'temporary' | 'sustained_recurring';
  readonly crossDomainScope?: boolean;
  readonly requiresDedicatedDepartment?: boolean;
  readonly requiresDistinctSubsidiary?: boolean;
  readonly estimatedTrainingCostUsd?: number;
  readonly maxTrainingCostUsd?: number;
  readonly evidenceRefs: readonly string[];
}

export interface StepEvaluation {
  readonly step: number;
  readonly key: CapabilityInterventionKey;
  readonly viable: boolean;
  readonly reason: string;
  readonly candidateIds: readonly string[];
}

export interface CapabilityGapRecommendation {
  readonly gapId: string;
  readonly recommendedStep: number;
  readonly recommendedIntervention: CapabilityInterventionKey;
  readonly candidateIds: readonly string[];
  readonly requiresOcp: boolean;
  readonly requiresHumanAuthorization: boolean;
  readonly requiresHoldingApproval: boolean;
  readonly evaluations: readonly StepEvaluation[];
}

const DEFAULT_MAX_UTILIZATION = 0.85;

function normalizedSet(items: readonly string[]): Set<string> {
  return new Set(items.map((s) => s.trim().toLowerCase()).filter(Boolean));
}

function missingCapabilities(have: ReadonlySet<string>, required: readonly string[]): string[] {
  return required
    .map((c) => c.trim().toLowerCase())
    .filter((c) => c.length > 0 && !have.has(c));
}

function hasCapacity(agent: OrgAgent, additionalUtilization: number): boolean {
  if (agent.status === 'retired') return false;
  const maxUtil = agent.maxUtilization ?? DEFAULT_MAX_UTILIZATION;
  return agent.utilization + additionalUtilization <= maxUtil + 1e-9;
}

export function evaluateCapabilityGap(
  gap: CapabilityGapRequest,
  orgSnapshot: OrgSnapshot,
): CapabilityGapRecommendation {
  const required = [...new Set(gap.requiredCapabilities.map((c) => c.trim().toLowerCase()).filter(Boolean))];
  if (required.length === 0) {
    throw new RangeError(`CapabilityGapRequest ${gap.gapId} must specify at least one required capability`);
  }
  if (!Number.isFinite(gap.estimatedWorkloadUtilization) || gap.estimatedWorkloadUtilization <= 0) {
    throw new RangeError(`estimatedWorkloadUtilization must be > 0, got ${gap.estimatedWorkloadUtilization}`);
  }

  const activeCompanyIds = new Set(orgSnapshot.companies.filter((c) => c.status === 'active').map((c) => c.id));
  const activeAgents = orgSnapshot.agents.filter(
    (a) => a.enterpriseId === orgSnapshot.enterpriseId && a.status !== 'retired' && activeCompanyIds.has(a.companyId),
  );
  const verifiedSkills = orgSnapshot.skills.filter((s) => s.status === 'verified');

  const sameDeptWithCapacity = activeAgents.filter(
    (a) =>
      a.companyId === gap.requestingCompanyId &&
      a.departmentId === gap.requestingDepartmentId &&
      hasCapacity(a, gap.estimatedWorkloadUtilization),
  );

  const evaluations: StepEvaluation[] = [];

  // Step 1: existing_agent_reuse
  const step1Agents = sameDeptWithCapacity.filter((a) => missingCapabilities(normalizedSet(a.capabilities), required).length === 0);
  evaluations.push({
    step: 1,
    key: 'existing_agent_reuse',
    viable: step1Agents.length > 0,
    reason:
      step1Agents.length > 0
        ? `Existing agent(s) in requesting department already hold all required capabilities with spare capacity`
        : `No existing agent in department ${gap.requestingDepartmentId} has all required capabilities with spare capacity`,
    candidateIds: step1Agents.map((a) => a.id),
  });

  // Step 2: existing_skill (verified skills only)
  const step2Matches: string[] = [];
  for (const agent of sameDeptWithCapacity) {
    const missing = missingCapabilities(normalizedSet(agent.capabilities), required);
    if (missing.length === 0) continue;
    const eligibleSkills = verifiedSkills.filter(
      (s) => !s.applicableRoles || s.applicableRoles.length === 0 || s.applicableRoles.includes(agent.roleKey),
    );
    const coveredBySkills = new Set(eligibleSkills.flatMap((s) => [...normalizedSet(s.capabilities)]));
    if (missing.every((m) => coveredBySkills.has(m))) {
      const matchedSkills = eligibleSkills
        .filter((s) => {
          const caps = normalizedSet(s.capabilities);
          return missing.some((m) => caps.has(m));
        })
        .map((s) => s.key);
      step2Matches.push(`${agent.id}+${matchedSkills.join(',')}`);
    }
  }
  evaluations.push({
    step: 2,
    key: 'existing_skill',
    viable: step2Matches.length > 0,
    reason:
      step2Matches.length > 0
        ? `Verified skill(s) cover the missing capabilities for existing department agent(s) with capacity`
        : `No verified skill covers all missing capabilities for an eligible department agent with capacity`,
    candidateIds: step2Matches,
  });

  // Step 3: train_existing_agent
  const trainingBudgetOk =
    gap.maxTrainingCostUsd === undefined ||
    gap.estimatedTrainingCostUsd === undefined ||
    gap.estimatedTrainingCostUsd <= gap.maxTrainingCostUsd;
  const step3Agents = trainingBudgetOk
    ? sameDeptWithCapacity.filter((agent) => {
        const missing = missingCapabilities(normalizedSet(agent.capabilities), required);
        if (missing.length === 0) return false;
        const trainable = normalizedSet(agent.trainableCapabilities ?? []);
        return missing.every((m) => trainable.has(m));
      })
    : [];
  evaluations.push({
    step: 3,
    key: 'train_existing_agent',
    viable: step3Agents.length > 0,
    reason: !trainingBudgetOk
      ? `Estimated training cost exceeds maxTrainingCostUsd`
      : step3Agents.length > 0
        ? `Existing department agent(s) can be trained to acquire all missing capabilities within budget`
        : `No existing department agent with capacity has the missing capabilities within trainable scope`,
    candidateIds: step3Agents.map((a) => a.id),
  });

  // Step 4: cross_department_help
  const step4Agents = activeAgents.filter(
    (a) =>
      a.companyId === gap.requestingCompanyId &&
      a.departmentId !== gap.requestingDepartmentId &&
      hasCapacity(a, gap.estimatedWorkloadUtilization) &&
      missingCapabilities(normalizedSet(a.capabilities), required).length === 0,
  );
  evaluations.push({
    step: 4,
    key: 'cross_department_help',
    viable: step4Agents.length > 0,
    reason:
      step4Agents.length > 0
        ? `Another department in company ${gap.requestingCompanyId} has agent(s) with required capabilities and capacity`
        : `No other department in company ${gap.requestingCompanyId} has spare capacity for the required capabilities`,
    candidateIds: step4Agents.map((a) => a.id),
  });

  // Step 5: cross_company_collaboration
  const step5Agents = activeAgents.filter(
    (a) =>
      a.companyId !== gap.requestingCompanyId &&
      hasCapacity(a, gap.estimatedWorkloadUtilization) &&
      missingCapabilities(normalizedSet(a.capabilities), required).length === 0,
  );
  evaluations.push({
    step: 5,
    key: 'cross_company_collaboration',
    viable: step5Agents.length > 0,
    reason:
      step5Agents.length > 0
        ? `Another subsidiary in the enterprise can provide the capability via cross-company collaboration`
        : `No other active subsidiary has spare capacity for the required capabilities`,
    candidateIds: step5Agents.map((a) => a.id),
  });

  // Step 6: temporary_specialist
  const tempSpecialistViable =
    gap.duration !== 'sustained_recurring' && !gap.crossDomainScope && gap.estimatedWorkloadUtilization <= 1.0;
  evaluations.push({
    step: 6,
    key: 'temporary_specialist',
    viable: tempSpecialistViable,
    reason: tempSpecialistViable
      ? `Bounded non-recurring single-role workload fits a temporary specialist`
      : `Workload requires multi-role coordination, >1 FTE capacity, or sustained recurring operations`,
    candidateIds: [],
  });

  // Step 7: temporary_project_team
  const tempTeamViable = gap.duration !== 'sustained_recurring';
  evaluations.push({
    step: 7,
    key: 'temporary_project_team',
    viable: tempTeamViable,
    reason: tempTeamViable
      ? `Temporary multi-role or burst workload justifies a time-bounded temporary project team`
      : `Sustained recurring workload outlives a temporary project team`,
    candidateIds: [],
  });

  // Step 8: permanent_role
  const permanentRoleViable =
    gap.duration === 'sustained_recurring' && !gap.requiresDedicatedDepartment && !gap.requiresDistinctSubsidiary;
  evaluations.push({
    step: 8,
    key: 'permanent_role',
    viable: permanentRoleViable,
    reason: permanentRoleViable
      ? `Sustained recurring workload within existing department scope justifies a permanent role`
      : `Either workload is non-recurring or requires a dedicated department/subsidiary`,
    candidateIds: [],
  });

  // Step 9: new_department
  const newDepartmentViable =
    gap.duration === 'sustained_recurring' && Boolean(gap.requiresDedicatedDepartment) && !gap.requiresDistinctSubsidiary;
  evaluations.push({
    step: 9,
    key: 'new_department',
    viable: newDepartmentViable,
    reason: newDepartmentViable
      ? `Sustained dedicated operating function justifies a new department via OCP`
      : `Does not meet criteria for a new department (or requires a distinct subsidiary)`,
    candidateIds: [],
  });

  // Step 10: new_subsidiary
  const newSubsidiaryViable = gap.duration === 'sustained_recurring' && Boolean(gap.requiresDistinctSubsidiary);
  evaluations.push({
    step: 10,
    key: 'new_subsidiary',
    viable: newSubsidiaryViable,
    reason: newSubsidiaryViable
      ? `Sustained distinct business line requires a new subsidiary with Holding and explicit human authorization`
      : `Distinct subsidiary is not justified`,
    candidateIds: [],
  });

  // Always pick the LOWEST-overhead viable intervention!
  const chosen = evaluations.find((e) => e.viable) ?? evaluations[7];
  if (!chosen) {
    throw new Error('Capability gap hierarchy unexpectedly produced no evaluation');
  }

  return {
    gapId: gap.gapId,
    recommendedStep: chosen.step,
    recommendedIntervention: chosen.key,
    candidateIds: chosen.candidateIds,
    requiresOcp: chosen.step >= 6,
    requiresHumanAuthorization: chosen.step >= 8,
    requiresHoldingApproval: chosen.step === 10,
    evaluations,
  };
}

// ---------------------------------------------------------------------------
// Anti-Sprawl Detection Engine (Constitution v3.0 §14.5)
// ---------------------------------------------------------------------------

export type SprawlFindingType =
  | 'duplicate_capability'
  | 'overlapping_role'
  | 'underutilized_agent'
  | 'expired_temporary_team'
  | 'excessive_management_layers';

export type SprawlRecommendationAction =
  | 'merge'
  | 'reassign'
  | 'retire'
  | 'flatten_hierarchy'
  | 'dissolve_team';

export interface SprawlFinding {
  readonly type: SprawlFindingType;
  readonly severity: 'low' | 'medium' | 'high';
  readonly companyId: string;
  readonly affectedIds: readonly string[];
  readonly detail: string;
  readonly recommendedAction: SprawlRecommendationAction;
  readonly metrics: Readonly<Record<string, number | string>>;
}

export interface SprawlThresholds {
  readonly underutilizationThreshold?: number;
  readonly roleOverlapThreshold?: number;
  readonly maxManagementLayers?: number;
  readonly duplicateCapabilityUtilizationCap?: number;
}

export interface SprawlReport {
  readonly enterpriseId: string;
  readonly capturedAt: string;
  readonly findings: readonly SprawlFinding[];
  readonly summary: {
    readonly totalFindings: number;
    readonly countsByType: Readonly<Record<SprawlFindingType, number>>;
    readonly activeAgentCount: number;
    readonly averageUtilization: number | null;
  };
}

function jaccardSet(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function detectSprawl(orgSnapshot: OrgSnapshot, thresholds: SprawlThresholds = {}): SprawlReport {
  const underutilThreshold = thresholds.underutilizationThreshold ?? 0.25;
  const roleOverlapThreshold = thresholds.roleOverlapThreshold ?? 0.7;
  const maxMgmtLayers = thresholds.maxManagementLayers ?? 3;
  const duplicateCapUtil = thresholds.duplicateCapabilityUtilizationCap ?? 0.6;

  const findings: SprawlFinding[] = [];
  const activeAgents = orgSnapshot.agents.filter(
    (a) => a.enterpriseId === orgSnapshot.enterpriseId && a.status !== 'retired',
  );

  // 1. Underutilized / idle agents
  for (const agent of activeAgents) {
    if (agent.utilization < underutilThreshold) {
      findings.push({
        type: 'underutilized_agent',
        severity: agent.utilization === 0 || agent.status === 'idle' ? 'high' : 'medium',
        companyId: agent.companyId,
        affectedIds: [agent.id],
        detail: `Agent ${agent.handle} (${agent.roleKey}) has utilization ${agent.utilization}, below threshold ${underutilThreshold}`,
        recommendedAction: agent.utilization === 0 || agent.status === 'idle' ? 'retire' : 'reassign',
        metrics: { utilization: agent.utilization, threshold: underutilThreshold },
      });
    }
  }

  // 2. Duplicate capabilities across distinct roles or redundant low-utilization agents in the same company
  const byCompany = new Map<string, OrgAgent[]>();
  for (const agent of activeAgents) {
    const list = byCompany.get(agent.companyId) ?? [];
    list.push(agent);
    byCompany.set(agent.companyId, list);
  }

  for (const [companyId, companyAgents] of byCompany.entries()) {
    const capSignatureMap = new Map<string, OrgAgent[]>();
    for (const agent of companyAgents) {
      const sig = [...normalizedSet(agent.capabilities)].sort().join('|');
      if (!sig) continue;
      const group = capSignatureMap.get(sig) ?? [];
      group.push(agent);
      capSignatureMap.set(sig, group);
    }

    for (const [sig, group] of capSignatureMap.entries()) {
      if (group.length < 2) continue;
      const distinctRoles = new Set(group.map((a) => a.roleKey));
      const distinctDepts = new Set(group.map((a) => a.departmentId));
      const avgUtil = group.reduce((s, a) => s + a.utilization, 0) / group.length;
      if (distinctRoles.size > 1 || distinctDepts.size > 1 || avgUtil < duplicateCapUtil) {
        findings.push({
          type: 'duplicate_capability',
          severity: distinctRoles.size > 1 || avgUtil < underutilThreshold ? 'high' : 'medium',
          companyId,
          affectedIds: group.map((a) => a.id).sort(),
          detail: `${group.length} agents duplicate capability set [${sig}] across ${distinctRoles.size} role(s) and ${distinctDepts.size} department(s) with average utilization ${avgUtil.toFixed(2)}`,
          recommendedAction: avgUtil < 0.5 ? 'merge' : 'reassign',
          metrics: {
            agentCount: group.length,
            distinctRoles: distinctRoles.size,
            averageUtilization: Number(avgUtil.toFixed(4)),
          },
        });
      }
    }

    // 3. Overlapping roles (distinct roleKeys with high responsibility + capability overlap)
    for (let i = 0; i < companyAgents.length; i++) {
      for (let j = i + 1; j < companyAgents.length; j++) {
        const a = companyAgents[i];
        const b = companyAgents[j];
        if (!a || !b || a.roleKey === b.roleKey) continue;
        const setA = normalizedSet([...a.responsibilities, ...a.capabilities]);
        const setB = normalizedSet([...b.responsibilities, ...b.capabilities]);
        const overlap = jaccardSet(setA, setB);
        if (overlap >= roleOverlapThreshold) {
          findings.push({
            type: 'overlapping_role',
            severity: overlap >= 0.85 ? 'high' : 'medium',
            companyId,
            affectedIds: [a.id, b.id].sort(),
            detail: `Roles "${a.roleKey}" (${a.id}) and "${b.roleKey}" (${b.id}) overlap by ${(overlap * 100).toFixed(1)}%`,
            recommendedAction: 'merge',
            metrics: { overlapRatio: Number(overlap.toFixed(4)), threshold: roleOverlapThreshold },
          });
        }
      }
    }
  }

  // 4. Expired temporary teams
  const nowMs = Date.parse(orgSnapshot.capturedAt);
  for (const team of orgSnapshot.temporaryTeams) {
    if (team.status === 'retired') continue;
    const expiresMs = Date.parse(team.expiresAt);
    if (team.status === 'expired' || expiresMs <= nowMs) {
      findings.push({
        type: 'expired_temporary_team',
        severity: 'high',
        companyId: team.companyId,
        affectedIds: [team.id, ...team.memberAgentIds],
        detail: `Temporary team "${team.name}" (${team.id}) expired at ${team.expiresAt} and has not been retired`,
        recommendedAction: 'dissolve_team',
        metrics: { expiresAt: team.expiresAt, memberCount: team.memberAgentIds.length },
      });
    }
  }

  // 5. Excessive management layers (department depth or manager reporting chains)
  for (const dept of orgSnapshot.departments) {
    if (dept.status !== 'active') continue;
    if (dept.managementDepth > maxMgmtLayers) {
      findings.push({
        type: 'excessive_management_layers',
        severity: dept.managementDepth > maxMgmtLayers + 1 ? 'high' : 'medium',
        companyId: dept.companyId,
        affectedIds: [dept.id],
        detail: `Department "${dept.name}" (${dept.id}) has management depth ${dept.managementDepth}, exceeding limit ${maxMgmtLayers}`,
        recommendedAction: 'flatten_hierarchy',
        metrics: { managementDepth: dept.managementDepth, maxManagementLayers: maxMgmtLayers },
      });
    }
  }

  const agentById = new Map(activeAgents.map((a) => [a.id, a]));
  const flaggedChains = new Set<string>();
  for (const agent of activeAgents) {
    let depth = 0;
    let cursor: OrgAgent | undefined = agent;
    const seen = new Set<string>([agent.id]);
    while (cursor?.managerId) {
      if (seen.has(cursor.managerId)) break;
      seen.add(cursor.managerId);
      depth += 1;
      cursor = agentById.get(cursor.managerId);
    }
    if (depth > maxMgmtLayers && !flaggedChains.has(agent.id)) {
      flaggedChains.add(agent.id);
      findings.push({
        type: 'excessive_management_layers',
        severity: 'medium',
        companyId: agent.companyId,
        affectedIds: [agent.id],
        detail: `Agent ${agent.handle} has reporting chain depth ${depth}, exceeding max management layers ${maxMgmtLayers}`,
        recommendedAction: 'flatten_hierarchy',
        metrics: { reportingChainDepth: depth, maxManagementLayers: maxMgmtLayers },
      });
    }
  }

  const countsByType: Record<SprawlFindingType, number> = {
    duplicate_capability: 0,
    overlapping_role: 0,
    underutilized_agent: 0,
    expired_temporary_team: 0,
    excessive_management_layers: 0,
  };
  for (const f of findings) {
    countsByType[f.type] += 1;
  }

  const averageUtilization =
    activeAgents.length > 0
      ? Number((activeAgents.reduce((s, a) => s + a.utilization, 0) / activeAgents.length).toFixed(4))
      : null;

  return {
    enterpriseId: orgSnapshot.enterpriseId,
    capturedAt: orgSnapshot.capturedAt,
    findings,
    summary: {
      totalFindings: findings.length,
      countsByType,
      activeAgentCount: activeAgents.length,
      averageUtilization,
    },
  };
}

// ---------------------------------------------------------------------------
// Organization Change Proposal (OCP) Lifecycle Engine (Constitution §14.2-14.6)
// ---------------------------------------------------------------------------

export const OCP_STATUSES = [
  'proposed',
  'review',
  'pilot',
  'active',
  'reassessment',
  'merged',
  'retired',
] as const;

export type OcpStatus = (typeof OCP_STATUSES)[number];

export const ALLOWED_OCP_TRANSITIONS: Readonly<Record<OcpStatus, readonly OcpStatus[]>> = {
  proposed: ['review', 'retired'],
  review: ['pilot', 'retired'],
  pilot: ['active', 'retired'],
  active: ['reassessment', 'merged', 'retired'],
  reassessment: ['active', 'merged', 'retired'],
  merged: [],
  retired: [],
};

export type OcpChangeType =
  | 'temporary_specialist'
  | 'temporary_project_team'
  | 'permanent_role'
  | 'department_create'
  | 'department_merge'
  | 'subsidiary_create'
  | 'role_retire';

export const PERMANENT_STRUCTURAL_CHANGE_TYPES: ReadonlySet<OcpChangeType> = new Set([
  'permanent_role',
  'department_create',
  'department_merge',
  'subsidiary_create',
]);

export const REVIEW_FUNCTIONS = [
  'company_leadership',
  'enterprise_architecture',
  'workforce_governance',
  'finance',
  'risk_security',
  'independent_evaluation',
] as const;

export type ReviewFunction = (typeof REVIEW_FUNCTIONS)[number];

export type OcpLifecycleErrorCode =
  | 'not_found'
  | 'duplicate_id'
  | 'invalid_transition'
  | 'incomplete_proposal'
  | 'self_review_forbidden'
  | 'duplicate_review'
  | 'review_not_independent'
  | 'review_after_synthesis_forbidden'
  | 'missing_independent_reviews'
  | 'synthesis_required'
  | 'review_rejected'
  | 'human_authorization_required'
  | 'holding_approval_required'
  | 'pilot_evidence_required'
  | 'responsibility_transfer_required';

export class OcpLifecycleError extends Error {
  readonly code: OcpLifecycleErrorCode;

  constructor(code: OcpLifecycleErrorCode, message: string) {
    super(message);
    this.name = 'OcpLifecycleError';
    this.code = code;
  }
}

export interface IndependentReviewInput {
  readonly reviewerId: string;
  readonly reviewFunction: ReviewFunction;
  readonly verdict: 'approve' | 'approve_with_conditions' | 'reject';
  readonly evidenceRefs: readonly string[];
  readonly uncertainties: readonly string[];
  readonly assessment: string;
  readonly recordedIndependently: boolean;
  readonly sawOtherReviews: boolean;
  readonly recordedAt: string;
}

export interface IndependentReviewRecord extends IndependentReviewInput {
  readonly digest: string;
}

export interface ReviewSynthesisInput {
  readonly synthesizerId: string;
  readonly decision: 'approve' | 'reject';
  readonly summary: string;
  readonly conditions?: readonly string[];
  readonly synthesizedAt: string;
}

export interface ReviewSynthesisRecord extends ReviewSynthesisInput {
  readonly includedReviewFunctions: readonly ReviewFunction[];
  readonly digest: string;
}

export interface HumanAuthorizationInput {
  readonly authorizerId: string;
  readonly authorizerRole: string;
  readonly isHuman: boolean;
  readonly holdingLevelApproved?: boolean;
  readonly decision: 'approved' | 'rejected';
  readonly rationale: string;
  readonly authorizedAt: string;
}

export interface HumanAuthorizationRecord extends HumanAuthorizationInput {
  readonly digest: string;
}

export interface PilotEvaluationEvidence {
  readonly evaluatorId: string;
  readonly criteriaPassed: boolean;
  readonly evidenceRefs: readonly string[];
  readonly summary: string;
  readonly evaluatedAt: string;
}

export interface ResponsibilityTransfer {
  readonly responsibility: string;
  readonly fromEntityId: string;
  readonly toEntityId: string;
}

export interface OcpHistoryEntry {
  readonly fromStatus: OcpStatus | null;
  readonly toStatus: OcpStatus;
  readonly actorId: string;
  readonly at: string;
  readonly reason: string;
}

export interface CreateOcpInput {
  readonly id: string;
  readonly enterpriseId: string;
  readonly companyId: string | null;
  readonly changeType: OcpChangeType;
  readonly proposerId: string;
  readonly problem: string;
  readonly evidenceRefs: readonly string[];
  readonly capabilityGap: string;
  readonly existingAlternativesConsidered: readonly string[];
  readonly duplicationAnalysis: string;
  readonly expectedBenefits: string;
  readonly setupCostUsd: number;
  readonly operatingCostUsd: number;
  readonly coordinationOverhead: string;
  readonly risks: readonly string[];
  readonly pilotPlan: string;
  readonly evaluationCriteria: readonly string[];
  readonly requiredReviewFunctions?: readonly ReviewFunction[];
  readonly rollbackPlan: string;
  readonly retirementPlan: string;
  readonly proposedAt: string;
}

export interface OrganizationChangeProposal {
  readonly id: string;
  readonly enterpriseId: string;
  readonly companyId: string | null;
  readonly changeType: OcpChangeType;
  readonly proposerId: string;
  readonly status: OcpStatus;
  readonly problem: string;
  readonly evidenceRefs: readonly string[];
  readonly capabilityGap: string;
  readonly existingAlternativesConsidered: readonly string[];
  readonly duplicationAnalysis: string;
  readonly expectedBenefits: string;
  readonly setupCostUsd: number;
  readonly operatingCostUsd: number;
  readonly coordinationOverhead: string;
  readonly risks: readonly string[];
  readonly pilotPlan: string;
  readonly evaluationCriteria: readonly string[];
  readonly requiredReviewFunctions: readonly ReviewFunction[];
  readonly rollbackPlan: string;
  readonly retirementPlan: string;
  readonly independentReviews: readonly IndependentReviewRecord[];
  readonly synthesis: ReviewSynthesisRecord | null;
  readonly humanAuthorization: HumanAuthorizationRecord | null;
  readonly pilotEvidence: PilotEvaluationEvidence | null;
  readonly mergedIntoEntityId: string | null;
  readonly responsibilityTransfers: readonly ResponsibilityTransfer[];
  readonly history: readonly OcpHistoryEntry[];
  readonly digest: string;
}

function ocpCanonicalSeal(value: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
    if (typeof v === 'number') return Number.isSafeInteger(v) ? v : Number(v.toFixed(6)).toString();
    if (Array.isArray(v)) return v.map(normalize);
    if (typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (val !== undefined) out[k] = normalize(val);
      }
      return out;
    }
    throw new TypeError(`Cannot seal ${typeof v}`);
  };
  return digestOf(normalize(value));
}

function defaultRequiredReviews(changeType: OcpChangeType): readonly ReviewFunction[] {
  if (PERMANENT_STRUCTURAL_CHANGE_TYPES.has(changeType)) {
    return [...REVIEW_FUNCTIONS];
  }
  return ['company_leadership', 'workforce_governance', 'finance', 'risk_security'];
}

interface MutableOcp {
  id: string;
  enterpriseId: string;
  companyId: string | null;
  changeType: OcpChangeType;
  proposerId: string;
  status: OcpStatus;
  problem: string;
  evidenceRefs: string[];
  capabilityGap: string;
  existingAlternativesConsidered: string[];
  duplicationAnalysis: string;
  expectedBenefits: string;
  setupCostUsd: number;
  operatingCostUsd: number;
  coordinationOverhead: string;
  risks: string[];
  pilotPlan: string;
  evaluationCriteria: string[];
  requiredReviewFunctions: ReviewFunction[];
  rollbackPlan: string;
  retirementPlan: string;
  independentReviews: IndependentReviewRecord[];
  synthesis: ReviewSynthesisRecord | null;
  humanAuthorization: HumanAuthorizationRecord | null;
  pilotEvidence: PilotEvaluationEvidence | null;
  mergedIntoEntityId: string | null;
  responsibilityTransfers: ResponsibilityTransfer[];
  history: OcpHistoryEntry[];
  digest: string;
}

export class OcpLifecycleEngine {
  private readonly proposals = new Map<string, MutableOcp>();

  propose(input: CreateOcpInput): OrganizationChangeProposal {
    if (this.proposals.has(input.id)) {
      throw new OcpLifecycleError('duplicate_id', `OCP ${input.id} already exists`);
    }
    if (
      !input.problem.trim() ||
      input.evidenceRefs.length === 0 ||
      input.existingAlternativesConsidered.length === 0 ||
      input.evaluationCriteria.length === 0 ||
      !input.rollbackPlan.trim() ||
      !input.retirementPlan.trim()
    ) {
      throw new OcpLifecycleError(
        'incomplete_proposal',
        `OCP ${input.id} must specify problem, evidenceRefs, existingAlternativesConsidered, evaluationCriteria, rollbackPlan, and retirementPlan`,
      );
    }

    const requiredFunctions = input.requiredReviewFunctions
      ? [...new Set(input.requiredReviewFunctions)]
      : [...defaultRequiredReviews(input.changeType)];

    const record: MutableOcp = {
      id: input.id,
      enterpriseId: input.enterpriseId,
      companyId: input.companyId,
      changeType: input.changeType,
      proposerId: input.proposerId,
      status: 'proposed',
      problem: input.problem,
      evidenceRefs: [...input.evidenceRefs],
      capabilityGap: input.capabilityGap,
      existingAlternativesConsidered: [...input.existingAlternativesConsidered],
      duplicationAnalysis: input.duplicationAnalysis,
      expectedBenefits: input.expectedBenefits,
      setupCostUsd: input.setupCostUsd,
      operatingCostUsd: input.operatingCostUsd,
      coordinationOverhead: input.coordinationOverhead,
      risks: [...input.risks],
      pilotPlan: input.pilotPlan,
      evaluationCriteria: [...input.evaluationCriteria],
      requiredReviewFunctions: requiredFunctions,
      rollbackPlan: input.rollbackPlan,
      retirementPlan: input.retirementPlan,
      independentReviews: [],
      synthesis: null,
      humanAuthorization: null,
      pilotEvidence: null,
      mergedIntoEntityId: null,
      responsibilityTransfers: [],
      history: [
        {
          fromStatus: null,
          toStatus: 'proposed',
          actorId: input.proposerId,
          at: input.proposedAt,
          reason: 'ocp_created',
        },
      ],
      digest: '',
    };
    record.digest = this.computeDigest(record);
    this.proposals.set(input.id, record);
    return this.freeze(record);
  }

  submitForReview(ocpId: string, actorId: string, at: string): OrganizationChangeProposal {
    const ocp = this.mustGet(ocpId);
    this.assertTransition(ocp, 'review');
    this.transition(ocp, 'review', actorId, at, 'submitted_for_cross_functional_review');
    return this.freeze(ocp);
  }

  /**
   * Records an independent cross-functional assessment strictly BEFORE synthesis.
   */
  recordIndependentReview(ocpId: string, review: IndependentReviewInput): OrganizationChangeProposal {
    const ocp = this.mustGet(ocpId);
    if (ocp.status !== 'review') {
      throw new OcpLifecycleError(
        'invalid_transition',
        `Independent reviews can only be recorded while OCP ${ocpId} is in "review" status (current: "${ocp.status}")`,
      );
    }
    if (ocp.synthesis !== null) {
      throw new OcpLifecycleError(
        'review_after_synthesis_forbidden',
        `Cannot record independent review for OCP ${ocpId} after synthesis has already been recorded`,
      );
    }
    if (review.reviewerId === ocp.proposerId) {
      throw new OcpLifecycleError(
        'self_review_forbidden',
        `Proposer "${ocp.proposerId}" cannot submit an independent review for OCP ${ocpId}`,
      );
    }
    if (!review.recordedIndependently || review.sawOtherReviews) {
      throw new OcpLifecycleError(
        'review_not_independent',
        `Review from "${review.reviewerId}" (${review.reviewFunction}) must be recorded independently before seeing other reviews`,
      );
    }
    if (review.evidenceRefs.length === 0 || review.uncertainties.length === 0) {
      throw new OcpLifecycleError(
        'incomplete_proposal',
        `Review from "${review.reviewerId}" must cite evidenceRefs and explicitly identify uncertainties`,
      );
    }
    if (ocp.independentReviews.some((r) => r.reviewFunction === review.reviewFunction)) {
      throw new OcpLifecycleError(
        'duplicate_review',
        `Review function "${review.reviewFunction}" has already submitted an independent review for OCP ${ocpId}`,
      );
    }
    if (ocp.independentReviews.some((r) => r.reviewerId === review.reviewerId)) {
      throw new OcpLifecycleError(
        'duplicate_review',
        `Reviewer "${review.reviewerId}" has already submitted an independent review for OCP ${ocpId}`,
      );
    }

    const record: IndependentReviewRecord = {
      ...review,
      evidenceRefs: [...review.evidenceRefs],
      uncertainties: [...review.uncertainties],
      digest: ocpCanonicalSeal({ ocpId, ...review }),
    };
    ocp.independentReviews.push(record);
    ocp.digest = this.computeDigest(ocp);
    return this.freeze(ocp);
  }

  /**
   * Synthesizes independent reviews strictly AFTER all required cross-functional reviews are recorded.
   */
  synthesizeReviews(ocpId: string, synthesis: ReviewSynthesisInput): OrganizationChangeProposal {
    const ocp = this.mustGet(ocpId);
    if (ocp.status !== 'review') {
      throw new OcpLifecycleError(
        'invalid_transition',
        `Cannot synthesize reviews for OCP ${ocpId} in status "${ocp.status}"`,
      );
    }

    const recordedFunctions = new Set(ocp.independentReviews.map((r) => r.reviewFunction));
    const missing = ocp.requiredReviewFunctions.filter((fn) => !recordedFunctions.has(fn));
    if (missing.length > 0) {
      throw new OcpLifecycleError(
        'missing_independent_reviews',
        `Cannot synthesize OCP ${ocpId} before required independent reviews are recorded: [${missing.join(', ')}]`,
      );
    }

    // Ensure every independent review was recorded at or before synthesis time
    const synthMs = Date.parse(synthesis.synthesizedAt);
    for (const rev of ocp.independentReviews) {
      if (Date.parse(rev.recordedAt) > synthMs) {
        throw new OcpLifecycleError(
          'review_after_synthesis_forbidden',
          `Review from ${rev.reviewFunction} timestamp (${rev.recordedAt}) is after synthesis (${synthesis.synthesizedAt})`,
        );
      }
    }

    const rejectingReviews = ocp.independentReviews.filter((r) => r.verdict === 'reject');
    if (synthesis.decision === 'approve' && rejectingReviews.length > 0) {
      throw new OcpLifecycleError(
        'review_rejected',
        `Cannot approve OCP ${ocpId} while independent review(s) rejected it: [${rejectingReviews.map((r) => r.reviewFunction).join(', ')}]`,
      );
    }

    const includedReviewFunctions = ocp.independentReviews.map((r) => r.reviewFunction);
    ocp.synthesis = {
      ...synthesis,
      conditions: synthesis.conditions ? [...synthesis.conditions] : [],
      includedReviewFunctions,
      digest: ocpCanonicalSeal({ ocpId, includedReviewFunctions, ...synthesis }),
    };
    ocp.digest = this.computeDigest(ocp);
    return this.freeze(ocp);
  }

  /**
   * Records explicit human authorization (required for subsidiary_create and all permanent structural changes).
   */
  recordHumanAuthorization(ocpId: string, auth: HumanAuthorizationInput): OrganizationChangeProposal {
    const ocp = this.mustGet(ocpId);
    if (!auth.isHuman) {
      throw new OcpLifecycleError(
        'human_authorization_required',
        `Authorization for OCP ${ocpId} must come from a human authorizer (isHuman: true)`,
      );
    }
    if (ocp.changeType === 'subsidiary_create' && auth.decision === 'approved' && !auth.holdingLevelApproved) {
      throw new OcpLifecycleError(
        'holding_approval_required',
        `Creating a subsidiary (OCP ${ocpId}) requires both Holding-level approval and explicit human authorization`,
      );
    }
    ocp.humanAuthorization = {
      ...auth,
      digest: ocpCanonicalSeal({ ocpId, ...auth }),
    };
    ocp.digest = this.computeDigest(ocp);
    return this.freeze(ocp);
  }

  /**
   * Transitions `review -> pilot` after independent cross-functional synthesis (and human authorization for permanent/subsidiary changes).
   */
  approveForPilot(ocpId: string, actorId: string, at: string): OrganizationChangeProposal {
    const ocp = this.mustGet(ocpId);
    this.assertTransition(ocp, 'pilot');
    this.assertGovernanceGates(ocp);
    this.transition(ocp, 'pilot', actorId, at, 'approved_for_pilot');
    return this.freeze(ocp);
  }

  /**
   * Transitions `pilot -> active` (or `reassessment -> active`) after verifying independent pilot evaluation evidence
   * and governance/human authorization gates.
   */
  activate(
    ocpId: string,
    input: { readonly actorId: string; readonly at: string; readonly pilotEvidence?: PilotEvaluationEvidence },
  ): OrganizationChangeProposal {
    const ocp = this.mustGet(ocpId);
    this.assertTransition(ocp, 'active');
    this.assertGovernanceGates(ocp);

    if (ocp.status === 'pilot') {
      const evidence = input.pilotEvidence;
      if (!evidence || !evidence.criteriaPassed || evidence.evidenceRefs.length === 0) {
        throw new OcpLifecycleError(
          'pilot_evidence_required',
          `OCP ${ocpId} requires passing pilot evaluation evidence before activation`,
        );
      }
      if (evidence.evaluatorId === ocp.proposerId) {
        throw new OcpLifecycleError(
          'self_review_forbidden',
          `Proposer "${ocp.proposerId}" cannot independently evaluate the pilot for OCP ${ocpId}`,
        );
      }
      ocp.pilotEvidence = {
        ...evidence,
        evidenceRefs: [...evidence.evidenceRefs],
      };
    }

    this.transition(ocp, 'active', input.actorId, input.at, 'activated');
    return this.freeze(ocp);
  }

  beginReassessment(ocpId: string, actorId: string, at: string, reason: string): OrganizationChangeProposal {
    const ocp = this.mustGet(ocpId);
    this.assertTransition(ocp, 'reassessment');
    this.transition(ocp, 'reassessment', actorId, at, reason);
    return this.freeze(ocp);
  }

  /**
   * Transitions `active | reassessment -> merged`, preserving complete historical identity and requiring explicit responsibility transfers.
   */
  mergeProposal(
    ocpId: string,
    input: {
      readonly actorId: string;
      readonly at: string;
      readonly targetEntityId: string;
      readonly responsibilityTransfers: readonly ResponsibilityTransfer[];
      readonly reason: string;
    },
  ): OrganizationChangeProposal {
    const ocp = this.mustGet(ocpId);
    this.assertTransition(ocp, 'merged');
    if (input.responsibilityTransfers.length === 0) {
      throw new OcpLifecycleError(
        'responsibility_transfer_required',
        `Merging OCP ${ocpId} requires explicit responsibilityTransfers so no responsibilities are lost`,
      );
    }
    ocp.mergedIntoEntityId = input.targetEntityId;
    ocp.responsibilityTransfers.push(...input.responsibilityTransfers);
    this.transition(ocp, 'merged', input.actorId, input.at, input.reason);
    return this.freeze(ocp);
  }

  /**
   * Transitions to `retired` (never deleting history). Active/reassessment structures require explicit responsibility transfers.
   */
  retireProposal(
    ocpId: string,
    input: {
      readonly actorId: string;
      readonly at: string;
      readonly responsibilityTransfers?: readonly ResponsibilityTransfer[];
      readonly reason: string;
    },
  ): OrganizationChangeProposal {
    const ocp = this.mustGet(ocpId);
    this.assertTransition(ocp, 'retired');
    if ((ocp.status === 'active' || ocp.status === 'reassessment') && (!input.responsibilityTransfers || input.responsibilityTransfers.length === 0)) {
      throw new OcpLifecycleError(
        'responsibility_transfer_required',
        `Retiring active/reassessment OCP ${ocpId} requires explicit responsibilityTransfers`,
      );
    }
    if (input.responsibilityTransfers) {
      ocp.responsibilityTransfers.push(...input.responsibilityTransfers);
    }
    this.transition(ocp, 'retired', input.actorId, input.at, input.reason);
    return this.freeze(ocp);
  }

  canTransition(from: OcpStatus, to: OcpStatus): boolean {
    return ALLOWED_OCP_TRANSITIONS[from].includes(to);
  }

  getProposal(ocpId: string): OrganizationChangeProposal | undefined {
    const ocp = this.proposals.get(ocpId);
    return ocp ? this.freeze(ocp) : undefined;
  }

  listProposals(filter?: { readonly status?: OcpStatus; readonly enterpriseId?: string }): readonly OrganizationChangeProposal[] {
    return [...this.proposals.values()]
      .filter((o) => {
        if (filter?.status && o.status !== filter.status) return false;
        if (filter?.enterpriseId && o.enterpriseId !== filter.enterpriseId) return false;
        return true;
      })
      .map((o) => this.freeze(o));
  }

  private assertGovernanceGates(ocp: MutableOcp): void {
    if (!ocp.synthesis) {
      throw new OcpLifecycleError(
        'synthesis_required',
        `OCP ${ocp.id} requires completed independent reviews and synthesis before advancing`,
      );
    }
    if (ocp.synthesis.decision !== 'approve') {
      throw new OcpLifecycleError(
        'review_rejected',
        `OCP ${ocp.id} synthesis decision is "${ocp.synthesis.decision}" and cannot proceed`,
      );
    }
    if (PERMANENT_STRUCTURAL_CHANGE_TYPES.has(ocp.changeType)) {
      if (!ocp.humanAuthorization || !ocp.humanAuthorization.isHuman || ocp.humanAuthorization.decision !== 'approved') {
        throw new OcpLifecycleError(
          'human_authorization_required',
          `Permanent structural change "${ocp.changeType}" (OCP ${ocp.id}) requires explicit humanAuthorization`,
        );
      }
      if (ocp.changeType === 'subsidiary_create' && !ocp.humanAuthorization.holdingLevelApproved) {
        throw new OcpLifecycleError(
          'holding_approval_required',
          `Subsidiary creation (OCP ${ocp.id}) requires Holding-level approval in addition to explicit humanAuthorization`,
        );
      }
    }
  }

  private mustGet(ocpId: string): MutableOcp {
    const ocp = this.proposals.get(ocpId);
    if (!ocp) {
      throw new OcpLifecycleError('not_found', `OCP ${ocpId} does not exist`);
    }
    return ocp;
  }

  private assertTransition(ocp: MutableOcp, next: OcpStatus): void {
    if (!this.canTransition(ocp.status, next)) {
      throw new OcpLifecycleError(
        'invalid_transition',
        `Invalid OCP transition for ${ocp.id}: "${ocp.status}" -> "${next}"`,
      );
    }
  }

  private transition(ocp: MutableOcp, nextStatus: OcpStatus, actorId: string, at: string, reason: string): void {
    const prev = ocp.status;
    ocp.status = nextStatus;
    ocp.history.push({ fromStatus: prev, toStatus: nextStatus, actorId, at, reason });
    ocp.digest = this.computeDigest(ocp);
  }

  private computeDigest(ocp: MutableOcp): string {
    return ocpCanonicalSeal({
      id: ocp.id,
      enterpriseId: ocp.enterpriseId,
      changeType: ocp.changeType,
      status: ocp.status,
      independentReviewDigests: ocp.independentReviews.map((r) => r.digest),
      synthesisDigest: ocp.synthesis?.digest ?? null,
      humanAuthorizationDigest: ocp.humanAuthorization?.digest ?? null,
      mergedIntoEntityId: ocp.mergedIntoEntityId,
      historyLength: ocp.history.length,
    });
  }

  private freeze(ocp: MutableOcp): OrganizationChangeProposal {
    return {
      id: ocp.id,
      enterpriseId: ocp.enterpriseId,
      companyId: ocp.companyId,
      changeType: ocp.changeType,
      proposerId: ocp.proposerId,
      status: ocp.status,
      problem: ocp.problem,
      evidenceRefs: [...ocp.evidenceRefs],
      capabilityGap: ocp.capabilityGap,
      existingAlternativesConsidered: [...ocp.existingAlternativesConsidered],
      duplicationAnalysis: ocp.duplicationAnalysis,
      expectedBenefits: ocp.expectedBenefits,
      setupCostUsd: ocp.setupCostUsd,
      operatingCostUsd: ocp.operatingCostUsd,
      coordinationOverhead: ocp.coordinationOverhead,
      risks: [...ocp.risks],
      pilotPlan: ocp.pilotPlan,
      evaluationCriteria: [...ocp.evaluationCriteria],
      requiredReviewFunctions: [...ocp.requiredReviewFunctions],
      rollbackPlan: ocp.rollbackPlan,
      retirementPlan: ocp.retirementPlan,
      independentReviews: [...ocp.independentReviews],
      synthesis: ocp.synthesis,
      humanAuthorization: ocp.humanAuthorization,
      pilotEvidence: ocp.pilotEvidence,
      mergedIntoEntityId: ocp.mergedIntoEntityId,
      responsibilityTransfers: [...ocp.responsibilityTransfers],
      history: [...ocp.history],
      digest: ocp.digest,
    };
  }
}
