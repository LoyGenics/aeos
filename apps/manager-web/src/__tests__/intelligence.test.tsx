import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type {
  BudgetAlert,
  CompanyBudgetStatus,
  ExperienceEpisodeRecord,
  ExperienceLesson,
  FinopsSummary,
  LessonCreateRequest,
  LessonStatus,
  LifecycleState,
  OrganizationChangeProposalRecord,
  ProposalApplication,
  ResearchExperimentRecord,
  ResearchExperimentResult,
} from '../api/types';
import { EvolutionPage } from '../features/evolution/EvolutionPage';
import { ExperiencePage } from '../features/experience/ExperiencePage';
import { FinopsPage } from '../features/finops/FinopsPage';
import { ResearchPage } from '../features/research/ResearchPage';
import { agentSummaries, companies, session, verifiedPerformance } from '../test/fixtures';
import { installMockApi, problem } from '../test/mockApi';

function renderIntelligenceRoute(initialPath: string) {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
  });

  const router = createMemoryRouter(
    [
      { path: '/experience', Component: ExperiencePage },
      { path: '/evolution', Component: EvolutionPage },
      { path: '/finops', Component: FinopsPage },
      { path: '/research', Component: ResearchPage },
    ],
    { initialEntries: [initialPath] },
  );

  const user = userEvent.setup();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return { ...view, router, queryClient, user };
}

const EPISODE_DIGEST_1 = 'sha256:a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
const EPISODE_DIGEST_2 = 'sha256:9988776655443322110099887766554433221100998877665544332211009988';
const MANIFEST_DIGEST_1 = 'sha256:1122334455667788990011223344556677889900112233445566778899001122';
const MANIFEST_DIGEST_2 = 'sha256:ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100';

const episodesFixture: ExperienceEpisodeRecord[] = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    episode_id: '20000000-0000-4000-8000-000000000001',
    version: 1,
    company_id: '30000000-0000-4000-8000-000000000001',
    work_order_id: '40000000-0000-4000-8000-000000000001',
    data_origin: 'production',
    governing_risk: 'medium',
    outcome_status: 'accepted',
    visibility: 'company',
    classification: 'internal',
    digest: EPISODE_DIGEST_1,
    recorded_at: '2026-11-24T14:30:00Z',
    data_rights: { retain_until: '2029-11-24', legal_hold: false, retention_expired: false, retention_expiry_recorded_at: null, reuse_consent_required: true, reuse_consent: false, consent_basis: null, consent_decided_by_principal_id: null, consent_decided_at: null },
    payload: {},
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    episode_id: '20000000-0000-4000-8000-000000000002',
    version: 2,
    company_id: '30000000-0000-4000-8000-000000000001',
    work_order_id: null,
    data_origin: 'research',
    governing_risk: 'high',
    outcome_status: 'rejected',
    visibility: 'enterprise',
    classification: 'restricted',
    digest: EPISODE_DIGEST_2,
    recorded_at: '2026-11-25T09:15:00Z',
    data_rights: { retain_until: '2029-11-24', legal_hold: false, retention_expired: false, retention_expiry_recorded_at: null, reuse_consent_required: true, reuse_consent: false, consent_basis: null, consent_decided_by_principal_id: null, consent_decided_at: null },
    payload: {},
  },
];

const initialLessonsFixture: ExperienceLesson[] = [
  {
    id: '50000000-0000-4000-8000-000000000001',
    company_id: null,
    source_episode_id: episodesFixture[0]!.id,
    key: 'LES-001',
    version: 1,
    digest: EPISODE_DIGEST_2,
    distillation_level: 'L1',
    status: 'candidate',
    evidence_level: 'supported',
    title: 'Validate composite tenant foreign keys before migration rollout',
    mechanism: 'Schema checks catch missing enterprise_id composite FKs prior to CI migration failures.',
    applicability: { domains: ['rails-api'] },
    limitations: ['Verified only for PostgreSQL 16 migrations.'],
    evaluation_evidence: {},
    promoted_registry_item_key: null,
    data_origin: 'production',
    recommendation: null,
    evaluation: null,
    registry_ref: null,
    author_principal_id: null,
    verified_by_principal_id: null,
    verified_at: null,
    review_by: null,
    stale: false,
    source_classification: 'internal',
    evidence_retain_until: null,
    evidence_expired: false,
    open_contradiction_count: 0,
    created_at: '2026-11-24T15:00:00Z',
    updated_at: '2026-11-24T15:00:00Z',
  },
  {
    id: '50000000-0000-4000-8000-000000000002',
    company_id: null,
    source_episode_id: null,
    key: 'LES-002',
    version: 1,
    digest: EPISODE_DIGEST_2,
    distillation_level: 'L1',
    status: 'evaluated',
    evidence_level: 'supported',
    title: 'Deterministic schema fixture verification check',
    mechanism: 'Running Ajv and Ruby json_schemer checks in tandem prevents cross-validator drift.',
    applicability: {},
    limitations: [],
    evaluation_evidence: {},
    promoted_registry_item_key: null,
    data_origin: 'production',
    recommendation: null,
    evaluation: null,
    registry_ref: null,
    author_principal_id: null,
    verified_by_principal_id: null,
    verified_at: null,
    review_by: null,
    stale: false,
    source_classification: 'internal',
    evidence_retain_until: null,
    evidence_expired: false,
    open_contradiction_count: 0,
    created_at: '2026-11-25T10:00:00Z',
    updated_at: '2026-11-25T10:00:00Z',
  },
];

describe('ExperiencePage', () => {
  it('renders episodes tab, switches to lessons tab, creates a candidate lesson, and transitions lifecycle', async () => {
    const api = installMockApi();
    let lessonsStore = initialLessonsFixture.map((item) => ({ ...item }));

    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-test-1' })
      .on('get', '/api/v1/experience/episodes', ({ query }) => ({
        data: episodesFixture.filter(
          (ep) =>
            (!query.get('outcome_status') || ep.outcome_status === query.get('outcome_status')) &&
            (!query.get('data_origin') || ep.data_origin === query.get('data_origin')),
        ),
      }))
      .on('get', '/api/v1/experience/lessons', ({ query }) => ({
        data: lessonsStore.filter(
          (lesson) =>
            (!query.get('status') || lesson.status === query.get('status')) &&
            (!query.get('distillation_level') || lesson.distillation_level === query.get('distillation_level')),
        ),
      }))
      .on('post', '/api/v1/experience/lessons', ({ body }) => {
        const req = body as LessonCreateRequest;
        const created: ExperienceLesson = {
          id: '50000000-0000-4000-8000-000000000099',
          company_id: null,
          source_episode_id: null,
          key: req.key,
          version: 1,
          digest: EPISODE_DIGEST_2,
          distillation_level: req.distillation_level,
          status: 'candidate',
          evidence_level: req.evidence_level,
          title: req.title,
          mechanism: req.mechanism,
          applicability: req.applicability ?? {},
          limitations: req.limitations ?? [],
          evaluation_evidence: {},
          promoted_registry_item_key: null,
          data_origin: 'production',
          recommendation: req.recommendation ?? null,
          evaluation: null,
          registry_ref: null,
          author_principal_id: null,
          verified_by_principal_id: null,
          verified_at: null,
          review_by: null,
          stale: false,
          source_classification: 'internal',
          evidence_retain_until: null,
          evidence_expired: false,
          open_contradiction_count: 0,
          created_at: '2026-11-26T05:00:00Z',
          updated_at: '2026-11-26T05:00:00Z',
        };
        lessonsStore = [created, ...lessonsStore];
        return { data: created };
      })
      .on(
        'post',
        '/api/v1/experience/lessons/{id}/transition',
        ({ params, body }) => {
          const payload = body as { to_status: LessonStatus };
          if (params.id === '50000000-0000-4000-8000-000000000002' && payload.to_status === 'verified') {
            return problem(422, 'Experience lesson operation rejected', {
              detail: 'verification rejected: no held-out evaluation is recorded for the current lesson version',
              errors: { problems: ['verification.no_evaluation'] },
            });
          }
          const updated = lessonsStore.find((item) => item.id === params.id);
          if (!updated) return problem(404, 'Not Found');
          const next: ExperienceLesson = { ...updated, status: payload.to_status };
          lessonsStore = lessonsStore.map((item) => (item.id === params.id ? next : item));
          return { data: next };
        },
        { status: 200 },
      );

    const { user } = renderIntelligenceRoute('/experience');

    // Episodes tab rendered by default with production & research episodes
    expect(await screen.findByRole('heading', { level: 1, name: /Experience & learning/i })).toBeInTheDocument();
    const episodesTable = await screen.findByRole('table');
    expect(within(episodesTable).getByText('sha256:a1b2c3d4e5f6…')).toBeInTheDocument();
    expect(within(episodesTable).getByText('Accepted')).toBeInTheDocument();
    expect(within(episodesTable).getByText('Medium risk')).toBeInTheDocument();
    expect(within(episodesTable).getByText('company')).toBeInTheDocument();
    expect(within(episodesTable).getByText('internal')).toBeInTheDocument();
    expect(within(episodesTable).getByText('v1 · Production')).toBeInTheDocument();
    expect(within(episodesTable).getByText('v2 · Research')).toBeInTheDocument();

    // Filter episodes by data_origin
    await user.selectOptions(screen.getByRole('combobox', { name: 'Data origin' }), 'research');
    await waitFor(() => expect(api.calls('/api/v1/experience/episodes').at(-1)?.query.get('data_origin')).toBe('research'));
    expect(screen.queryByText('v1 · Production')).not.toBeInTheDocument();
    expect(screen.getByText('v2 · Research')).toBeInTheDocument();

    // Switch to Distilled Lessons (VED L0–L3) tab
    await user.click(screen.getByRole('tab', { name: 'Distilled Lessons (VED L0–L3)' }));
    const notes = await screen.findAllByRole('note');
    expect(notes.some((el) => /verified\+.*eligible for retrieval/i.test(el.textContent ?? ''))).toBe(true);
    expect(notes.some((el) => /Standards Registry/i.test(el.textContent ?? ''))).toBe(true);
    expect(await screen.findByRole('article', { name: 'Validate composite tenant foreign keys before migration rollout' })).toBeInTheDocument();

    // Create a candidate lesson via POST /api/v1/experience/lessons
    await user.type(screen.getByLabelText('Lesson key'), 'LES-003');
    await user.type(screen.getByLabelText('Title'), 'Pin toolchain versions before benchmark lock');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Distillation level' }), 'L1');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Evidence level' }), 'hypothesis');
    await user.type(screen.getByLabelText('Mechanism'), 'Prevents unattributed drift between harness runs.');
    await user.type(screen.getByLabelText(/Source episode IDs/), episodesFixture[0]!.id);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Recommendation' }), 'require');
    await user.type(screen.getByLabelText('Recommendation subject'), 'toolchain pins before benchmark lock');
    await user.click(screen.getByRole('button', { name: 'Record candidate lesson' }));

    await waitFor(() => expect(api.calls('/api/v1/experience/lessons', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/experience/lessons', 'POST')[0]?.body).toMatchObject({
      key: 'LES-003',
      title: 'Pin toolchain versions before benchmark lock',
      distillation_level: 'L1',
      evidence_level: 'hypothesis',
      mechanism: 'Prevents unattributed drift between harness runs.',
      source_episode_ids: [episodesFixture[0]!.id],
      recommendation: { action: 'require', subject: 'toolchain pins before benchmark lock' },
    });
    // Only L0/L1 can be created; L2/L3 arrive through a released registry version
    expect(
      within(screen.getByRole('combobox', { name: 'Distillation level' }))
        .getAllByRole('option')
        .map((option) => option.getAttribute('value')),
    ).toEqual(['L0', 'L1']);
    expect(await screen.findByRole('article', { name: 'Pin toolchain versions before benchmark lock' })).toBeInTheDocument();

    // Record a held-out evaluation: candidate -> evaluated with recorded episode ids (never claimed counts)
    const les1 = screen.getByRole('article', { name: 'Validate composite tenant foreign keys before migration rollout' });
    await user.type(within(les1).getByLabelText('Held-out episode IDs'), `${episodesFixture[1]!.id}`);
    await user.click(within(les1).getByRole('button', { name: 'Record held-out evaluation' }));
    await waitFor(() => expect(api.calls('/api/v1/experience/lessons/{id}/transition', 'POST')).toHaveLength(1));
    const evaluationBody = api.calls('/api/v1/experience/lessons/{id}/transition', 'POST')[0]?.body as Record<string, unknown>;
    expect(evaluationBody).toMatchObject({ to_status: 'evaluated', held_out_episode_ids: [episodesFixture[1]!.id] });
    expect(evaluationBody).not.toHaveProperty('evaluation_evidence');
    await waitFor(() => expect(within(les1).getByText('Evaluated')).toBeInTheDocument());

    // Verify RFC 9457 error and gate problem codes are surfaced when verifying without a recorded evaluation
    const les2 = screen.getByRole('article', { name: 'Deterministic schema fixture verification check' });
    await user.click(within(les2).getByRole('button', { name: 'Verify' }));
    const alert = await within(les2).findByRole('alert');
    expect(alert).toHaveTextContent('Experience lesson operation rejected (HTTP 422)');
    expect(alert).toHaveTextContent(/no held-out evaluation/i);
    expect(alert).toHaveTextContent('verification.no_evaluation');
  });

  it('renders an honest empty state when no episodes have been captured yet', async () => {
    const api = installMockApi();
    api.on('get', '/api/v1/experience/episodes', { data: [] });

    renderIntelligenceRoute('/experience');
    expect(await screen.findByText('No experience episodes recorded yet')).toBeInTheDocument();
  });
});

const notApplied: ProposalApplication = {
  status: 'not_applied',
  intervention_count: 0,
  impact: null,
  applied_at: null,
  applied_by: null,
  application_id: null,
  change_event_count: null,
  reverted_at: null,
  reverted_by: null,
  revert_reason: null,
  effects: [],
};

const emptyGaps = {
  data: [],
  meta: { generated_at: '2026-11-29T08:00:00Z', work_orders_scanned: 0, agent_runs_scanned: 0, episodes_scanned: 0, thresholds: {} },
};

describe('EvolutionPage', () => {
  it('lists OCPs with human-authorization badge, transitions state, and surfaces RFC 9457 approval errors', async () => {
    const api = installMockApi();
    let proposalsStore: OrganizationChangeProposalRecord[] = [
      {
        id: '60000000-0000-4000-8000-000000000001',
        company_id: null,
        key: 'OCP-101',
        version: 1,
        proposal_type: 'subsidiary_create',
        state: 'proposed',
        title: 'Establish Security Assurance Subsidiary',
        capability_gap: 'Sustained cross-subsidiary penetration testing and compliance audit demand exceeds temporary team capacity.',
        human_authorization_required: true,
        approval_id: '70000000-0000-4000-8000-000000000001',
        approval_status: 'pending',
        proposed_by_principal_id: null,
        payload: {},
        recorded_reviews: [],
        application: notApplied,
        created_at: '2026-11-24T12:00:00Z',
        updated_at: '2026-11-24T12:00:00Z',
      },
      {
        id: '60000000-0000-4000-8000-000000000002',
        company_id: '30000000-0000-4000-8000-000000000001',
        key: 'OCP-102',
        version: 1,
        proposal_type: 'temporary_specialist',
        state: 'review',
        title: 'Temporary Performance Tuning Specialist',
        capability_gap: 'Short-term PostgreSQL query optimization needed during Q4 launch window.',
        human_authorization_required: false,
        approval_id: '70000000-0000-4000-8000-000000000002',
        approval_status: 'pending',
        proposed_by_principal_id: null,
        payload: {},
        recorded_reviews: [],
        application: notApplied,
        created_at: '2026-11-25T08:00:00Z',
        updated_at: '2026-11-25T08:00:00Z',
      },
    ];

    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-test-2' })
      .on('get', '/api/v1/evolution/proposals', ({ query }) => ({
        data: proposalsStore.filter((item) => !query.get('state') || item.state === query.get('state')),
      }))
      .on('get', '/api/v1/evolution/capability_gaps', emptyGaps)
      .on('get', '/api/v1/evolution/performance', { data: [], meta: { agent_count: 0, data_origin: 'production', ranking: 'none' } })
      .on(
        'post',
        '/api/v1/evolution/proposals/{id}/transition',
        ({ params, body }) => {
          const payload = body as { to_state: LifecycleState };
          if (params.id === '60000000-0000-4000-8000-000000000002' && payload.to_state === 'pilot') {
            return problem(422, 'Organization change proposal rejected', {
              detail: "proposal requires an approved Governance::Approval before transitioning to 'pilot'",
            });
          }
          const found = proposalsStore.find((item) => item.id === params.id);
          if (!found) return problem(404, 'Not Found');
          const next: OrganizationChangeProposalRecord = { ...found, state: payload.to_state };
          proposalsStore = proposalsStore.map((item) => (item.id === params.id ? next : item));
          return { data: next };
        },
        { status: 200 },
      );

    const { user } = renderIntelligenceRoute('/evolution');

    expect(await screen.findByRole('heading', { level: 1, name: /Organization evolution/i })).toBeInTheDocument();
    expect(screen.getByText(/never auto-creating agents/i)).toBeInTheDocument();

    const subsidiaryCard = await screen.findByRole('article', { name: 'Establish Security Assurance Subsidiary' });
    expect(within(subsidiaryCard).getByText('OCP-101')).toBeInTheDocument();
    expect(within(subsidiaryCard).getByText('Human authorization required')).toBeInTheDocument();
    expect(within(subsidiaryCard).getByText('Approval: Pending')).toBeInTheDocument();
    expect(within(subsidiaryCard).getByText(/Sustained cross-subsidiary penetration testing/)).toBeInTheDocument();

    // Submit OCP-101 for review
    await user.click(within(subsidiaryCard).getByRole('button', { name: 'Submit for review' }));
    await waitFor(() => expect(api.calls('/api/v1/evolution/proposals/{id}/transition', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/evolution/proposals/{id}/transition', 'POST')[0]?.body).toEqual({
      to_state: 'review',
    });
    await waitFor(() => expect(within(subsidiaryCard).getByText('In review')).toBeInTheDocument());

    // Attempt transitioning OCP-102 to pilot without approval -> RFC 9457 error shown
    const specialistCard = screen.getByRole('article', { name: 'Temporary Performance Tuning Specialist' });
    await user.click(within(specialistCard).getByRole('button', { name: 'Start pilot' }));
    const alert = await within(specialistCard).findByRole('alert');
    expect(alert).toHaveTextContent('Organization change proposal rejected (HTTP 422)');
    expect(alert).toHaveTextContent(/requires an approved Governance::Approval/i);

    // Filter by state
    await user.selectOptions(screen.getByRole('combobox', { name: 'Lifecycle state' }), 'review');
    await waitFor(() => expect(api.calls('/api/v1/evolution/proposals').at(-1)?.query.get('state')).toBe('review'));
  });

  it('applies and reverts an authorized proposal, and shows work-derived gaps and unranked contributions', async () => {
    const api = installMockApi();
    const pilot: OrganizationChangeProposalRecord = {
      id: '60000000-0000-4000-8000-000000000003',
      company_id: '30000000-0000-4000-8000-000000000001',
      key: 'OCP-103',
      version: 1,
      proposal_type: 'temporary_specialist',
      state: 'pilot',
      title: 'Temporary QA reviewer',
      capability_gap: 'Independent verification of migrations',
      human_authorization_required: false,
      approval_id: '70000000-0000-4000-8000-000000000003',
      approval_status: 'approved',
      proposed_by_principal_id: null,
      payload: {},
      recorded_reviews: [],
      application: { ...notApplied, intervention_count: 2, impact: 'low' },
      created_at: '2026-11-25T08:00:00Z',
      updated_at: '2026-11-25T08:00:00Z',
    };
    let current = pilot;
    const applied: ProposalApplication = {
      ...pilot.application,
      status: 'applied',
      applied_at: '2026-11-29T09:00:00Z',
      applied_by: 'mgr',
      application_id: '80000000-0000-4000-8000-000000000001',
      change_event_count: 4,
      effects: [
        { op: 'create', subject_type: 'Workforce::Position', subject_key: 'software.qa.temp-reviewer', intervention_id: 'IV-1' },
        { op: 'create', subject_type: 'Workforce::Agent', subject_key: 'software.qa.temp-reviewer-agent', intervention_id: 'IV-2' },
      ],
    };
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-test-3' })
      .on('get', '/api/v1/evolution/proposals', () => ({ data: [current] }))
      .on(
        'post',
        '/api/v1/evolution/proposals/{id}/apply',
        () => {
          current = { ...current, application: applied };
          return { data: current };
        },
        { status: 200 },
      )
      .on(
        'post',
        '/api/v1/evolution/proposals/{id}/revert',
        ({ body }) => {
          current = {
            ...current,
            application: { ...applied, status: 'reverted', reverted_at: '2026-11-29T10:00:00Z', reverted_by: 'mgr', revert_reason: (body as { reason: string }).reason },
          };
          return { data: current };
        },
        { status: 200 },
      )
      .on('get', '/api/v1/evolution/capability_gaps', {
        data: [
          {
            id: 'software:data.science',
            capability: { key: 'data.science', name: null, registered: false },
            company: { id: '30000000-0000-4000-8000-000000000001', key: 'software', name: 'Software & Digital Systems' },
            kinds: ['unmatched'],
            signals: { open_work_orders: 1, work_orders: 1, failed_runs: 0, qa_rejections: 0, rework_requests: 0, staffed_agents_in_company: 0, span_days: 0 },
            owning_units: [],
            evidence: [{ kind: 'work_order', id: '40000000-0000-4000-8000-000000000009', work_order_key: 'WO-0009', summary: 'WO-0009: Train a churn model (draft)' }],
            ladder: [
              { step: 1, option: 'existing_agent', feasible: false, reason: 'No healthy agent with spare capacity is staffed for data.science', candidates: [], skills: [] },
              { step: 6, option: 'temporary_specialist', feasible: true, reason: '1 open Work Order(s) are bounded', candidates: [], skills: [] },
            ],
            recommendation: {
              step: 6,
              option: 'temporary_specialist',
              requires_proposal: true,
              proposal_type: 'temporary_specialist',
              requires_human_authorization: false,
              action: 'Draft a temporary specialist proposal for data.science in software; complete costs, risks and pilot before submitting.',
              proposal_draft: {
                proposal_type: 'temporary_specialist',
                title: 'Temporary specialist for data.science',
                problem: '1 open Work Order requires data.science.',
                capability_gap: 'data.science in software',
                human_authorization_required: false,
                evidence_refs: [],
                alternatives_evaluated: [],
                duplication_assessment: {},
                interventions: [{}, {}],
                open_questions: ['Estimate setup and monthly operating cost.'],
              },
            },
          },
        ],
        meta: emptyGaps.meta,
      })
      .on('get', '/api/v1/evolution/performance', {
        data: [{ agent: agentSummaries[3]!, performance: verifiedPerformance }],
        meta: { agent_count: 1, data_origin: 'production', ranking: 'none' },
      });

    const { user } = renderIntelligenceRoute('/evolution');

    const card = await screen.findByRole('article', { name: 'Temporary QA reviewer' });
    expect(within(card).getByText('Not applied')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Apply changes to the organization' }));
    await waitFor(() => expect(api.calls('/api/v1/evolution/proposals/{id}/apply', 'POST')).toHaveLength(1));
    expect(await within(card).findByText('Applied to the organization')).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'Recorded changes for OCP-103' })).toHaveTextContent('software.qa.temp-reviewer created');

    const revertButton = within(card).getByRole('button', { name: 'Revert changes' });
    expect(revertButton).toBeDisabled();
    await user.type(within(card).getByRole('textbox', { name: 'Reason for reverting' }), 'Pilot cancelled');
    await user.click(revertButton);
    await waitFor(() => expect(api.calls('/api/v1/evolution/proposals/{id}/revert', 'POST')[0]?.body).toEqual({ reason: 'Pilot cancelled' }));
    expect(await within(card).findByText('Reverted')).toBeInTheDocument();

    const gap = await screen.findByRole('article', { name: 'Gap data.science in Software & Digital Systems' });
    expect(within(gap).getByText('No staffed agent')).toBeInTheDocument();
    expect(within(gap).getByText(/Step 6: temporary specialist/)).toBeInTheDocument();
    expect(within(gap).getByRole('link', { name: 'WO-0009' })).toHaveAttribute('href', '/work-orders/WO-0009');
    expect(within(gap).getByText(/Draft prepared with 2 intervention/)).toBeInTheDocument();

    const table = await screen.findByRole('table', { name: 'Verified contributions by agent' });
    const row = within(table).getByRole('link', { name: agentSummaries[3]!.display_name }).closest('tr')!;
    expect(row).toHaveTextContent('67% / 67%');
    expect(row).toHaveTextContent('0.84 USD actual · 0.3 USD estimated');
    expect(screen.getByText('Agents with recorded runs, listed by handle — not ranked.')).toBeInTheDocument();
  });

  it('shows the read-only anti-sprawl report with its findings and how inputs were measured', async () => {
    const api = installMockApi();
    const software = { key: 'software', name: 'Software & Digital Systems', short_name: 'Software', kind: 'subsidiary' as const, color: null };
    api
      .on('get', '/api/v1/evolution/proposals', { data: [] })
      .on('get', '/api/v1/evolution/capability_gaps', emptyGaps)
      .on('get', '/api/v1/evolution/performance', { data: [], meta: { agent_count: 0, data_origin: 'production', ranking: 'none' } })
      .on('get', '/api/v1/evolution/sprawl_report', {
        data: {
          enterprise_id: '00000000-0000-4000-8000-000000000001',
          captured_at: '2026-12-10T12:00:00Z',
          findings: [
            {
              type: 'expired_temporary_team', severity: 'high', company: software, affected_ids: ['00000000-0000-4000-8000-0000000000e1'],
              detail: 'Temporary team "Release taskforce" (00000000-0000-4000-8000-0000000000e1) expired at 2026-12-09T12:00:00Z and has not been retired',
              recommended_action: 'dissolve_team', metrics: { expires_at: '2026-12-09T12:00:00Z', member_count: 0 },
            },
          ],
          summary: {
            total_findings: 1, active_agent_count: 4, average_utilization: 0.0333,
            counts_by_type: { duplicate_capability: 0, overlapping_role: 0, underutilized_agent: 0, expired_temporary_team: 1, excessive_management_layers: 0 },
          },
          thresholds: { underutilization_threshold: 0.25, role_overlap_threshold: 0.7, max_management_layers: 3, duplicate_capability_utilization_cap: 0.6 },
          window_days: 30,
          inputs: { utilization: 'Share of the last 30 UTC days with at least one agent run started by the agent; no run is 0.' },
        },
      });

    renderIntelligenceRoute('/evolution');
    const findings = await screen.findByRole('list', { name: 'Sprawl findings' });
    expect(within(findings).getByText(/Temporary team "Release taskforce"/)).toBeInTheDocument();
    expect(within(findings).getByText('Suggested review: dissolve the team')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Findings by type' })).toHaveTextContent('1 Expired temporary team');
    expect(screen.getByText(/average utilization 0.03/)).toBeInTheDocument();
    expect(screen.getByText(/agent run started by the agent/)).toBeInTheDocument();
    expect(api.calls('/api/v1/evolution/sprawl_report', 'POST')).toHaveLength(0);
  });
});

describe('FinopsPage', () => {
  it('separates actual, estimated, allocated_subscription, and unknown provenances and shows excluded internal chargebacks', async () => {
    const api = installMockApi();
    const summaryFixture: FinopsSummary = {
      event_count: 9,
      internal_chargeback_excluded_count: 4,
      by_measurement: {
        actual: [
          { kind: 'model_inference_cost', unit: 'usd', currency: 'USD', event_count: 3, total: '18.75' },
        ],
        estimated: [
          { kind: 'retrieval_embedding_cost', unit: 'usd', currency: 'USD', event_count: 2, total: '2.40' },
        ],
        allocated_subscription: [
          { kind: 'byor_seat_quota', unit: 'credits', currency: null, event_count: 2, total: '150' },
        ],
        unknown: [
          { kind: 'cli_session_usage', unit: 'usd', currency: 'USD', event_count: 2, total: null },
        ],
      },
      by_phase: {
        execution: {
          actual: [{ kind: 'model_inference_cost', unit: 'usd', currency: 'USD', event_count: 3, total: '18.75' }],
          unknown: [{ kind: 'cli_session_usage', unit: 'usd', currency: 'USD', event_count: 2, total: null }],
        },
        retrieval: {
          estimated: [{ kind: 'retrieval_embedding_cost', unit: 'usd', currency: 'USD', event_count: 2, total: '2.40' }],
        },
        validation: {
          allocated_subscription: [{ kind: 'byor_seat_quota', unit: 'credits', currency: null, event_count: 2, total: '150' }],
        },
      },
      by_org_unit: [],
      by_agent: [],
    };

    const emptySummary: FinopsSummary = {
      event_count: 0,
      internal_chargeback_excluded_count: 2,
      by_measurement: { actual: [], estimated: [], allocated_subscription: [], unknown: [] },
      by_phase: {},
      by_org_unit: [],
      by_agent: [],
    };

    api
      .on('get', '/api/v1/companies', { data: companies })
      .on('get', '/api/v1/finops/summary', ({ query }) => ({
        data: query.get('company') === 'holding' ? emptySummary : summaryFixture,
      }));

    const { user } = renderIntelligenceRoute('/finops');

    expect(await screen.findByRole('heading', { level: 1, name: 'Costs & FinOps' })).toBeInTheDocument();

    // Explicit internal chargeback exclusion count
    const summaryStats = await screen.findByLabelText('FinOps ledger summary');
    expect(within(summaryStats).getByText('Internal chargebacks excluded').closest('div')).toHaveTextContent('4');
    expect(within(summaryStats).getByText('External usage events').closest('div')).toHaveTextContent('9');

    // 4 strictly separated Measurement Provenance panels
    const actualPanel = screen.getByRole('region', { name: 'Actual' });
    expect(within(actualPanel).getByText('Provider telemetry')).toBeInTheDocument();
    expect(within(actualPanel).getByText('18.75 USD')).toBeInTheDocument();
    expect(within(actualPanel).queryByText('2.40 USD')).not.toBeInTheDocument();

    const estimatedPanel = screen.getByRole('region', { name: 'Estimated' });
    expect(within(estimatedPanel).getByText('Rate-card estimates')).toBeInTheDocument();
    expect(within(estimatedPanel).getByText('2.40 USD')).toBeInTheDocument();
    expect(within(estimatedPanel).queryByText('18.75 USD')).not.toBeInTheDocument();

    const allocatedPanel = screen.getByRole('region', { name: 'Allocated Subscription' });
    expect(within(allocatedPanel).getByText('BYOR quota/subscription allocation')).toBeInTheDocument();
    expect(within(allocatedPanel).getByText('150 credits')).toBeInTheDocument();

    const unknownPanel = screen.getByRole('region', { name: 'Unknown' });
    expect(within(unknownPanel).getByText(/Unexposed telemetry/)).toBeInTheDocument();
    expect(within(unknownPanel).getByText('Unexposed (not reported)')).toBeInTheDocument();
    expect(within(unknownPanel).queryByText(/\$0|0 USD/)).not.toBeInTheDocument();

    // Cost by phase table includes all 6 canonical phases
    const phasePanel = screen.getByRole('region', { name: 'Cost by phase' });
    for (const phase of ['execution', 'retrieval', 'validation', 'learning', 'rework', 'storage']) {
      expect(within(phasePanel).getByText(phase)).toBeInTheDocument();
    }

    // Company filter transitions to honest empty state when event_count === 0
    await user.selectOptions(screen.getByRole('combobox', { name: 'Company scope' }), 'holding');
    await waitFor(() => expect(api.calls('/api/v1/finops/summary').at(-1)?.query.get('company')).toBe('holding'));
    expect(await screen.findByText('No external usage events recorded')).toBeInTheDocument();
    expect(screen.getByText(/2 internal chargeback events were excluded/)).toBeInTheDocument();
  });

  it('shows company budgets, budget alerts and cost by department and agent; admins append a budget version', async () => {
    const api = installMockApi();
    const software = { key: 'software', name: 'Software Co', short_name: 'Software', kind: 'subsidiary' as const, color: null };
    const holding = { key: 'holding', name: 'AEOS Holding', short_name: 'Holding', kind: 'holding' as const, color: null };
    const empty = { actual: [], estimated: [], allocated_subscription: [], unknown: [] };
    const statuses: CompanyBudgetStatus[] = [
      {
        company: software,
        budget: { id: '00000000-0000-4000-8000-0000000000b1', monthly_limit_usd: '100', reason: 'Plan', set_by_principal_id: '00000000-0000-4000-8000-0000000000a1', set_by_display_name: 'Morgan Lee', created_at: '2026-12-01T09:00:00Z' },
        month_start: '2026-12-01T00:00:00Z',
        monthly_limit_usd: '100',
        recorded_known_usd: '15',
        unknown_cost_run_count: 1,
        unknown_cost_charge_usd: '70',
        recorded_usd: '85',
        committed_usd: '10',
        open_request_count: 1,
        exposure_usd: '95',
        available_usd: '5',
        percent_used: '85',
        unbounded_reason: null,
      },
      {
        company: holding, budget: null, month_start: '2026-12-01T00:00:00Z', monthly_limit_usd: null, recorded_known_usd: '0',
        unknown_cost_run_count: 0, unknown_cost_charge_usd: '0', recorded_usd: '0', committed_usd: '0', open_request_count: 0,
        exposure_usd: '0', available_usd: null, percent_used: null, unbounded_reason: null,
      },
    ];
    const alerts: BudgetAlert[] = [
      {
        id: '00000000-0000-4000-8000-0000000000c1', kind: 'company_budget_threshold', company: software, threshold_percent: 80,
        period_start: '2026-12-01T00:00:00Z', limit_usd: '100', observed_usd: '85', work_order_key: null, agent_run_id: null, schedule: null,
        message: 'Software Co recorded 85.00 USD since 2026-12-01: 85% of its 100.00 USD monthly budget (80% threshold).',
        raised_at: '2026-12-10T12:00:00Z',
      },
    ];
    const summary: FinopsSummary = {
      event_count: 3,
      internal_chargeback_excluded_count: 0,
      by_measurement: { ...empty, actual: [{ kind: 'cost', unit: 'USD', currency: 'USD', event_count: 2, total: '15' }] },
      by_phase: {},
      by_org_unit: [
        { attribution: 'attributed', org_unit: { key: 'software.product', kind: 'department', name: 'Product' }, company: software, event_count: 2,
          by_measurement: { ...empty, actual: [{ kind: 'cost', unit: 'USD', currency: 'USD', event_count: 2, total: '15' }] } },
        { attribution: 'not_visible', org_unit: null, company: null, event_count: 1,
          by_measurement: { ...empty, unknown: [{ kind: 'cost', unit: 'USD', currency: 'USD', event_count: 1, total: null }] } },
      ],
      by_agent: [
        { attribution: 'unattributed', agent: null, event_count: 3, by_measurement: empty },
      ],
    };

    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-budget' })
      .on('get', '/api/v1/session', session)
      .on('get', '/api/v1/companies', { data: companies })
      .on('get', '/api/v1/finops/summary', { data: summary })
      .on('get', '/api/v1/finops/company_budgets', { data: statuses })
      .on('get', '/api/v1/finops/budget_alerts', { data: alerts })
      .on('post', '/api/v1/finops/company_budgets/{company_key}', ({ params }) => ({
        data: { ...statuses[0]!, company: params.company_key === 'holding' ? holding : software, history: [] },
      }));

    const { user } = renderIntelligenceRoute('/finops');

    const budgets = await screen.findByRole('table', { name: 'Company budgets' });
    const softwareRow = within(budgets).getByRole('row', { name: /Software Co/ });
    expect(softwareRow).toHaveTextContent('100.00 USD');
    expect(softwareRow).toHaveTextContent('incl. 70.00 USD for 1 run with unmeasured cost');
    expect(softwareRow).toHaveTextContent('80% reached');
    expect(within(budgets).getByRole('row', { name: /AEOS Holding/ })).toHaveTextContent('No budget');

    const alertList = await screen.findByRole('list', { name: 'Budget alerts' });
    expect(within(alertList).getByText(/85% of its 100.00 USD monthly budget/)).toBeInTheDocument();
    expect(within(alertList).getByText('Company budget 80%')).toBeInTheDocument();

    const departments = await screen.findByRole('table', { name: 'Cost by department' });
    expect(within(departments).getByText('Product')).toBeInTheDocument();
    expect(within(departments).getByText('Outside your access')).toBeInTheDocument();
    expect(within(departments).getByText('Unexposed (1 event)')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Cost by agent' })).getByText('Not attributed')).toBeInTheDocument();

    const form = screen.getByRole('form', { name: 'Set a company budget' });
    await user.type(within(form).getByLabelText(/Monthly budget/), '12.345');
    await user.type(within(form).getByLabelText('Reason'), 'Launch month');
    await user.click(within(form).getByRole('button', { name: 'Save budget' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(/at most two decimals/);
    expect(api.calls('/api/v1/finops/company_budgets/{company_key}', 'POST')).toHaveLength(0);

    await user.clear(within(form).getByLabelText(/Monthly budget/));
    await user.type(within(form).getByLabelText(/Monthly budget/), '250');
    await user.click(within(form).getByRole('button', { name: 'Save budget' }));
    expect(await within(form).findByRole('status')).toHaveTextContent('Budget for Software Co recorded.');
    const [post] = api.calls('/api/v1/finops/company_budgets/{company_key}', 'POST');
    expect(post?.params.company_key).toBe('software');
    expect(post?.body).toEqual({ monthly_limit_usd: '250', reason: 'Launch month' });
  });

  it('offers the budget form only to human enterprise admins', async () => {
    const api = installMockApi();
    api
      .on('get', '/api/v1/session', { ...session, grants: [{ role: 'company_manager', scope_type: 'company', scope_key: 'software' }] })
      .on('get', '/api/v1/companies', { data: companies })
      .on('get', '/api/v1/finops/summary', { data: { event_count: 0, internal_chargeback_excluded_count: 0, by_measurement: { actual: [], estimated: [], allocated_subscription: [], unknown: [] }, by_phase: {}, by_org_unit: [], by_agent: [] } })
      .on('get', '/api/v1/finops/budget_alerts', { data: [] })
      .on('get', '/api/v1/finops/company_budgets', {
        data: [{
          company: { key: 'software', name: 'Software Co', short_name: 'Software', kind: 'subsidiary', color: null }, budget: null,
          month_start: '2026-12-01T00:00:00Z', monthly_limit_usd: null, recorded_known_usd: '0', unknown_cost_run_count: 0,
          unknown_cost_charge_usd: '0', recorded_usd: '0', committed_usd: '0', open_request_count: 0, exposure_usd: '0',
          available_usd: null, percent_used: null, unbounded_reason: null,
        }],
      });

    renderIntelligenceRoute('/finops');
    expect(await screen.findByRole('table', { name: 'Company budgets' })).toBeInTheDocument();
    expect(await screen.findByText('No budget alerts')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Set a company budget' })).not.toBeInTheDocument();
  });
});

// TEST FIXTURE: an experiment-result.v1 document shaped like the harness output, labelled test_fixture.
function fixtureResult(): ResearchExperimentResult {
  const run = (sequence: number, condition: string, arm: 'no_memory' | 'consequence_aware', passed: boolean, failure: string | null = null): ResearchExperimentResult['runs'][number] => ({
    run_id: `90000000-0000-4000-8000-00000000000${sequence}`,
    sequence,
    task_id: sequence < 2 ? 'T2' : 'T4',
    condition,
    arm,
    seed: 11,
    repetition: 0,
    unit_id: 'stream-0',
    held_out: true,
    transfer: sequence >= 2,
    status: failure ? 'engineer_unsuccessful' : 'completed',
    failure,
    start_revision: null,
    head_revision: null,
    oracle: { evaluated: true, passed, regressions: passed ? 0 : 1, checks: [] },
    pipeline: { engineer_status: failure ? 'blocked' : 'completed', qa_verdict: failure ? null : 'accepted', regressions_detected: 0, changed_files: [], tool_calls: 2 },
    prediction: { made: !failure, file_targets: 2, file_precision: '1', file_recall: '1', consequence_recall: '0.5' },
    experience: {
      memory_mode: arm === 'no_memory' ? 'none' : 'consequence_aware',
      skip_reason: null,
      refs: arm === 'no_memory' ? [] : [{ kind: 'lesson', id: 'a', version: 1, digest: MANIFEST_DIGEST_1 }],
      source_task_ids: arm === 'no_memory' ? [] : ['T1', 'T3'],
      supplied_context_digest: MANIFEST_DIGEST_2,
      experience_tokens_estimated: 120,
    },
    usage: [{ kind: 'cost', amount: '0.12', unit: 'USD', measurement: 'estimated', phase: 'inference' }],
    wall_clock_seconds: '42.5',
    evaluation_seconds: '3.1',
    episode_digest: null,
    engineer_model_resolved: 'deterministic-local@0.1.0',
    started_at: null,
    ended_at: null,
  });
  const arm = (condition: string, armKey: 'no_memory' | 'consequence_aware', accepted: number): ResearchExperimentResult['analysis']['arms'][number] => ({
    condition,
    arm: armKey,
    runs_executed: 2,
    accepted,
    accepted_rate: String(accepted / 2),
    accepted_rate_ci95: accepted === 1 ? { lower: '0.012579', upper: '0.987421' } : { lower: '0.158114', upper: '1' },
    regression_runs: 2 - accepted,
    regression_rate: String((2 - accepted) / 2),
    retention_checks: 2,
    retention_checks_kept: 2,
    consequence_checks: 1,
    consequence_checks_passed: accepted > 1 ? 1 : 0,
    prediction_runs: 2,
    prediction_file_precision: '1',
    prediction_file_recall: '1',
    consequence_recall: '0.5',
    tokens: { input: 17084, cached_input: 133686, output: 5323, unknown_items: 0 },
    cost_usd: { actual: '0', estimated: '0.24', unknown_items: 0 },
    wall_clock_seconds: '85',
    evaluation_seconds: '6.2',
    learning_overhead: { experience_tokens_estimated: 240, corpus_cost_usd: null, distillation_cost_usd: '0' },
    lifecycle_cost_usd_lower_bound: '0.24',
    cost_per_accepted_task: accepted > 0 ? '0.24' : null,
  });
  return {
    schema: 'aeos.experiment-result/v1',
    experiment_id: 'EXP-CEB-002',
    manifest_version: 2,
    manifest_digest: MANIFEST_DIGEST_2,
    track: 'adaptive_agent',
    evaluation_mode: 'end_to_end_evolution',
    evidence_class: 'test_fixture',
    data_origin: 'research',
    recorded_at: '2026-11-25T16:00:00Z',
    runner: {
      harness: '@aeos/research',
      harness_version: '0.1.0',
      code_revision: 'c938150b1bcfb8bda0fefca6690373f9d7ffaeda',
      executor: 'deterministic_fixture',
      planning: 'dataset_fixed',
      command_isolation: 'host',
      model_requested: 'deterministic-local@0.1.0',
      models_resolved: ['deterministic-local@0.1.0'],
    },
    dataset: { name: 'ceb-ledger', version: '1.0.0', digest: MANIFEST_DIGEST_1 },
    summary: { runs_planned: 5, runs_executed: 4, runs_not_run: 1, runs_harness_error: 0, stop_reason: 'token_budget_exhausted', stop_detail: 'Used 1600 of 1500 tokens.' },
    runs: [
      run(0, 'no-memory', 'no_memory', false, 'Pipeline failed at stage "engineer": blocked before any change.'),
      run(1, 'consequence-aware', 'consequence_aware', true),
      run(2, 'no-memory', 'no_memory', true),
      run(3, 'consequence-aware', 'consequence_aware', true),
    ],
    analysis: {
      status: 'inconclusive',
      status_rationale: 'Primary comparison consequence-aware vs no-memory: Gain 0.5 over 1 paired unit: inconclusive.',
      primary_metric: 'oracle_accepted_rate',
      statistics: { independent_unit: 'stream', proportion_ci: 'clopper_pearson_95', paired_ci: 'paired_bootstrap_95', exact_test: 'mcnemar_exact_binomial', bootstrap_resamples: 10000, bootstrap_seed: 11 },
      arms: [arm('no-memory', 'no_memory', 1), arm('consequence-aware', 'consequence_aware', 2)],
      comparisons: [
        {
          treatment: 'consequence-aware',
          baseline: 'no-memory',
          paired_units: 1,
          experience_gain: '0.5',
          ci95: null,
          exact_test: { method: 'mcnemar_exact_binomial', treatment_only: 1, baseline_only: 0, p_value: '1' },
          transfer_units: 0,
          transfer_gain: null,
          transfer_ci95: null,
          negative_transfer_units: 0,
          negative_transfer_rate: '0',
          regression_rate_delta: '-0.5',
          incremental_cost_usd: '0',
          cost_per_additional_accepted_task: '0',
          status: 'inconclusive',
          rationale: 'Only 1 paired independent unit: observation only.',
        },
      ],
    },
    limitations: ['TEST FIXTURE: produced by the deterministic test double to exercise the harness; these numbers are not findings.'],
    seal: { algorithm: 'sha256-canonical-json', digest: MANIFEST_DIGEST_2 },
  };
}

describe('ResearchPage', () => {
  it('renders AEOS-CEB tracks, separated evaluation modes, locked manifests, recorded results with labels and exports, and filters by track', async () => {
    const api = installMockApi();
    const experimentsFixture: ResearchExperimentRecord[] = [
      {
        id: '80000000-0000-4000-8000-000000000001',
        experiment_id: 'EXP-CEB-001',
        version: 1,
        track: 'model_capability',
        evaluation_mode: 'controlled_experience',
        status: 'locked',
        manifest_digest: MANIFEST_DIGEST_1,
        locked_at: '2026-11-24T10:00:00Z',
        manifest: {
          research_question: 'Pinned model baseline under a fixed verification harness',
          hypotheses: [{ id: 'H-1', statement: 'Model A improves acceptance rate under identical harness constraints.' }],
        },
        results: {},
        created_at: '2026-11-24T09:00:00Z',
        updated_at: '2026-11-24T10:00:00Z',
      },
      {
        id: '80000000-0000-4000-8000-000000000002',
        experiment_id: 'EXP-CEB-002',
        version: 2,
        track: 'adaptive_agent',
        evaluation_mode: 'end_to_end_evolution',
        status: 'completed',
        manifest_digest: MANIFEST_DIGEST_2,
        locked_at: '2026-11-25T11:00:00Z',
        manifest: {
          research_question: 'Adaptive agent retrieval and distillation across a task stream',
          hypotheses: [{ id: 'H-1', statement: 'Accumulated lessons reduce regressions over the stream.' }],
        },
        results: fixtureResult(),
        created_at: '2026-11-25T10:00:00Z',
        updated_at: '2026-11-25T16:00:00Z',
      },
    ];

    api.on('get', '/api/v1/research/experiments', ({ query }) => ({
      data: experimentsFixture.filter(
        (exp) =>
          (!query.get('track') || exp.track === query.get('track')) &&
          (!query.get('status') || exp.status === query.get('status')),
      ),
    }));

    const { user } = renderIntelligenceRoute('/research');

    expect(await screen.findByRole('heading', { level: 1, name: /Research observatory/i })).toBeInTheDocument();

    // Honest scientific integrity banner
    const integrity = screen.getByRole('note', { name: 'Scientific integrity notice' });
    expect(integrity).toHaveTextContent(/pinned models under a fixed harness/i);
    expect(integrity).toHaveTextContent(/system-level performance/i);
    expect(integrity).toHaveTextContent(/never a pure foundation-model ranking/i);
    expect(integrity).toHaveTextContent(/End-to-End Evolution is always reported separately from Controlled Experience Evaluation/i);
    expect(integrity).toHaveTextContent(/test fixtures are labelled and never findings/i);

    // Evaluation modes are rendered in separate sections
    expect(await screen.findByRole('heading', { level: 2, name: 'Controlled Experience Evaluation' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'End-to-End Evolution' })).toBeInTheDocument();

    // A locked manifest without results says so
    const exp1 = screen.getByRole('article', { name: 'Pinned model baseline under a fixed verification harness' });
    expect(within(exp1).getByText('EXP-CEB-001')).toBeInTheDocument();
    expect(within(exp1).getByText('Model Capability Track')).toBeInTheDocument();
    expect(within(exp1).getByText('sha256:112233445566…')).toBeInTheDocument();
    expect(within(exp1).getByText('Model A improves acceptance rate under identical harness constraints.')).toBeInTheDocument();
    expect(within(exp1).getByText('No evaluation results recorded yet.')).toBeInTheDocument();

    // A recorded result: fixture label, status, per-condition and comparison tables, raw runs, exports, limitations
    const exp2 = screen.getByRole('article', { name: 'Adaptive agent retrieval and distillation across a task stream' });
    expect(within(exp2).getByText('Adaptive Agent Track')).toBeInTheDocument();
    expect(within(exp2).getByText('Test fixture — not a finding')).toBeInTheDocument();
    expect(within(exp2).getByText('Analysis: inconclusive')).toBeInTheDocument();
    expect(within(exp2).getByText(/4 of 5 planned runs executed · 1 not run/)).toBeInTheDocument();
    const conditions = within(exp2).getByRole('table', { name: 'Conditions (hidden-oracle outcomes)' });
    expect(within(conditions).getByRole('rowheader', { name: /consequence-aware/ })).toBeInTheDocument();
    expect(within(conditions).getByText('0.5 [0.012579, 0.987421]')).toBeInTheDocument();
    const comparisons = within(exp2).getByRole('table', { name: 'Against the no-memory baseline' });
    expect(within(comparisons).getByText('1 (1 / 0)')).toBeInTheDocument();
    expect(within(comparisons).getByText('inconclusive')).toBeInTheDocument();
    const runs = within(exp2).getByRole('table', { name: 'Raw runs' });
    expect(within(runs).getAllByRole('row')).toHaveLength(5);
    expect(within(runs).getByText('Engineer unsuccessful')).toBeInTheDocument();
    const exportJson = within(exp2).getByRole('link', { name: 'Export result JSON' });
    expect(exportJson).toHaveAttribute('download', 'EXP-CEB-002-result.json');
    expect(decodeURIComponent(exportJson.getAttribute('href') ?? '')).toContain('"evidence_class": "test_fixture"');
    const exportCsv = within(exp2).getByRole('link', { name: 'Export runs CSV' });
    expect(decodeURIComponent(exportCsv.getAttribute('href') ?? '')).toContain('sequence,task_id,condition,arm,status');
    expect(within(exp2).getByText(/these numbers are not findings/)).toBeInTheDocument();

    // Filter by AEOS-CEB Track
    await user.selectOptions(screen.getByRole('combobox', { name: 'AEOS-CEB Track' }), 'adaptive_agent');
    await waitFor(() => expect(api.calls('/api/v1/research/experiments').at(-1)?.query.get('track')).toBe('adaptive_agent'));
    expect(screen.queryByRole('article', { name: 'Pinned model baseline under a fixed verification harness' })).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Adaptive agent retrieval and distillation across a task stream' })).toBeInTheDocument();
  });
});
