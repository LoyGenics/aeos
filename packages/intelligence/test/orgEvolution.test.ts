import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_INTERVENTION_HIERARCHY,
  detectSprawl,
  evaluateCapabilityGap,
  OcpLifecycleEngine,
  OcpLifecycleError,
  REVIEW_FUNCTIONS,
  type OrgSnapshot,
  type ReviewFunction,
} from '../src/orgEvolution.ts';

const ENT = '0193f3a0-0000-7000-8000-0000000000aa';
const COMP_SW = 'company-software';
const COMP_SEC = 'company-security';
const DEPT_BACKEND = 'dept-backend';
const DEPT_DATA = 'dept-data';
const DEPT_SECOPS = 'dept-secops';

function baseOrgSnapshot(): OrgSnapshot {
  return {
    enterpriseId: ENT,
    capturedAt: '2026-11-26T10:00:00Z',
    companies: [
      { id: COMP_SW, key: 'software', name: 'Software Co', status: 'active' },
      { id: COMP_SEC, key: 'security', name: 'Security Co', status: 'active' },
    ],
    departments: [
      { id: DEPT_BACKEND, companyId: COMP_SW, name: 'Backend Engineering', managementDepth: 2, status: 'active' },
      { id: DEPT_DATA, companyId: COMP_SW, name: 'Data Engineering', managementDepth: 2, status: 'active' },
      { id: DEPT_SECOPS, companyId: COMP_SEC, name: 'Security Operations', managementDepth: 2, status: 'active' },
    ],
    agents: [
      {
        id: 'agent-be-1',
        handle: 'software.backend.engineer-1',
        enterpriseId: ENT,
        companyId: COMP_SW,
        departmentId: DEPT_BACKEND,
        roleKey: 'backend-engineer',
        capabilities: ['rails', 'postgresql'],
        responsibilities: ['api-endpoints', 'database-queries'],
        trainableCapabilities: ['graphql', 'redis-caching'],
        utilization: 0.5,
        status: 'active',
      },
      {
        id: 'agent-data-1',
        handle: 'software.data.engineer-1',
        enterpriseId: ENT,
        companyId: COMP_SW,
        departmentId: DEPT_DATA,
        roleKey: 'data-engineer',
        capabilities: ['dbt', 'sql-analytics'],
        responsibilities: ['warehouse-pipelines'],
        utilization: 0.4,
        status: 'active',
      },
      {
        id: 'agent-sec-1',
        handle: 'security.secops.pentester-1',
        enterpriseId: ENT,
        companyId: COMP_SEC,
        departmentId: DEPT_SECOPS,
        roleKey: 'security-pentester',
        capabilities: ['penetration-testing', 'threat-modeling'],
        responsibilities: ['security-audits'],
        utilization: 0.45,
        status: 'active',
      },
    ],
    skills: [
      {
        key: 'openapi-codegen',
        capabilities: ['openapi-design'],
        status: 'verified',
        applicableRoles: ['backend-engineer'],
      },
      {
        key: 'unverified-ml-skill',
        capabilities: ['custom-cuda-kernels'],
        status: 'candidate', // MUST NOT be recommended at step 2!
      },
    ],
    temporaryTeams: [],
  };
}

describe('evaluateCapabilityGap — exact 10-step hierarchy (v3.0 §14.1)', () => {
  it('maintains the exact 10 ordered intervention steps', () => {
    expect(CAPABILITY_INTERVENTION_HIERARCHY.map((h) => [h.step, h.key])).toEqual([
      [1, 'existing_agent_reuse'],
      [2, 'existing_skill'],
      [3, 'train_existing_agent'],
      [4, 'cross_department_help'],
      [5, 'cross_company_collaboration'],
      [6, 'temporary_specialist'],
      [7, 'temporary_project_team'],
      [8, 'permanent_role'],
      [9, 'new_department'],
      [10, 'new_subsidiary'],
    ]);
  });

  it('step 1: prefers existing_agent_reuse when an existing department agent has capability and capacity', () => {
    const rec = evaluateCapabilityGap(
      {
        gapId: 'GAP-1',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['rails', 'postgresql'],
        estimatedWorkloadUtilization: 0.2,
        duration: 'sustained_recurring',
        requiresDistinctSubsidiary: true, // even if caller thinks they need a subsidiary, reuse wins!
        evidenceRefs: ['EV-1'],
      },
      baseOrgSnapshot(),
    );
    expect(rec.recommendedStep).toBe(1);
    expect(rec.recommendedIntervention).toBe('existing_agent_reuse');
    expect(rec.candidateIds).toEqual(['agent-be-1']);
    expect(rec.requiresOcp).toBe(false);
  });

  it('step 2: recommends existing_skill for verified skills (and skips unverified candidate skills)', () => {
    const rec = evaluateCapabilityGap(
      {
        gapId: 'GAP-2',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['rails', 'openapi-design'],
        estimatedWorkloadUtilization: 0.2,
        duration: 'temporary',
        evidenceRefs: ['EV-2'],
      },
      baseOrgSnapshot(),
    );
    expect(rec.recommendedStep).toBe(2);
    expect(rec.recommendedIntervention).toBe('existing_skill');
    expect(rec.candidateIds).toEqual(['agent-be-1+openapi-codegen']);
    expect(rec.requiresOcp).toBe(false);

    // Unverified candidate skill 'custom-cuda-kernels' must NOT trigger step 2
    const unverifiedRec = evaluateCapabilityGap(
      {
        gapId: 'GAP-2B',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['custom-cuda-kernels'],
        estimatedWorkloadUtilization: 0.2,
        duration: 'one_off',
        evidenceRefs: ['EV-2B'],
      },
      baseOrgSnapshot(),
    );
    expect(unverifiedRec.recommendedStep).toBe(6);
    expect(unverifiedRec.recommendedIntervention).toBe('temporary_specialist');
  });

  it('step 3: recommends train_existing_agent before borrowing or creating agents', () => {
    const rec = evaluateCapabilityGap(
      {
        gapId: 'GAP-3',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['rails', 'graphql'],
        estimatedWorkloadUtilization: 0.2,
        duration: 'sustained_recurring',
        estimatedTrainingCostUsd: 50,
        maxTrainingCostUsd: 100,
        evidenceRefs: ['EV-3'],
      },
      baseOrgSnapshot(),
    );
    expect(rec.recommendedStep).toBe(3);
    expect(rec.recommendedIntervention).toBe('train_existing_agent');
    expect(rec.candidateIds).toEqual(['agent-be-1']);
    expect(rec.requiresOcp).toBe(false);
  });

  it('step 4: recommends cross_department_help before cross-company or new hires', () => {
    const rec = evaluateCapabilityGap(
      {
        gapId: 'GAP-4',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['dbt', 'sql-analytics'],
        estimatedWorkloadUtilization: 0.25,
        duration: 'temporary',
        evidenceRefs: ['EV-4'],
      },
      baseOrgSnapshot(),
    );
    expect(rec.recommendedStep).toBe(4);
    expect(rec.recommendedIntervention).toBe('cross_department_help');
    expect(rec.candidateIds).toEqual(['agent-data-1']);
  });

  it('step 5: recommends cross_company_collaboration when another subsidiary has capacity', () => {
    const rec = evaluateCapabilityGap(
      {
        gapId: 'GAP-5',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['penetration-testing'],
        estimatedWorkloadUtilization: 0.2,
        duration: 'temporary',
        evidenceRefs: ['EV-5'],
      },
      baseOrgSnapshot(),
    );
    expect(rec.recommendedStep).toBe(5);
    expect(rec.recommendedIntervention).toBe('cross_company_collaboration');
    expect(rec.candidateIds).toEqual(['agent-sec-1']);
  });

  it('steps 6-10: escalates accurately to temporary_specialist, temporary_project_team, permanent_role, new_department, and new_subsidiary only when lower steps fail', () => {
    const org = baseOrgSnapshot();

    // Step 6: temporary_specialist
    const s6 = evaluateCapabilityGap(
      {
        gapId: 'GAP-6',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['fpga-synthesis'],
        estimatedWorkloadUtilization: 0.6,
        duration: 'temporary',
        evidenceRefs: ['EV-6'],
      },
      org,
    );
    expect(s6.recommendedStep).toBe(6);
    expect(s6.recommendedIntervention).toBe('temporary_specialist');
    expect(s6.requiresOcp).toBe(true);
    expect(s6.requiresHumanAuthorization).toBe(false);

    // Step 7: temporary_project_team
    const s7 = evaluateCapabilityGap(
      {
        gapId: 'GAP-7',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['erp-migration'],
        estimatedWorkloadUtilization: 2.0,
        duration: 'temporary',
        crossDomainScope: true,
        evidenceRefs: ['EV-7'],
      },
      org,
    );
    expect(s7.recommendedStep).toBe(7);
    expect(s7.recommendedIntervention).toBe('temporary_project_team');
    expect(s7.requiresOcp).toBe(true);

    // Step 8: permanent_role
    const s8 = evaluateCapabilityGap(
      {
        gapId: 'GAP-8',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['distributed-consensus-engineering'],
        estimatedWorkloadUtilization: 0.9,
        duration: 'sustained_recurring',
        evidenceRefs: ['EV-8'],
      },
      org,
    );
    expect(s8.recommendedStep).toBe(8);
    expect(s8.recommendedIntervention).toBe('permanent_role');
    expect(s8.requiresHumanAuthorization).toBe(true);

    // Step 9: new_department
    const s9 = evaluateCapabilityGap(
      {
        gapId: 'GAP-9',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['embedded-firmware'],
        estimatedWorkloadUtilization: 3.0,
        duration: 'sustained_recurring',
        requiresDedicatedDepartment: true,
        evidenceRefs: ['EV-9'],
      },
      org,
    );
    expect(s9.recommendedStep).toBe(9);
    expect(s9.recommendedIntervention).toBe('new_department');
    expect(s9.requiresHumanAuthorization).toBe(true);
    expect(s9.requiresHoldingApproval).toBe(false);

    // Step 10: new_subsidiary
    const s10 = evaluateCapabilityGap(
      {
        gapId: 'GAP-10',
        requestingCompanyId: COMP_SW,
        requestingDepartmentId: DEPT_BACKEND,
        requiredCapabilities: ['regulated-biotech-clinical-ops'],
        estimatedWorkloadUtilization: 5.0,
        duration: 'sustained_recurring',
        requiresDistinctSubsidiary: true,
        evidenceRefs: ['EV-10'],
      },
      org,
    );
    expect(s10.recommendedStep).toBe(10);
    expect(s10.recommendedIntervention).toBe('new_subsidiary');
    expect(s10.requiresOcp).toBe(true);
    expect(s10.requiresHumanAuthorization).toBe(true);
    expect(s10.requiresHoldingApproval).toBe(true);
  });
});

describe('detectSprawl (Anti-Sprawl Controls v3.0 §14.5)', () => {
  it('flags duplicate capabilities, overlapping roles, underutilized agents, expired temporary teams, and excessive management layers', () => {
    const sprawlingOrg: OrgSnapshot = {
      enterpriseId: ENT,
      capturedAt: '2026-11-26T12:00:00Z',
      companies: [{ id: COMP_SW, key: 'software', name: 'Software Co', status: 'active' }],
      departments: [
        { id: 'd-deep', companyId: COMP_SW, name: 'Deep Sub-Sub-Team', managementDepth: 5, status: 'active' },
      ],
      agents: [
        {
          id: 'a-1',
          handle: 'sw.api-dev',
          enterpriseId: ENT,
          companyId: COMP_SW,
          departmentId: 'd-deep',
          roleKey: 'api-developer',
          capabilities: ['rails', 'sql'],
          responsibilities: ['build-api', 'maintain-routes', 'write-tests'],
          utilization: 0.15, // underutilized!
          status: 'active',
        },
        {
          id: 'a-2',
          handle: 'sw.backend-dev',
          enterpriseId: ENT,
          companyId: COMP_SW,
          departmentId: 'd-deep',
          roleKey: 'backend-developer', // distinct role, SAME capabilities & overlapping responsibilities!
          capabilities: ['rails', 'sql'],
          responsibilities: ['build-api', 'maintain-routes', 'write-tests'],
          utilization: 0.0, // idle!
          status: 'idle',
        },
      ],
      skills: [],
      temporaryTeams: [
        {
          id: 'team-legacy-migration',
          companyId: COMP_SW,
          name: 'Q3 Migration Taskforce',
          memberAgentIds: ['a-1', 'a-2'],
          expiresAt: '2026-11-01T00:00:00Z', // expired before capturedAt!
          status: 'active',
        },
      ],
    };

    const report = detectSprawl(sprawlingOrg, {
      underutilizationThreshold: 0.25,
      roleOverlapThreshold: 0.7,
      maxManagementLayers: 3,
    });

    expect(report.summary.countsByType.duplicate_capability).toBeGreaterThanOrEqual(1);
    expect(report.summary.countsByType.overlapping_role).toBeGreaterThanOrEqual(1);
    expect(report.summary.countsByType.underutilized_agent).toBe(2);
    expect(report.summary.countsByType.expired_temporary_team).toBe(1);
    expect(report.summary.countsByType.excessive_management_layers).toBeGreaterThanOrEqual(1);

    const idleFinding = report.findings.find((f) => f.type === 'underutilized_agent' && f.affectedIds.includes('a-2'));
    expect(idleFinding?.recommendedAction).toBe('retire');

    const teamFinding = report.findings.find((f) => f.type === 'expired_temporary_team');
    expect(teamFinding?.recommendedAction).toBe('dissolve_team');

    const layerFinding = report.findings.find((f) => f.type === 'excessive_management_layers');
    expect(layerFinding?.recommendedAction).toBe('flatten_hierarchy');
  });
});

describe('OcpLifecycleEngine (Governance, Independent Reviews & Human Authorization v3.0 §14.2-14.6)', () => {
  function submitAllIndependentReviews(
    engine: OcpLifecycleEngine,
    ocpId: string,
    functions: readonly ReviewFunction[],
    verdictOverride?: Partial<Record<ReviewFunction, 'approve' | 'approve_with_conditions' | 'reject'>>,
  ) {
    functions.forEach((fn, idx) => {
      engine.recordIndependentReview(ocpId, {
        reviewerId: `reviewer-${fn}`,
        reviewFunction: fn,
        verdict: verdictOverride?.[fn] ?? 'approve',
        evidenceRefs: [`EV-REV-${idx + 1}`],
        uncertainties: [`Long-term utilization variance for ${fn}`],
        assessment: `Independent ${fn} review completed.`,
        recordedIndependently: true,
        sawOtherReviews: false,
        recordedAt: `2026-11-26T10:0${idx}:00Z`,
      });
    });
  }

  it('enforces independent cross-functional reviews BEFORE synthesis and explicit human + Holding authorization for subsidiary_create', () => {
    const engine = new OcpLifecycleEngine();

    engine.propose({
      id: 'OCP-SUB-01',
      enterpriseId: ENT,
      companyId: null,
      changeType: 'subsidiary_create',
      proposerId: 'holding.strategy-lead',
      problem: 'Sustained regulated healthcare software demand cannot be isolated inside general software subsidiary.',
      evidenceRefs: ['EV-MKT-1', 'EV-REG-2'],
      capabilityGap: 'HIPAA-isolated product delivery and compliance operations',
      existingAlternativesConsidered: ['cross_company_collaboration', 'new_department'],
      duplicationAnalysis: 'Zero existing HIPAA-compliant delivery subsidiary in Holding.',
      expectedBenefits: 'Strict tenant & compliance isolation for regulated customers.',
      setupCostUsd: 25000,
      operatingCostUsd: 8000,
      coordinationOverhead: 'Quarterly Holding architecture & FinOps reviews.',
      risks: ['Regulatory audit overhead', 'Initial utilization ramp'],
      pilotPlan: '90-day pilot with 1 reference customer under Holding oversight.',
      evaluationCriteria: ['Pass independent HIPAA security audit', 'Utilization >= 60% by day 90'],
      rollbackPlan: 'Transfer customer contracts to existing legal entity and retire subsidiary structure.',
      retirementPlan: 'Explicit handoff of assets, audit logs, and identities to Holding archive.',
      proposedAt: '2026-11-26T09:00:00Z',
    });

    engine.submitForReview('OCP-SUB-01', 'holding.strategy-lead', '2026-11-26T09:30:00Z');

    // Synthesis MUST fail before all 6 independent cross-functional reviews are recorded
    expect(() =>
      engine.synthesizeReviews('OCP-SUB-01', {
        synthesizerId: 'holding.coo',
        decision: 'approve',
        summary: 'Premature synthesis',
        synthesizedAt: '2026-11-26T10:30:00Z',
      }),
    ).toThrow(OcpLifecycleError);

    // Self-review by proposer MUST fail
    try {
      engine.recordIndependentReview('OCP-SUB-01', {
        reviewerId: 'holding.strategy-lead',
        reviewFunction: 'company_leadership',
        verdict: 'approve',
        evidenceRefs: ['EV-1'],
        uncertainties: ['Some uncertainty'],
        assessment: 'Self review',
        recordedIndependently: true,
        sawOtherReviews: false,
        recordedAt: '2026-11-26T10:00:00Z',
      });
      expect.unreachable('should reject self-review');
    } catch (err) {
      expect((err as OcpLifecycleError).code).toBe('self_review_forbidden');
    }

    // Non-independent review (sawOtherReviews: true) MUST fail
    try {
      engine.recordIndependentReview('OCP-SUB-01', {
        reviewerId: 'reviewer-bad',
        reviewFunction: 'company_leadership',
        verdict: 'approve',
        evidenceRefs: ['EV-1'],
        uncertainties: ['Some uncertainty'],
        assessment: 'Copied other reviewers',
        recordedIndependently: true,
        sawOtherReviews: true,
        recordedAt: '2026-11-26T10:00:00Z',
      });
      expect.unreachable('should reject non-independent review');
    } catch (err) {
      expect((err as OcpLifecycleError).code).toBe('review_not_independent');
    }

    // Record all 6 independent cross-functional reviews BEFORE synthesis
    submitAllIndependentReviews(engine, 'OCP-SUB-01', REVIEW_FUNCTIONS);

    engine.synthesizeReviews('OCP-SUB-01', {
      synthesizerId: 'holding.coo',
      decision: 'approve',
      summary: 'All six independent functions approved subject to pilot metrics.',
      synthesizedAt: '2026-11-26T11:00:00Z',
    });

    // Adding an "independent" review AFTER synthesis MUST fail
    try {
      engine.recordIndependentReview('OCP-SUB-01', {
        reviewerId: 'late-reviewer',
        reviewFunction: 'finance',
        verdict: 'approve',
        evidenceRefs: ['EV-LATE'],
        uncertainties: ['Late'],
        assessment: 'Post-synthesis',
        recordedIndependently: true,
        sawOtherReviews: false,
        recordedAt: '2026-11-26T11:05:00Z',
      });
      expect.unreachable('should reject post-synthesis review');
    } catch (err) {
      expect((err as OcpLifecycleError).code).toBe('review_after_synthesis_forbidden');
    }

    // Attempting approveForPilot WITHOUT humanAuthorization MUST fail!
    try {
      engine.approveForPilot('OCP-SUB-01', 'holding.coo', '2026-11-26T11:10:00Z');
      expect.unreachable('should require humanAuthorization');
    } catch (err) {
      expect((err as OcpLifecycleError).code).toBe('human_authorization_required');
    }

    // AI agent pretending to grant human authorization (isHuman: false) MUST fail!
    try {
      engine.recordHumanAuthorization('OCP-SUB-01', {
        authorizerId: 'agent.holding-ceo',
        authorizerRole: 'ai-executive',
        isHuman: false,
        holdingLevelApproved: true,
        decision: 'approved',
        rationale: 'AI self-approval attempt',
        authorizedAt: '2026-11-26T11:12:00Z',
      });
      expect.unreachable('should reject non-human authorization');
    } catch (err) {
      expect((err as OcpLifecycleError).code).toBe('human_authorization_required');
    }

    // Human authorization WITHOUT holdingLevelApproved MUST fail for subsidiary_create!
    try {
      engine.recordHumanAuthorization('OCP-SUB-01', {
        authorizerId: 'human.manager-1',
        authorizerRole: 'subsidiary-sponsor',
        isHuman: true,
        holdingLevelApproved: false,
        decision: 'approved',
        rationale: 'Missing holding approval',
        authorizedAt: '2026-11-26T11:15:00Z',
      });
      expect.unreachable('should require Holding-level approval');
    } catch (err) {
      expect((err as OcpLifecycleError).code).toBe('holding_approval_required');
    }

    // Valid Holding + Human authorization succeeds
    engine.recordHumanAuthorization('OCP-SUB-01', {
      authorizerId: 'human.holding-chair',
      authorizerRole: 'holding-board-chair',
      isHuman: true,
      holdingLevelApproved: true,
      decision: 'approved',
      rationale: 'Approved by Holding governance board after independent reviews.',
      authorizedAt: '2026-11-26T11:20:00Z',
    });

    const inPilot = engine.approveForPilot('OCP-SUB-01', 'human.holding-chair', '2026-11-26T11:25:00Z');
    expect(inPilot.status).toBe('pilot');

    // Activating without passing pilot evidence fails
    expect(() =>
      engine.activate('OCP-SUB-01', { actorId: 'holding.coo', at: '2026-12-26T00:00:00Z' }),
    ).toThrow(OcpLifecycleError);

    const active = engine.activate('OCP-SUB-01', {
      actorId: 'holding.coo',
      at: '2026-12-26T00:00:00Z',
      pilotEvidence: {
        evaluatorId: 'agent.independent-eval',
        criteriaPassed: true,
        evidenceRefs: ['EV-HIPAA-AUDIT', 'EV-UTIL-90D'],
        summary: 'All pilot criteria met.',
        evaluatedAt: '2026-12-25T18:00:00Z',
      },
    });
    expect(active.status).toBe('active');

    const reassessed = engine.beginReassessment('OCP-SUB-01', 'holding.finops', '2027-06-01T00:00:00Z', 'Annual review');
    expect(reassessed.status).toBe('reassessment');

    // Merging without responsibility transfers fails
    expect(() =>
      engine.mergeProposal('OCP-SUB-01', {
        actorId: 'human.holding-chair',
        at: '2027-06-15T00:00:00Z',
        targetEntityId: COMP_SW,
        responsibilityTransfers: [],
        reason: 'Consolidate into Software Co',
      }),
    ).toThrow(OcpLifecycleError);

    const merged = engine.mergeProposal('OCP-SUB-01', {
      actorId: 'human.holding-chair',
      at: '2027-06-15T00:00:00Z',
      targetEntityId: COMP_SW,
      responsibilityTransfers: [
        { responsibility: 'HIPAA compliance controls', fromEntityId: 'OCP-SUB-01', toEntityId: COMP_SW },
      ],
      reason: 'Consolidated after Software Co achieved full HIPAA certification.',
    });
    expect(merged.status).toBe('merged');
    expect(merged.history.map((h) => h.toStatus)).toEqual([
      'proposed',
      'review',
      'pilot',
      'active',
      'reassessment',
      'merged',
    ]);
  });

  it('blocks approval synthesis when any independent reviewer votes reject', () => {
    const engine = new OcpLifecycleEngine();
    engine.propose({
      id: 'OCP-TEMP-01',
      enterpriseId: ENT,
      companyId: COMP_SW,
      changeType: 'temporary_specialist',
      proposerId: 'sw.lead',
      problem: 'Short-term migration specialist needed.',
      evidenceRefs: ['EV-1'],
      capabilityGap: 'Legacy COBOL parser',
      existingAlternativesConsidered: ['train_existing_agent'],
      duplicationAnalysis: 'None',
      expectedBenefits: 'Complete 3-week migration',
      setupCostUsd: 200,
      operatingCostUsd: 500,
      coordinationOverhead: 'Minimal',
      risks: ['Credential exposure'],
      pilotPlan: '1-week sandbox trial',
      evaluationCriteria: ['Zero data corruption'],
      rollbackPlan: 'Revert migration branch',
      retirementPlan: 'Auto-retire after 21 days',
      proposedAt: '2026-11-26T09:00:00Z',
    });

    engine.submitForReview('OCP-TEMP-01', 'sw.lead', '2026-11-26T09:05:00Z');
    submitAllIndependentReviews(
      engine,
      'OCP-TEMP-01',
      ['company_leadership', 'workforce_governance', 'finance', 'risk_security'],
      { risk_security: 'reject' },
    );

    try {
      engine.synthesizeReviews('OCP-TEMP-01', {
        synthesizerId: 'sw.ceo',
        decision: 'approve',
        summary: 'Attempt to override security rejection',
        synthesizedAt: '2026-11-26T10:30:00Z',
      });
      expect.unreachable('should block approval when risk_security rejected');
    } catch (err) {
      expect((err as OcpLifecycleError).code).toBe('review_rejected');
    }
  });

  it('requires explicit humanAuthorization for permanent_role changes and explicit responsibilityTransfers on active retirement', () => {
    const engine = new OcpLifecycleEngine();
    engine.propose({
      id: 'OCP-PERM-ROLE-01',
      enterpriseId: ENT,
      companyId: COMP_SW,
      changeType: 'permanent_role',
      proposerId: 'sw.vp-eng',
      problem: 'Sustained distributed consensus engineering backlog exceeds current team skills.',
      evidenceRefs: ['EV-BACKLOG-1'],
      capabilityGap: 'distributed-consensus-engineering',
      existingAlternativesConsidered: ['train_existing_agent', 'cross_company_collaboration', 'temporary_specialist'],
      duplicationAnalysis: 'No duplicate role in Software Co.',
      expectedBenefits: 'Lower defect rate on replication layer.',
      setupCostUsd: 1000,
      operatingCostUsd: 3000,
      coordinationOverhead: 'Low — reports within existing Backend Engineering.',
      risks: ['Scope creep'],
      pilotPlan: '30-day bounded pilot',
      evaluationCriteria: ['Zero consensus regressions across 5 Work Orders'],
      rollbackPlan: 'Reassign backlog and retire role',
      retirementPlan: 'Hand off services to Backend Lead',
      proposedAt: '2026-11-26T09:00:00Z',
    });

    engine.submitForReview('OCP-PERM-ROLE-01', 'sw.vp-eng', '2026-11-26T09:05:00Z');
    submitAllIndependentReviews(engine, 'OCP-PERM-ROLE-01', REVIEW_FUNCTIONS);
    engine.synthesizeReviews('OCP-PERM-ROLE-01', {
      synthesizerId: 'sw.ceo',
      decision: 'approve',
      summary: 'All six functions approved.',
      synthesizedAt: '2026-11-26T10:30:00Z',
    });

    // Without humanAuthorization, permanent_role cannot enter pilot
    expect(() => engine.approveForPilot('OCP-PERM-ROLE-01', 'sw.ceo', '2026-11-26T10:35:00Z')).toThrow(OcpLifecycleError);

    engine.recordHumanAuthorization('OCP-PERM-ROLE-01', {
      authorizerId: 'human.sw-sponsor',
      authorizerRole: 'executive-sponsor',
      isHuman: true,
      decision: 'approved',
      rationale: 'Approved permanent role within budget.',
      authorizedAt: '2026-11-26T10:40:00Z',
    });
    engine.approveForPilot('OCP-PERM-ROLE-01', 'human.sw-sponsor', '2026-11-26T10:45:00Z');
    engine.activate('OCP-PERM-ROLE-01', {
      actorId: 'sw.ceo',
      at: '2026-12-26T00:00:00Z',
      pilotEvidence: {
        evaluatorId: 'agent.independent-eval',
        criteriaPassed: true,
        evidenceRefs: ['EV-PILOT-OK'],
        summary: 'Pilot criteria passed.',
        evaluatedAt: '2026-12-25T12:00:00Z',
      },
    });

    // Retiring an active role without responsibilityTransfers fails
    expect(() =>
      engine.retireProposal('OCP-PERM-ROLE-01', {
        actorId: 'human.sw-sponsor',
        at: '2027-06-01T00:00:00Z',
        reason: 'Retiring after migration complete',
      }),
    ).toThrow(OcpLifecycleError);

    const retired = engine.retireProposal('OCP-PERM-ROLE-01', {
      actorId: 'human.sw-sponsor',
      at: '2027-06-01T00:00:00Z',
      responsibilityTransfers: [
        { responsibility: 'Replication layer maintenance', fromEntityId: 'OCP-PERM-ROLE-01', toEntityId: DEPT_BACKEND },
      ],
      reason: 'Retiring after replication architecture stabilized',
    });
    expect(retired.status).toBe('retired');
    expect(retired.history.length).toBeGreaterThanOrEqual(5);
  });
});
