import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type { ExperienceEpisodeRecord, ExperienceLesson, ExperienceLessonDetail, LessonStatus, SessionResponse } from '../api/types';
import { ExperiencePage } from '../features/experience/ExperiencePage';
import { LessonDetailPage } from '../features/experience/LessonDetailPage';
import { registryGoldenPaths, registrySkills, registryStandards, session as personSession } from '../test/fixtures';
import { installMockApi, problem, type MockApi } from '../test/mockApi';

const LESSON_ID = '70000000-0000-4000-8000-000000000001';
const COUNTERPART_ID = '70000000-0000-4000-8000-000000000002';
const CONTRADICTION_ID = '71000000-0000-4000-8000-000000000001';
const SOURCE_EPISODE = '72000000-0000-4000-8000-000000000001';
const SOURCE_WORK_ORDER = '73000000-0000-4000-8000-000000000001';
const D = (seed: string) => `sha256:${seed.repeat(64).slice(0, 64)}`;
const T = '2026-11-28T10:00:00Z';

const serviceSession: SessionResponse = {
  ...personSession,
  principal: { id: '74000000-0000-4000-8000-000000000001', kind: 'service', display_name: 'Workflow worker', email: null },
};

function episode(n: number, overrides: Partial<ExperienceEpisodeRecord> = {}): ExperienceEpisodeRecord {
  return {
    id: `72000000-0000-4000-8000-00000000000${n}`,
    episode_id: `75${n}00000-0000-4000-8000-000000000000`,
    version: 1,
    company_id: null,
    work_order_id: `73000000-0000-4000-8000-00000000000${n}`,
    data_origin: 'production',
    governing_risk: 'medium',
    outcome_status: 'accepted',
    visibility: 'company',
    classification: 'internal',
    digest: D(String(n)),
    recorded_at: T,
    data_rights: { retain_until: '2029-11-24', legal_hold: false, retention_expired: false, retention_expiry_recorded_at: null, reuse_consent_required: true, reuse_consent: false, consent_basis: null, consent_decided_by_principal_id: null, consent_decided_at: null },
    payload: {},
    ...overrides,
  };
}

const episodes: ExperienceEpisodeRecord[] = [
  episode(1, { work_order_id: SOURCE_WORK_ORDER }), // the source
  episode(2, { work_order_id: SOURCE_WORK_ORDER }), // same Work Order as the source
  episode(3),
  episode(4),
];

function lessonDetail(overrides: Partial<ExperienceLessonDetail> = {}): ExperienceLessonDetail {
  return {
    id: LESSON_ID,
    company_id: null,
    source_episode_id: SOURCE_EPISODE,
    key: 'shared-scope-parity',
    version: 3,
    digest: D('c3'),
    distillation_level: 'L1',
    status: 'verified',
    evidence_level: 'supported',
    data_origin: 'production',
    title: 'Parity tests before editing shared query scopes',
    mechanism: 'Parity tests catch silent scope drift between reports.',
    applicability: { technologies: ['rails'] },
    limitations: ['Rails API Work Orders only'],
    recommendation: { action: 'require', subject: 'parity tests before editing shared scopes' },
    evaluation_evidence: {},
    evaluation: null,
    promoted_registry_item_key: null,
    registry_ref: null,
    author_principal_id: '76000000-0000-4000-8000-000000000001',
    verified_by_principal_id: personSession.principal.id,
    verified_at: T,
    review_by: '2027-02-24T12:00:00Z',
    stale: false,
    source_classification: 'internal',
    evidence_retain_until: null,
    evidence_expired: false,
    open_contradiction_count: 1,
    created_at: '2026-11-26T09:00:00Z',
    updated_at: T,
    source_episode_ids: [SOURCE_EPISODE],
    versions: [
      { version: 1, distillation_level: 'L0', change_kind: 'created', rolled_back_to_version: null, registry_item_version_id: null, created_by_principal_id: null, digest: D('a1'), document: { schema: 'aeos.experience-lesson-version/v1', version: 1 }, created_at: '2026-11-26T09:00:00Z' },
      { version: 2, distillation_level: 'L1', change_kind: 'revised', rolled_back_to_version: null, registry_item_version_id: null, created_by_principal_id: personSession.principal.id, digest: D('b2'), document: { version: 2 }, created_at: '2026-11-27T09:00:00Z' },
      { version: 3, distillation_level: 'L1', change_kind: 'revised', rolled_back_to_version: null, registry_item_version_id: null, created_by_principal_id: null, digest: D('c3'), document: { version: 3 }, created_at: T },
    ],
    evaluations: [
      {
        id: '77000000-0000-4000-8000-000000000001',
        lesson_version: 2,
        lesson_digest: D('b2'),
        evaluator_principal_id: personSession.principal.id,
        passed: true,
        case_count: 5,
        passed_case_count: 4,
        regression_count: 0,
        applied_case_count: 1,
        outcome_problems: [],
        learning_cost: [
          { kind: 'input_tokens', unit: 'tokens', measurement: 'actual', amount: '1820', entries: 3 },
          { kind: 'cost', unit: 'USD', measurement: 'unknown', amount: null, entries: 1 },
        ],
        digest: D('e1'),
        evaluated_at: '2026-11-27T12:00:00Z',
        cases: [
          { episode_id: episodes[2]!.id, work_order_id: episodes[2]!.work_order_id!, result: 'pass', failure_codes: [], regression_count: 0, lesson_applied: true },
          { episode_id: episodes[3]!.id, work_order_id: episodes[3]!.work_order_id!, result: 'fail', failure_codes: ['case.criterion_failed'], regression_count: 0, lesson_applied: false },
        ],
      },
    ],
    events: [
      { id: '78000000-0000-4000-8000-000000000001', event_type: 'created', from_status: null, to_status: 'candidate', lesson_version: 1, actor_type: 'service', actor_principal_id: null, reason: null, data: {}, occurred_at: '2026-11-26T09:00:00Z' },
      { id: '78000000-0000-4000-8000-000000000002', event_type: 'transitioned', from_status: 'evaluated', to_status: 'verified', lesson_version: 2, actor_type: 'human', actor_principal_id: personSession.principal.id, reason: 'independent_verification_passed', data: {}, occurred_at: '2026-11-27T13:00:00Z' },
      { id: '78000000-0000-4000-8000-000000000003', event_type: 'revised', from_status: 'verified', to_status: 'candidate', lesson_version: 3, actor_type: 'human', actor_principal_id: null, reason: 'tighter scope', data: {}, occurred_at: T },
    ],
    contradictions: [
      { id: CONTRADICTION_ID, lesson_id: LESSON_ID, conflicting_lesson_id: COUNTERPART_ID, lesson_version: 3, status: 'open', resolution: null, note: null, resolved_by_principal_id: null, detected_at: T, resolved_at: null },
    ],
    outcomes: [
      { id: '79000000-0000-4000-8000-000000000001', pinned_version: 2, agent_run_id: '7a000000-0000-4000-8000-000000000001', episode_id: episodes[3]!.id, regressed: true, regression_count: 1, action: 'none', recorded_by_principal_id: null, observed_at: '2026-11-27T18:00:00Z', pinned_digest: null, attribution: {} },
    ],
    ...overrides,
  };
}

function summaryOf(detail: ExperienceLessonDetail): ExperienceLesson {
  const { source_episode_ids: _s, versions: _v, evaluations: _e, events: _ev, contradictions: _c, outcomes: _o, ...summary } = detail;
  return summary;
}

const counterpart: ExperienceLesson = {
  ...summaryOf(lessonDetail()),
  id: COUNTERPART_ID,
  key: 'avoid-shared-scope-tests',
  title: 'Avoid parity tests on shared scopes',
  open_contradiction_count: 1,
};

/** In-memory lesson store behind the lesson endpoints; mutations update it like core-api would. */
function installLessonApi(initial: ExperienceLessonDetail, options: { session?: SessionResponse } = {}) {
  const api: MockApi = installMockApi();
  let lesson = initial;
  const apply = (changes: Partial<ExperienceLessonDetail>) => {
    lesson = { ...lesson, ...changes };
    return { data: summaryOf(lesson) };
  };
  api
    .on('get', '/api/v1/csrf', { csrf_token: 'csrf-lessons' })
    .on('get', '/api/v1/session', options.session ?? personSession)
    .on('get', '/api/v1/experience/lessons/{id}', ({ params }) => (params.id === lesson.id ? { data: lesson } : problem(404, 'Not Found')))
    .on('get', '/api/v1/experience/lessons', () => ({ data: [summaryOf(lesson), counterpart] }))
    .on('get', '/api/v1/experience/episodes', ({ query }) => ({ data: episodes.filter((e) => !query.get('data_origin') || e.data_origin === query.get('data_origin')) }))
    .on('get', '/api/v1/registry/standards', { data: registryStandards })
    .on('get', '/api/v1/registry/skills', { data: registrySkills })
    .on('get', '/api/v1/registry/golden_paths', { data: registryGoldenPaths })
    .on(
      'post',
      '/api/v1/experience/lessons/{id}/transition',
      ({ body }) => {
        const payload = body as { to_status: LessonStatus };
        if (payload.to_status === 'verified') {
          return problem(422, 'Experience lesson operation rejected', {
            detail: 'verification rejected: the verifier wrote this lesson or took part in its evidence',
            errors: { problems: ['verification.not_independent'] },
          });
        }
        return apply({ status: payload.to_status });
      },
      { status: 200 },
    )
    .on('post', '/api/v1/experience/lessons/{id}/revise', () => apply({ version: lesson.version + 1, status: 'candidate' }), { status: 200 })
    .on(
      'post',
      '/api/v1/experience/lessons/{id}/rollback',
      () =>
        problem(422, 'Experience lesson operation rejected', {
          detail: 'rollback rejected: the lesson author cannot roll back their own lesson',
          errors: { problems: ['rollback.is_author'] },
        }),
    )
    .on(
      'post',
      '/api/v1/experience/lessons/{id}/contradictions/{contradiction_id}/resolve',
      ({ params, body }) => {
        const contradiction = lesson.contradictions.find((c) => c.id === params.contradiction_id)!;
        const resolved = { ...contradiction, status: 'resolved' as const, resolution: 'not_conflicting' as const, note: (body as { note: string }).note, resolved_by_principal_id: personSession.principal.id, resolved_at: T };
        lesson = { ...lesson, contradictions: [resolved], open_contradiction_count: 0 };
        return { data: resolved };
      },
      { status: 200 },
    );
  return api;
}

function renderLessons(path: string) {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const router = createMemoryRouter(
    [
      { path: '/experience', Component: ExperiencePage },
      { path: '/experience/lessons/:lessonId', Component: LessonDetailPage },
    ],
    { initialEntries: [path] },
  );
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { user, router };
}

const lessonPath = `/experience/lessons/${LESSON_ID}`;

describe('Lesson management', () => {
  it('opens from the lesson list and shows versions, digests, sources, evaluations, outcomes and contradictions', async () => {
    installLessonApi(lessonDetail()).on('get', '/api/v1/experience/episodes', { data: episodes });
    const { user, router } = renderLessons('/experience');

    await user.click(await screen.findByRole('tab', { name: 'Distilled Lessons (VED L0–L3)' }));
    await user.click(await screen.findByRole('link', { name: 'Manage lesson shared-scope-parity' }));
    expect(router.state.location.pathname).toBe(lessonPath);
    expect(await screen.findByRole('heading', { level: 1, name: 'Parity tests before editing shared query scopes' })).toBeInTheDocument();

    const versions = screen.getByRole('table', { name: 'Version history' });
    const rows = within(versions).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell')[0]!.textContent)).toEqual(['v3 Current', 'v2 ', 'v1 ']);
    expect(within(versions).getByRole('button', { name: `Copy digest of v2` })).toBeInTheDocument();
    expect(within(versions).getByText('sha256:a1a1a1a1a1a1…')).toBeInTheDocument();

    const facts = screen.getByRole('complementary', { name: 'Lesson facts' });
    expect(within(facts).getByRole('button', { name: 'Copy digest of shared-scope-parity v3' })).toBeInTheDocument();
    expect(within(facts).getByText(/You · /)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Source episodes' })).toHaveTextContent(SOURCE_EPISODE.slice(0, 18));

    const evaluation = screen.getByRole('article', { name: /^Evaluation of v2 on/ });
    expect(within(evaluation).getByText('Passed')).toBeInTheDocument();
    expect(within(evaluation).getByText('4 of 5')).toBeInTheDocument();
    const cases = within(evaluation).getByRole('table', { name: 'Cases of evaluation of v2' });
    expect(within(cases).getAllByRole('row')).toHaveLength(3);
    expect(within(cases).getByText('case.criterion_failed')).toBeInTheDocument();
    const cost = within(evaluation).getByRole('table', { name: 'Learning cost of evaluation of v2' });
    expect(within(cost).getByText('1820')).toBeInTheDocument();
    expect(within(cost).getByText('Unknown (not reported)')).toBeInTheDocument();

    const outcomes = screen.getByRole('table', { name: 'Outcomes' });
    expect(within(outcomes).getByText('Yes (1)')).toBeInTheDocument();
    expect(within(outcomes).getByText('v2')).toBeInTheDocument();

    const contradiction = screen.getByRole('listitem', { name: 'Contradiction with avoid-shared-scope-tests' });
    expect(within(contradiction).getByRole('link', { name: 'avoid-shared-scope-tests' })).toHaveAttribute('href', `/experience/lessons/${COUNTERPART_ID}`);
    expect(within(contradiction).getByText('Open')).toBeInTheDocument();

    const events = screen.getByRole('table', { name: 'Lifecycle events' });
    expect(within(events).getByText('Evaluated → Verified')).toBeInTheDocument();
    expect(within(events).getByText('tighter scope')).toBeInTheDocument();
  });

  it('records a held-out evaluation from recorded episodes of other Work Orders and shows a verification refusal verbatim', async () => {
    const api = installLessonApi(lessonDetail({ status: 'evaluated' }));
    const { user } = renderLessons(lessonPath);

    const form = await screen.findByRole('form', { name: 'Held-out evaluation' });
    const boxes = await within(form).findAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    expect(within(form).queryByText(/75100000/)).not.toBeInTheDocument();
    expect(within(form).getByText(/2 episodes are not offered/)).toBeInTheDocument();
    const submit = within(form).getByRole('button', { name: 'Record held-out evaluation' });
    expect(submit).toBeDisabled();
    await user.click(within(form).getByRole('checkbox', { name: /75300000/ }));
    await user.click(within(form).getByRole('checkbox', { name: /75400000/ }));
    await user.click(submit);
    await waitFor(() => expect(api.calls('/api/v1/experience/lessons/{id}/transition', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/experience/lessons/{id}/transition', 'POST')[0]?.body).toEqual({
      to_status: 'evaluated',
      held_out_episode_ids: [episodes[2]!.id, episodes[3]!.id],
    });

    const verification = await screen.findByRole('form', { name: 'Verification' });
    await user.click(within(verification).getByRole('button', { name: 'Verify' }));
    const alert = await within(verification).findByRole('alert', { name: 'Verification refused' });
    expect(alert).toHaveTextContent('Experience lesson operation rejected (HTTP 422)');
    expect(alert).toHaveTextContent('verification rejected: the verifier wrote this lesson or took part in its evidence');
    expect(alert).toHaveTextContent('verification.not_independent');
  });

  it('promotes through a released version picked from the Standards registry', async () => {
    const api = installLessonApi(lessonDetail());
    const { user } = renderLessons(lessonPath);

    const form = await screen.findByRole('form', { name: 'Promotion' });
    const promote = within(form).getByRole('button', { name: 'Promote to L2' });
    expect(promote).toBeDisabled();
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Registry item type' }), 'golden_path');
    expect(within(form).getByRole('combobox', { name: 'Target level' })).toHaveValue('L3');
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Registry item type' }), 'skill');
    await user.selectOptions(await within(form).findByRole('combobox', { name: 'Registry item' }), 'requirements-analysis');
    const version = within(form).getByRole('combobox', { name: 'Released version' });
    expect(within(version).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['', '0.2.0', '0.1.0']);
    expect(version).toHaveValue('0.2.0');
    await user.selectOptions(version, '0.1.0');
    const skillVersion = registrySkills[1]!.versions[1]!;
    expect(within(form).getByText(`Version digest`)).toHaveTextContent(skillVersion.digest.slice(0, 19));
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Target level' }), 'L2');
    await user.type(within(form).getByRole('textbox', { name: 'Promotion reason (optional)' }), 'Procedure released as a skill');
    await user.click(within(form).getByRole('button', { name: 'Promote to L2' }));

    await waitFor(() => expect(api.calls('/api/v1/experience/lessons/{id}/transition', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/experience/lessons/{id}/transition', 'POST')[0]?.body).toEqual({
      to_status: 'promoted',
      registry_ref: { item_type: 'skill', key: 'requirements-analysis', version: '0.1.0', digest: skillVersion.digest },
      target_level: 'L2',
      reason: 'Procedure released as a skill',
    });
    expect(await screen.findByText('Promoted', { selector: 'span' })).toBeInTheDocument();
  });

  it('revises, rolls back, changes status and resolves a contradiction, showing refusals verbatim', async () => {
    const api = installLessonApi(lessonDetail({ status: 'verified' }));
    const { user } = renderLessons(lessonPath);

    // Roll back: only versions that were verified (with a passed evaluation) or promoted are offered.
    const rollback = await screen.findByRole('form', { name: 'Rollback' });
    const target = within(rollback).getByRole('combobox', { name: 'Version to restore' });
    expect(within(target).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['2']);
    const rollBack = within(rollback).getByRole('button', { name: 'Roll back to v2' });
    expect(rollBack).toBeDisabled();
    await user.type(within(rollback).getByRole('textbox', { name: 'Rollback reason' }), 'v3 regressed in production');
    await user.click(rollBack);
    await waitFor(() => expect(api.calls('/api/v1/experience/lessons/{id}/rollback', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/experience/lessons/{id}/rollback', 'POST')[0]?.body).toEqual({ to_version: 2, reason: 'v3 regressed in production' });
    const refused = await within(rollback).findByRole('alert', { name: 'Rollback refused' });
    expect(refused).toHaveTextContent('rollback rejected: the lesson author cannot roll back their own lesson');
    expect(refused).toHaveTextContent('rollback.is_author');

    // Resolve the contradiction with a note.
    const resolve = screen.getByRole('form', { name: 'Resolve contradiction with avoid-shared-scope-tests' });
    expect(within(resolve).getByRole('button', { name: 'Resolve as not conflicting' })).toBeDisabled();
    await user.type(within(resolve).getByRole('textbox', { name: 'Why these lessons do not conflict' }), 'Different scopes: reports vs exports.');
    await user.click(within(resolve).getByRole('button', { name: 'Resolve as not conflicting' }));
    await waitFor(() => expect(api.calls('/api/v1/experience/lessons/{id}/contradictions/{contradiction_id}/resolve', 'POST')).toHaveLength(1));
    const resolveCall = api.calls('/api/v1/experience/lessons/{id}/contradictions/{contradiction_id}/resolve', 'POST')[0]!;
    expect(resolveCall.params).toEqual({ id: LESSON_ID, contradiction_id: CONTRADICTION_ID });
    expect(resolveCall.body).toEqual({ note: 'Different scopes: reports vs exports.' });
    expect(await screen.findByText('Note: Different scopes: reports vs exports.')).toBeInTheDocument();

    // Revise: only changed fields are sent; an unchanged form sends nothing.
    const revision = screen.getByRole('form', { name: 'Revision' });
    await user.click(within(revision).getByRole('button', { name: 'Append revision' }));
    expect(within(revision).getByRole('status')).toHaveTextContent('Change at least one field to append a revision.');
    expect(api.calls('/api/v1/experience/lessons/{id}/revise', 'POST')).toHaveLength(0);
    const title = within(revision).getByRole('textbox', { name: 'Revised title' });
    await user.clear(title);
    await user.type(title, 'Parity tests before editing any shared scope');
    await user.selectOptions(within(revision).getByRole('combobox', { name: 'Revised recommendation' }), 'prefer');
    await user.type(within(revision).getByRole('textbox', { name: 'Revision reason (optional)' }), 'broader wording');
    await user.click(within(revision).getByRole('button', { name: 'Append revision' }));
    await waitFor(() => expect(api.calls('/api/v1/experience/lessons/{id}/revise', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/experience/lessons/{id}/revise', 'POST')[0]?.body).toEqual({
      title: 'Parity tests before editing any shared scope',
      recommendation: { action: 'prefer', subject: 'parity tests before editing shared scopes' },
      reason: 'broader wording',
    });

    // After the revision the lesson is a candidate again: reject/deprecate/retire are offered with a reason.
    const status = await screen.findByRole('form', { name: 'Status changes' });
    await waitFor(() => expect(within(status).getByRole('button', { name: 'Reject' })).toBeInTheDocument());
    await user.type(within(status).getByRole('textbox', { name: 'Reason (recorded with the change)' }), 'superseded by a registry skill');
    await user.click(within(status).getByRole('button', { name: 'Deprecate' }));
    await waitFor(() => expect(api.calls('/api/v1/experience/lessons/{id}/transition', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/experience/lessons/{id}/transition', 'POST')[0]?.body).toEqual({
      to_status: 'deprecated',
      reason: 'superseded by a registry skill',
    });
  });

  it('offers person-only decisions only to people', async () => {
    installLessonApi(lessonDetail({ status: 'evaluated' }), { session: serviceSession });
    renderLessons(lessonPath);

    expect(await screen.findByText(/Verification, promotion, rollback and contradiction resolution are offered only to people/)).toHaveAttribute('role', 'status');
    expect(screen.getByRole('form', { name: 'Held-out evaluation' })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Status changes' })).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Verification' })).not.toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Promotion' })).not.toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Rollback' })).not.toBeInTheDocument();
    expect(screen.queryByRole('form', { name: /Resolve contradiction/ })).not.toBeInTheDocument();
  });

  it('shows a lesson past its review date as stale before the sweep records the status (ADR-0031)', async () => {
    installLessonApi(lessonDetail({ status: 'verified', stale: true, review_by: '2026-11-01T00:00:00Z' }));
    renderLessons(lessonPath);

    const facts = await screen.findByRole('complementary', { name: 'Lesson facts' });
    expect(within(facts).getByText(/stale: not supplied to agents until re-verified/)).toBeInTheDocument();
    expect(screen.getAllByText('Stale (review due)').length).toBeGreaterThan(0);
  });

  it('offers a fresh held-out evaluation for a lesson the sweep marked stale', async () => {
    installLessonApi(lessonDetail({ status: 'stale', stale: true }));
    renderLessons(lessonPath);
    expect(await screen.findByRole('form', { name: 'Held-out evaluation' })).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Verification' })).not.toBeInTheDocument();
  });

  it('shows a 404 for a lesson the principal cannot see', async () => {
    installLessonApi(lessonDetail());
    renderLessons('/experience/lessons/70000000-0000-4000-8000-0000000000ff');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
