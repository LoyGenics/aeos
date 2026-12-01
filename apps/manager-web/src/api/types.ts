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

export type RiskLevel = Schemas['RiskLevel'];
export type DataClassification = Schemas['DataClassification'];
export type WorkOrderDataClassificationRequest = Schemas['WorkOrderDataClassificationRequest'];
export type WorkOrderState = Schemas['WorkOrderState'];
export type AgentRunStatus = Schemas['AgentRunStatus'];
export type LessonStatus = Schemas['LessonStatus'];
export type CapabilityMatchResult = Schemas['CapabilityMatchResult'];
export type WorkOrderCreateRequest = Schemas['WorkOrderCreateRequest'];
export type WorkOrderTransitionRequest = Schemas['WorkOrderTransitionRequest'];
export type WorkOrderSummary = Schemas['WorkOrderSummary'];
export type WorkOrderTransition = Schemas['WorkOrderTransition'];
export type WorkOrderDetail = Schemas['WorkOrderDetail'];
export type WorkOrderClarification = Schemas['WorkOrderClarification'];
export type WorkOrderClarificationsMeta = Schemas['WorkOrderClarificationsMeta'];
export type Approval = Schemas['Approval'];
export type ExecutionBackend = Schemas['ExecutionBackend'];
export type AiConnection = Schemas['AiConnection'];
export type AiConnectionAuthMethod = Schemas['AiConnectionAuthMethod'];
export type AiConnectionCapability = Schemas['AiConnectionCapability'];
export type AiConnectionCreateRequest = Schemas['AiConnectionCreateRequest'];
export type AiConnectionHealth = Schemas['AiConnectionHealth'];
export type AiConnectionQuota = Schemas['AiConnectionQuota'];
export type AgentRunCreateRequest = Schemas['AgentRunCreateRequest'];
export type AgentRunSummary = Schemas['AgentRunSummary'];
export type ImpactPredictionRecord = Schemas['ImpactPredictionRecord'];
export type AgentRunDetail = Schemas['AgentRunDetail'];
export type FinopsBucket = Schemas['FinopsBucket'];
export type FinopsSummary = Schemas['FinopsSummary'];
export type FinopsMeasurementBuckets = Schemas['FinopsMeasurementBuckets'];
export type FinopsAttribution = Schemas['FinopsAttribution'];
export type FinopsOrgUnitBreakdown = Schemas['FinopsOrgUnitBreakdown'];
export type FinopsAgentBreakdown = Schemas['FinopsAgentBreakdown'];
export type CompanyBudgetStatus = Schemas['CompanyBudgetStatus'];
export type CompanyBudgetDetail = Schemas['CompanyBudgetDetail'];
export type CompanyBudgetSetRequest = Schemas['CompanyBudgetSetRequest'];
export type BudgetAlert = Schemas['BudgetAlert'];
export type ExperienceEpisodeRecord = Schemas['ExperienceEpisodeRecord'];
export type LessonCreateRequest = Schemas['LessonCreateRequest'];
export type ExperienceLesson = Schemas['ExperienceLesson'];
export type ExperienceLessonDetail = Schemas['ExperienceLessonDetail'];
export type LessonReviseRequest = Schemas['LessonReviseRequest'];
export type LessonContradiction = Schemas['LessonContradiction'];
export type LessonOutcome = Schemas['LessonOutcome'];
export type LessonEvaluationSummary = Schemas['LessonEvaluationSummary'];
export type LessonRegistryRefRequest = NonNullable<Schemas['LessonRegistryRefRequest']>;
export type UsageTotal = Schemas['UsageTotal'];
export type OrganizationChangeProposalRecord = Schemas['OrganizationChangeProposalRecord'];
export type ProposalApplication = Schemas['ProposalApplication'];
export type CapabilityGap = Schemas['CapabilityGap'];
export type SprawlReport = Schemas['SprawlReport'];
export type SprawlFinding = Schemas['SprawlFinding'];
export type SprawlFindingType = Schemas['SprawlFindingType'];
export type CapabilityGapCandidate = Schemas['CapabilityGapCandidate'];
export type AgentPerformance = Schemas['AgentPerformance'];
export type AgentCapabilityProfile = Schemas['AgentCapabilityProfile'];
export type AgentSkill = Schemas['AgentSkill'];
export type AgentSkillDetail = Schemas['AgentSkillDetail'];
export type CapabilityPackage = Schemas['CapabilityPackage'];
export type CapabilityTransfer = Schemas['CapabilityTransfer'];
export type CapabilityTransferDetail = Schemas['CapabilityTransferDetail'];
export type AgentLatestRun = Schemas['AgentLatestRun'];
export type AgentRunUsageTotal = Schemas['AgentRunUsageTotal'];

// Pending human actions ("Needs you")
export type ActionItem = Schemas['ActionItem'];
export type ActionItemKind = Schemas['ActionItemKind'];
export type ActionItemEvidence = Schemas['ActionItemEvidence'];
export type ActionItemsMeta = Schemas['ActionItemsMeta'];
export type CapabilityCompatibility = Schemas['CapabilityCompatibility'];
export type CapabilityCompatibilityClass = Schemas['CapabilityCompatibilityClass'];
export type CapabilityCompatibilityReason = Schemas['CapabilityCompatibilityReason'];
export type CapabilityCompatibilityDryRun = Schemas['CapabilityCompatibilityDryRun'];
export type CapabilityTransferSummary = Schemas['CapabilityTransferSummary'];
export type CapabilityImportResult =
  paths['/api/v1/capability_packages/import']['post']['responses']['201']['content']['application/json']['data'];
export type PerformanceListItem = paths['/api/v1/evolution/performance']['get']['responses']['200']['content']['application/json']['data'][number];
export type ResearchExperimentRecord = Schemas['ResearchExperimentRecord'];
export type ResearchExperimentResult = Schemas['ResearchExperimentResult'];
export type WorldScene = Schemas['WorldScene'];
export type VisualStateProjection = Schemas['VisualStateProjection'];
export type ExecutionRequest = Schemas['ExecutionRequest'];
export type StandingApprovalPolicy = Schemas['StandingApprovalPolicy'];
export type ExecutionRequestAgents = Schemas['ExecutionRequestAgents'];

// Scheduled operations & Technology Radar (ADR-0023)
export type ScheduleStatus = Schemas['ScheduleStatus'];
export type ScheduleTriggerKind = Schemas['ScheduleTriggerKind'];
export type ScheduleTargetKind = Schemas['ScheduleTargetKind'];
export type ScheduleOverlapPolicy = Schemas['ScheduleOverlapPolicy'];
export type ScheduleBudgetPeriod = Schemas['ScheduleBudgetPeriod'];
export type ScheduleNotifyOn = Schemas['ScheduleNotifyOn'];
export type ScheduleOccurrenceStatus = Schemas['ScheduleOccurrenceStatus'];
export type ScheduleEventFilter = Schemas['ScheduleEventFilter'];
export type ScheduleCreateRequest = Schemas['ScheduleCreateRequest'];
export type Schedule = Schemas['Schedule'];
export type ScheduleDetail = Schemas['ScheduleDetail'];
export type ScheduleOccurrence = Schemas['ScheduleOccurrence'];
export type RadarSourceKind = Schemas['RadarSourceKind'];
export type RadarRing = Schemas['RadarRing'];
export type RadarSource = Schemas['RadarSource'];
export type RadarEntry = Schemas['RadarEntry'];
export type RadarRingCounts = Schemas['RadarRingCounts'];
export type RadarScan = Schemas['RadarScan'];
export type RadarScanDetail = Schemas['RadarScanDetail'];

// Technology Radar part 2 and AI Academy (ADR-0028)
export type RadarAdvisorySeverity = Schemas['RadarAdvisorySeverity'];
export type RadarAdvisory = Schemas['RadarAdvisory'];
export type RadarAdvisorySummary = Schemas['RadarAdvisorySummary'];
export type RadarAdvisoryCheck = Schemas['RadarAdvisoryCheck'];
export type RadarAssessment = Schemas['RadarAssessment'];
export type RadarScoreComponent = Schemas['RadarScoreComponent'];
export type AcademyBriefKind = Schemas['AcademyBriefKind'];
export type AcademyBrief = Schemas['AcademyBrief'];
export type AcademyBriefDetail = Schemas['AcademyBriefDetail'];
export type AcademyBuildResult = Schemas['AcademyBuildResult'];
export type AcademyPracticeAssignment = Schemas['AcademyPracticeAssignment'];
export type AcademyPracticeAssignmentRequest = Schemas['AcademyPracticeAssignmentRequest'];
export type AcademyStudyQueue = Schemas['AcademyStudyQueue'];
export type AcademyStudyItem = Schemas['AcademyStudyItem'];
export type AcademyStudyQueueMeta = Schemas['AcademyStudyQueueMeta'];

// Operations Network (ADR-0026)
export type OperationsGraph = Schemas['OperationsGraph'];
export type OperationsGraphNode = Schemas['OperationsGraphNode'];
export type OperationsGraphEdge = Schemas['OperationsGraphEdge'];
export type WorkOrderTrace = Schemas['WorkOrderTrace'];
export type WorkOrderTraceEntry = Schemas['WorkOrderTraceEntry'];
export type WorkOrderInvestigation = Schemas['WorkOrderInvestigation'];
export type InvestigationEpisode = Schemas['InvestigationEpisode'];
export type InvestigationRelation = Schemas['InvestigationRelation'];
export type InvestigationPrediction = Schemas['InvestigationPrediction'];
export type OrganizationChangeEvent = Schemas['OrganizationChangeEvent'];
export type OrganizationChangePageMeta = Schemas['OrganizationChangePageMeta'];

// Enterprise operations lifecycle (ADR-0025)
export type CustomerRequestState = Schemas['CustomerRequestState'];
export type CustomerRequestPriority = Schemas['CustomerRequestPriority'];
export type CustomerRequestAttachment = Schemas['CustomerRequestAttachment'];
export type CustomerRequestCreateRequest = Schemas['CustomerRequestCreateRequest'];
export type CustomerRequestSummary = Schemas['CustomerRequestSummary'];
export type CustomerRequestDetail = Schemas['CustomerRequestDetail'];
export type CustomerRequestPlan = Schemas['CustomerRequestPlan'];
export type CustomerRequestPlanItem = Schemas['CustomerRequestPlanItem'];
export type CustomerRequestPlanSubmission = Schemas['CustomerRequestPlanSubmission'];
export type CustomerRequestWorkItem = Schemas['CustomerRequestWorkItem'];
export type CustomerRequestRollup = Schemas['CustomerRequestRollup'];
export type CustomerRequestBlocker = Schemas['CustomerRequestBlocker'];
export type CustomerRequestEvent = Schemas['CustomerRequestEvent'];
export type AllocationSuggestions = Schemas['AllocationSuggestions'];
export type AllocationCandidate = Schemas['AllocationCandidate'];
export type WorkOrderDependency = Schemas['WorkOrderDependency'];
