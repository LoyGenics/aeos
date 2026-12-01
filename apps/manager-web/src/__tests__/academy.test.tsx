import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type { AcademyBrief, AcademyPracticeAssignment, AcademyStudyQueue, AcademyStudyQueueMeta } from '../api/types';
import { AcademyPage } from '../features/academy/AcademyPage';
import * as fx from '../test/fixtures';
import { installMockApi, problem } from '../test/mockApi';

const T1 = '2026-11-29T09:00:41Z';

const routes: RouteObject[] = [
  { path: '/academy', Component: AcademyPage },
  { path: '/technology-radar', Component: () => null },
  { path: '/experience', Component: () => null },
];

function renderPage(path = '/academy') {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router, user };
}

function brief(overrides: Partial<AcademyBrief> = {}): AcademyBrief {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
    company: fx.companyRefs.software,
    topic_key: 'advisory:GHSA-35jh-r3h4-6jhm',
    kind: 'security_advisory',
    title: 'GHSA-35jh-r3h4-6jhm (high) affects npm lodash 4.17.20',
    summary: 'The authorized advisory source osv reports GHSA-35jh-r3h4-6jhm (high) for npm lodash 4.17.20 as used in aeos; fixed in 4.17.21.',
    authority: 'data_only',
    generation_method: 'deterministic_template',
    version: 2,
    digest: 'd'.repeat(64),
    sources: [
      { kind: 'radar_advisory', id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', ref: 'GHSA-35jh-r3h4-6jhm for npm lodash@4.17.20', url: 'https://api.osv.dev/v1/query', digest: 'c'.repeat(64), observed_at: T1 },
      { kind: 'radar_entry', id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', ref: 'npm lodash 4.17.20 -> 4.17.21 (aeos)', url: 'https://registry.npmjs.org/lodash', digest: 'e'.repeat(64), observed_at: T1 },
    ],
    target_roles: [{ key: 'technical-lead', name: 'Technical Lead', basis: 'owner of STD-GEN-007, which applies to security_fix tasks' }],
    target_capabilities: [],
    priority: 51,
    priority_basis: 'highest expected value of an affected radar entry (lodash: 51)',
    freshness: 'fresh',
    evidence_observed_at: T1,
    generated_at: T1,
    retired_at: null,
    retired_reason: null,
    superseded_by_brief_id: null,
    created_at: T1,
    ...overrides,
  };
}

const lessonBrief = brief({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02',
  topic_key: 'lesson:billing-terms',
  kind: 'verified_lesson',
  title: 'Verified lesson: Clarify billing terms',
  summary: 'Lesson billing-terms v1 (L1, verified): 5/5 passing held-out cases, 0 regressions.',
  version: 1,
  sources: [{ kind: 'experience_lesson', id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03', ref: 'billing-terms@1', url: null, digest: 'f'.repeat(64), observed_at: T1 }],
  target_roles: [],
  target_capabilities: [{ key: 'software.product', name: 'Product', basis: 'lesson applicability lists capability software.product' }],
  priority: 50,
  priority_basis: 'verified lesson: fixed priority 50',
  evidence_observed_at: null,
});

const queues: AcademyStudyQueue[] = [
  {
    company: fx.companyRefs.software,
    role: { key: 'business-analyst', title: 'Business Analyst' },
    agents: [{ handle: 'software.product.business-analyst', display_name: 'Business Analyst' }],
    items: [
      {
        brief_id: lessonBrief.id,
        topic_key: lessonBrief.topic_key,
        kind: 'verified_lesson',
        title: lessonBrief.title,
        priority: 50,
        freshness: 'fresh',
        reasons: [
          { kind: 'role_target', detail: 'Covers capability software.product, owned by software.product where this role sits', gap_id: null },
          { kind: 'capability_gap', detail: 'Covers capability gap software:software.product (repeated_failure): Assign WO-1 to software.product.product-manager (software.product).', gap_id: 'software:software.product' },
        ],
      },
    ],
  },
  { company: fx.companyRefs.software, role: { key: 'qa-engineer', title: 'QA Engineer' }, agents: [], items: [] },
];

const meta: AcademyStudyQueueMeta = {
  generated_at: T1,
  capability_gaps_considered: 2,
  research_needed: [
    { gap_id: 'software:data.science', capability_key: 'data.science', company_key: 'software', roles: [], reason: 'No current brief covers data.science (unmatched); a verified lesson or radar finding on it would become one.' },
  ],
  rules: {},
};

describe('AI Academy page', () => {
  it('lists data-only briefs with their sources, targets and freshness, and study queues per role', async () => {
    const api = installMockApi();
    api
      .on('get', '/api/v1/session', fx.session)
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/academy/briefs', { data: [brief(), lessonBrief] })
      .on('get', '/api/v1/academy/briefs/{id}', {
        data: { ...brief(), document: {}, body_markdown: '# GHSA-35jh-r3h4-6jhm\n\n_Study material (authority: data_only)._', history: [] },
      })
      .on('get', '/api/v1/academy/study_queues', { data: queues, meta });

    const { user } = renderPage();
    const list = await screen.findByRole('list', { name: 'Learning briefs' });
    const advisory = within(list).getByRole('listitem', { name: brief().title });
    expect(within(advisory).getByText('Security advisory')).toBeInTheDocument();
    expect(within(advisory).getByText('Data only')).toBeInTheDocument();
    expect(within(advisory).getByText('Fresh')).toBeInTheDocument();
    expect(within(advisory).getByText(/Priority 51 \(highest expected value/)).toBeInTheDocument();
    expect(within(advisory).getAllByRole('link', { name: /source/ }).map((a) => a.getAttribute('href'))).toEqual([
      'https://api.osv.dev/v1/query',
      'https://registry.npmjs.org/lodash',
    ]);
    expect(within(advisory).getByText('Technical Lead')).toBeInTheDocument();
    expect(within(advisory).getByText(/owner of STD-GEN-007/)).toBeInTheDocument();

    await user.click(within(advisory).getByRole('button', { name: 'Read brief' }));
    expect(await within(advisory).findByLabelText(`Brief ${brief().topic_key}`)).toHaveTextContent(/authority: data_only/);

    const lesson = within(list).getByRole('listitem', { name: lessonBrief.title });
    expect(within(lesson).getByText('Product')).toBeInTheDocument();
    expect(within(lesson).queryByRole('link', { name: /source/ })).not.toBeInTheDocument();

    const analyst = await screen.findByRole('region', { name: 'Study queue for Business Analyst' });
    expect(within(analyst).getByText(lessonBrief.title)).toBeInTheDocument();
    expect(within(analyst).getByText('Capability gap')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Study queue for QA Engineer' })).not.toBeInTheDocument();
    const research = screen.getByRole('region', { name: 'Research needed' });
    expect(within(research).getByText('data.science')).toBeInTheDocument();
  });

  it('rebuilds a company\'s briefs and reports refused builds', async () => {
    const api = installMockApi();
    let allowed = true;
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-academy' })
      .on('get', '/api/v1/session', fx.session)
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/academy/briefs', { data: [] })
      .on('get', '/api/v1/academy/study_queues', { data: [], meta: { ...meta, research_needed: [] } })
      .on('post', '/api/v1/academy/briefs/build', () =>
        allowed
          ? { data: { company: fx.companyRefs.software, created: 3, superseded: 1, refreshed: 2, unchanged: 4, retired: 1, current: 10, topics: [] } }
          : problem(403, 'Forbidden', { detail: 'You may not rebuild briefs for this company.' }),
      );

    const { user } = renderPage('/academy?company=software');
    expect(await screen.findByText('No learning briefs yet')).toBeInTheDocument();
    expect(screen.getByText(/Every capability gap found is covered/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Rebuild briefs/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('3 new, 1 changed, 2 refreshed, 4 unchanged, 1 retired.');
    expect(api.calls('/api/v1/academy/briefs/build')[0]?.body).toEqual({ company_key: 'software' });

    allowed = false;
    await user.click(screen.getByRole('button', { name: /Rebuild briefs/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You may not rebuild briefs for this company.');
  });

  it('creates a budgeted draft for an active learner and reuses the request key after a failure', async () => {
    const api = installMockApi();
    const endpoint = '/api/v1/academy/briefs/{brief_id}/practice_assignments';
    const learner = fx.agents.productManager;
    const assignment: AcademyPracticeAssignment = {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc01', brief_id: lessonBrief.id, brief_version: lessonBrief.version, brief_digest: lessonBrief.digest,
      learner, created_at: T1,
      work_order: {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc02', key: 'WO-0042', title: 'Practice verifying totals', description: 'Check invoice totals in a sample file.',
        state: 'draft', parent_work_order_id: null, company: lessonBrief.company, requesting_company: null, requester_principal_id: fx.session.principal.id,
        responsible_org_unit: null, responsible_agent: learner, required_capabilities: [], risk_classification: 'low', data_classification: 'internal',
        retries_used: 0, rework_cycles_used: 0, delegation_depth: 0, deadline_at: null, deadline_overdue: false, created_at: T1, updated_at: T1,
      },
    };
    let attempts = 0;
    let assignments: AcademyPracticeAssignment[] = [];
    api
      .on('get', '/api/v1/session', fx.session)
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-academy' })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/academy/briefs', { data: [lessonBrief] })
      .on('get', '/api/v1/academy/study_queues', { data: [], meta })
      .on('get', '/api/v1/agents', fx.agentsPage(
        fx.agentSummaries.map((agent) => agent.id === fx.agents.softwareCeo.id ? { ...agent, status: 'suspended' } : agent),
      ))
      .on('get', endpoint, () => ({ data: assignments, meta: { page: 1, per_page: 50, total: assignments.length } }))
      .on('post', endpoint, () => {
        attempts += 1;
        if (attempts === 1) return problem(503, 'Service unavailable', { detail: 'Try the same request again.' });
        assignments = [assignment];
        return { data: assignment };
      });

    const { user } = renderPage();
    const briefCard = await screen.findByRole('listitem', { name: lessonBrief.title });
    await user.click(within(briefCard).getByRole('button', { name: 'Practice assignments' }));
    const form = await screen.findByRole('form', { name: 'Assign practice' });
    const learnerField = within(form).getByLabelText('Learner');
    expect(within(learnerField).queryByRole('option', { name: /Media CEO|Software CEO/ })).not.toBeInTheDocument();
    await user.selectOptions(learnerField, learner.handle);
    await user.type(within(form).getByLabelText('Exercise title'), 'Practice verifying totals');
    await user.type(within(form).getByLabelText('Learning objective'), 'Check invoice totals in a sample file.');
    await user.type(within(form).getByLabelText(/Acceptance criteria/), 'Report the subtotal.{enter}Report the tax.');
    await user.type(within(form).getByLabelText('Budget (USD)'), '1.25');
    await user.type(within(form).getByLabelText('Token limit'), '2500');
    await user.type(within(form).getByLabelText('Wall clock limit (minutes)'), '15');

    await user.click(within(form).getByRole('button', { name: 'Create practice draft' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Core API unavailable');
    await user.click(within(form).getByRole('button', { name: 'Create practice draft' }));
    expect(await within(form).findByRole('status')).toHaveTextContent('Draft WO-0042 created.');
    expect(await within(briefCard).findByRole('link', { name: 'WO-0042 Practice verifying totals' })).toHaveAttribute('href', '/work-orders/WO-0042');
    expect(api.calls('/api/v1/agents')[0]?.query.get('company')).toBe('software');
    const posts = api.calls(endpoint, 'POST');
    expect(posts).toHaveLength(2);
    expect(posts[0]?.params['brief_id']).toBe(lessonBrief.id);
    expect(posts[0]?.body).toEqual({
      agent_handle: learner.handle, title: 'Practice verifying totals', objective: 'Check invoice totals in a sample file.',
      acceptance_criteria: ['Report the subtotal.', 'Report the tax.'],
      budget: { limit: '1.25', token_limit: 2500, max_wall_clock_minutes: 15 },
      idempotency_key: expect.any(String),
    });
    expect(posts[1]?.body).toEqual(posts[0]?.body);
  });

  it('keeps assignment history available for retired versions and hides creation from a viewer', async () => {
    const api = installMockApi();
    const retired = brief({ freshness: 'retired', retired_at: T1, retired_reason: 'superseded' });
    const endpoint = '/api/v1/academy/briefs/{brief_id}/practice_assignments';
    api
      .on('get', '/api/v1/session', { ...fx.session, grants: [{ role: 'viewer', scope_type: 'company', scope_key: 'software' }] })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/academy/briefs', ({ query }) => ({ data: query.get('include_retired') === 'true' ? [lessonBrief, retired] : [lessonBrief] }))
      .on('get', '/api/v1/academy/study_queues', { data: [], meta })
      .on('get', endpoint, { data: [], meta: { page: 1, per_page: 50, total: 0 } });
    const { user } = renderPage();

    const fresh = await screen.findByRole('listitem', { name: lessonBrief.title });
    await user.click(within(fresh).getByRole('button', { name: 'Practice assignments' }));
    expect(await within(fresh).findByText('No practice assignments for this brief version.')).toBeInTheDocument();
    expect(within(fresh).queryByRole('form', { name: 'Assign practice' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Include retired versions' }));
    const archived = await screen.findByRole('listitem', { name: retired.title });
    await user.click(within(archived).getByRole('button', { name: 'Practice assignments' }));
    expect(await within(archived).findByText('No practice assignments for this brief version.')).toBeInTheDocument();
    expect(api.calls(endpoint, 'GET').map((call) => call.params['brief_id'])).toEqual([lessonBrief.id, retired.id]);
    expect(api.calls('/api/v1/agents')).toHaveLength(0);
  });

  it('keeps the rebuild control disabled until a company is chosen', async () => {
    const api = installMockApi();
    api
      .on('get', '/api/v1/session', fx.session)
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/academy/briefs', { data: [] })
      .on('get', '/api/v1/academy/study_queues', { data: [], meta: { ...meta, research_needed: [] } });
    renderPage();
    expect(await screen.findByRole('button', { name: /Rebuild briefs/ })).toBeDisabled();
  });
});
