import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NEEDS_YOU_NOTE } from '../features/needs-you/NeedsYouPage';
import { actionItem, actionItemsPage, agents } from '../test/fixtures';
import { problem } from '../test/mockApi';
import { installDefaultApi, renderApp } from '../test/renderApp';

const approval = actionItem({
  kind: 'work_order_approval',
  step: 'decide_approval',
  subject: { type: 'approval', id: '00000000-0000-4000-8000-0000000a0001', key: 'WO-0003' },
  evidence: [
    { kind: 'work_order', label: 'Work Order WO-0003', ref: 'WO-0003', api_path: '/api/v1/work_orders/WO-0003' },
    { kind: 'approval', label: 'Approvals of WO-0003', ref: 'WO-0003', api_path: '/api/v1/approvals?work_order_key=WO-0003' },
  ],
});

const ownLesson = actionItem({
  kind: 'lesson_verification',
  step: 'evaluate_lesson',
  subject: { type: 'lesson', id: '00000000-0000-4000-8000-0000000b0001', key: 'round-at-the-end' },
  title: 'Round once at the end',
  action: 'Record a held-out evaluation of version 1 on recorded episodes of other Work Orders, then verify it, or reject it (lesson page).',
  acceptance_rule:
    'Held-out evaluation: at least 1 admissible case, at least 80% (4 of 5) of cases passing independent verification, and zero regressions. Verification: a person who did not author the lesson (the verifier is not an author).',
  eligible_to_act: false,
  ineligibility_reason: 'you authored this lesson or a revision it inherits; an independent person must evaluate and verify it',
  blocker: 'it needs a structured recommendation (revise) before it can be verified',
  evidence: [
    { kind: 'lesson', label: 'Lesson round-at-the-end v1', ref: '00000000-0000-4000-8000-0000000b0001', api_path: '/api/v1/experience/lessons/00000000-0000-4000-8000-0000000b0001' },
    { kind: 'episode', label: 'Source episode 0190a1b2', ref: '0190a1b2-0000-7000-8000-000000000001', api_path: null },
  ],
});

const skill = actionItem({
  kind: 'skill_assessment',
  step: 'assess_skill',
  subject: { type: 'agent_skill', id: '00000000-0000-4000-8000-0000000c0001', key: 'impact-analysis' },
  title: 'impact-analysis for Business Analyst Agent',
  agent: agents.businessAnalyst,
  acceptance_rule:
    'Held-out assessment on decided Work Orders that the agent authored: at least 4 of 5 held-out cases pass (pass rate at least 80%) with zero regressions. The assessor must be a person who did not assign the practice, open the skill, or import or export its package.',
});

const practice = actionItem({
  kind: 'practice_decision',
  step: 'open_skill',
  subject: { type: 'practice_assignment', id: '00000000-0000-4000-8000-0000000d0001', key: 'WO-0007' },
  title: 'Practice sealed predictions',
  agent: agents.businessAnalyst,
});

const backend = actionItem({
  kind: 'backend_unblock',
  step: 'unblock_backend',
  subject: { type: 'execution_backend', id: '00000000-0000-4000-8000-0000000e0001', key: 'codex-cli' },
  title: 'Codex CLI',
  company: null,
  eligible_to_act: false,
  ineligibility_reason: 'registering an execution backend needs enterprise administration',
  evidence: [
    { kind: 'document', label: 'Provider verification matrix and exact unblock steps', ref: 'docs/PROVIDER_VERIFICATION.md', api_path: null },
    { kind: 'external_reference', label: 'codex --version', ref: 'codex --version', api_path: null },
  ],
});

describe('Needs you', () => {
  it('counts the steps this person can take in the navigation and links to the page', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/action_items', actionItemsPage([approval, ownLesson, skill]));
    const { user, router } = renderApp('/');

    const nav = await screen.findByRole('navigation', { name: 'Primary' });
    const link = await within(nav).findByRole('link', { name: /Needs you, 2 pending actions you can take/ });
    expect(link).toHaveAttribute('href', '/needs-you');
    expect(within(link).getByTestId('nav-count-needs-you')).toHaveTextContent('2');

    await user.click(link);
    expect(router.state.location.pathname).toBe('/needs-you');
    expect(await screen.findByRole('heading', { level: 1, name: 'Needs you' })).toBeInTheDocument();
    expect(screen.getByText(NEEDS_YOU_NOTE)).toBeInTheDocument();
  });

  it('groups items by kind with the rule, evidence, eligibility and a link to the page that performs the step', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/action_items', actionItemsPage([approval, ownLesson, skill, practice, backend]));
    renderApp('/needs-you');

    expect(await screen.findByText('5 pending steps · 3 you can act on')).toBeInTheDocument();
    const approvals = screen.getByRole('region', { name: 'Work Order approvals (1)' });
    const approvalCard = within(approvals).getByRole('article', { name: /WO-0003/ });
    expect(within(approvalCard).getByText('You can act')).toBeInTheDocument();
    expect(within(approvalCard).getByText(approval.acceptance_rule)).toBeInTheDocument();
    expect(within(approvalCard).getByRole('link', { name: 'Work Order WO-0003' })).toHaveAttribute('href', '/work-orders/WO-0003');
    expect(within(approvalCard).getByRole('link', { name: 'Decide on the Approvals page' })).toHaveAttribute('href', '/approvals');

    const lessons = screen.getByRole('region', { name: 'Lessons to evaluate and verify (1)' });
    const lessonCard = within(lessons).getByRole('article', { name: /round-at-the-end/ });
    expect(within(lessonCard).getByText('Not eligible')).toBeInTheDocument();
    expect(within(lessonCard).getByText(ownLesson.ineligibility_reason!)).toBeInTheDocument();
    expect(within(lessonCard).getByText(/at least 80% \(4 of 5\)/)).toBeInTheDocument();
    expect(within(lessonCard).getByText(`Blocked: ${ownLesson.blocker!}`)).toBeInTheDocument();
    // An episode has no page of its own: shown as text, not a link.
    expect(within(lessonCard).getByText('Source episode 0190a1b2')).not.toHaveAttribute('href');
    expect(within(lessonCard).getByRole('link', { name: /View: evaluate on the lesson page/ })).toHaveAttribute(
      'href',
      '/experience/lessons/00000000-0000-4000-8000-0000000b0001',
    );

    const skills = screen.getByRole('region', { name: 'Skills to assess (1)' });
    expect(within(skills).getByRole('link', { name: 'Assess on the agent page' })).toHaveAttribute(
      'href',
      `/agents/${agents.businessAnalyst.handle}?skill=00000000-0000-4000-8000-0000000c0001#verified-skills`,
    );
    const practices = screen.getByRole('region', { name: 'Academy practice decisions (1)' });
    expect(within(practices).getByRole('link', { name: 'Open a skill on the agent page' })).toHaveAttribute(
      'href',
      `/agents/${agents.businessAnalyst.handle}?practice=WO-0007#verified-skills`,
    );
    const backends = screen.getByRole('region', { name: 'Blocked execution backends (1)' });
    expect(within(backends).getByText('Enterprise-wide')).toBeInTheDocument();
    expect(within(backends).getByText('codex --version')).toBeInTheDocument();
    expect(within(backends).getByRole('link', { name: /View: open ai connections/i })).toHaveAttribute('href', '/connections');
    expect(screen.queryByRole('region', { name: /Transfers to assess/ })).not.toBeInTheDocument();
  });

  it('filters to the steps this person can take and says how many of a kind are not shown', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/action_items', actionItemsPage([approval, ownLesson], { work_order_approval: 150 }));
    const { user } = renderApp('/needs-you');

    const approvals = await screen.findByRole('region', { name: 'Work Order approvals (150)' });
    expect(within(approvals).getByText(/Showing the 1 oldest of 150\./)).toBeInTheDocument();
    expect(screen.getByRole('article', { name: /round-at-the-end/ })).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Only steps I can act on' }));
    expect(screen.queryByRole('article', { name: /round-at-the-end/ })).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: /WO-0003/ })).toBeInTheDocument();
  });

  it('says honestly when nothing is waiting and shows no navigation count', async () => {
    installDefaultApi();
    renderApp('/needs-you');

    expect(await screen.findByText('Nothing is waiting for a person')).toBeInTheDocument();
    expect(screen.queryByTestId('nav-count-needs-you')).not.toBeInTheDocument();
  });

  it('reports a failure to load instead of an empty list', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/action_items', problem(503, 'Service Unavailable'));
    renderApp('/needs-you');

    expect(await screen.findByText('Core API unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Nothing is waiting for a person')).not.toBeInTheDocument();
  });
});
