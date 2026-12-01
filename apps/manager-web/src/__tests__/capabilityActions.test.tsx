import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AgentCapabilityProfile, AgentSkill, CapabilityTransferDetail } from '../api/types';
import { INDEPENDENCE } from '../features/agents/CapabilityActions';
import { actionItem, actionItemsPage, agents, companyRefs, session, verifiedCapabilityProfile } from '../test/fixtures';
import { installDefaultApi, renderApp } from '../test/renderApp';

const HANDLE = 'software.product-requirements.business-analyst';
const [verifiedSkill, candidateSkill] = verifiedCapabilityProfile.skills as [AgentSkill, AgentSkill];
const TRANSFER_ID = '00000000-0000-4000-8000-0000000f0001';

function form(name: string) {
  return screen.findByRole('form', { name });
}

function skillDetail(skill: AgentSkill) {
  return { ...skill, events: [], evidence: [], assessments: [] };
}

const transferredProfile: AgentCapabilityProfile = {
  ...verifiedCapabilityProfile,
  skills: [{ ...candidateSkill, transfer_id: TRANSFER_ID }],
};

const transfer: CapabilityTransferDetail = {
  id: TRANSFER_ID,
  status: 'pending_assessment',
  package: { id: '00000000-0000-4000-8000-0000000f0002', digest: `sha256:${'ef'.repeat(32)}`, origin: 'exported', scope: 'enterprise', skill_key: 'software.qa' },
  recipient_agent: agents.businessAnalyst,
  recipient_company: companyRefs.software,
  recipient_skill_id: candidateSkill.id,
  recipient_skill_status: 'candidate',
  source_kind: 'same_enterprise',
  source_company: companyRefs.media,
  scope: 'enterprise',
  compatibility: { compatible: true, recipient_environment: null, differences: [] },
  negative_transfer: false,
  compatibility_class: 'same_technology',
  negative_transfer_detected_at: null,
  negative_transfer_finding: null,
  quarantine_recommended: false,
  cost: { source_practice: 'unknown', recipient_assessment: 'unknown' },
  imported_by_principal_id: '00000000-0000-4000-8000-0000000f0003',
  decided_at: null,
  regressed_at: null,
  quarantined: false,
  quarantined_at: null,
  quarantine_reason: null,
  rolled_back_at: null,
  created_at: '2026-11-20T09:30:00Z',
  lessons: [],
  recipient_context: { authority: 'data_only', required_standards: {}, dependencies: {}, withheld: [] },
  evaluation_suite: {},
  assessments: [],
};

describe('capability steps on the agent page', () => {
  it('disables a held-out assessment for a person who is not independent and states the rule', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/agents/{handle}/capability_profile', { data: verifiedCapabilityProfile });
    api.on(
      'get',
      '/api/v1/action_items',
      actionItemsPage([
        actionItem({
          kind: 'skill_assessment',
          step: 'assess_skill',
          subject: { type: 'agent_skill', id: candidateSkill.id, key: candidateSkill.skill_key },
          agent: agents.businessAnalyst,
          acceptance_rule: INDEPENDENCE.assess,
          eligible_to_act: false,
          ineligibility_reason: 'assessor not independent: you opened this skill; an independent person must assess it',
        }),
      ]),
    );
    const { user } = renderApp(`/agents/${HANDLE}?skill=${candidateSkill.id}`);

    const assess = await form('Assess software.qa on held-out work');
    expect(within(assess).getByText(INDEPENDENCE.assess)).toBeInTheDocument();
    expect(
      await within(assess).findByText(/Not available to you: assessor not independent: you opened this skill/),
    ).toBeInTheDocument();
    expect(within(assess).getByRole('textbox', { name: 'Held-out Work Order keys (one per line)' })).toBeDisabled();
    expect(within(assess).getByRole('checkbox', { name: /I did not assign this practice, open this skill/ })).toBeDisabled();
    expect(within(assess).getByRole('button', { name: 'Record held-out assessment' })).toBeDisabled();
    await user.click(within(assess).getByRole('button', { name: 'Record held-out assessment' }));
    expect(api.calls('/api/v1/agents/{agent_handle}/skills/{id}/assessments', 'POST')).toHaveLength(0);
  });

  it('records an assessment only after the independent person confirms the rule', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/agents/{handle}/capability_profile', { data: verifiedCapabilityProfile });
    api.on(
      'get',
      '/api/v1/action_items',
      actionItemsPage([
        actionItem({
          kind: 'skill_assessment',
          step: 'assess_skill',
          subject: { type: 'agent_skill', id: candidateSkill.id, key: candidateSkill.skill_key },
          agent: agents.businessAnalyst,
        }),
      ]),
    );
    api.on('post', '/api/v1/agents/{agent_handle}/skills/{id}/assessments', { data: skillDetail({ ...candidateSkill, status: 'verified' }) });
    const { user } = renderApp(`/agents/${HANDLE}?skill=${candidateSkill.id}`);

    const assess = await form('Assess software.qa on held-out work');
    await user.type(within(assess).getByRole('textbox', { name: 'Held-out Work Order keys (one per line)' }), 'WO-0011{enter}WO-0012');
    const submit = within(assess).getByRole('button', { name: 'Record held-out assessment' });
    expect(submit).toBeDisabled();
    await user.click(within(assess).getByRole('checkbox', { name: /I did not assign this practice, open this skill/ }));
    expect(submit).toBeEnabled();
    await user.click(submit);

    await waitFor(() => expect(api.calls('/api/v1/agents/{agent_handle}/skills/{id}/assessments', 'POST')).toHaveLength(1));
    const [call] = api.calls('/api/v1/agents/{agent_handle}/skills/{id}/assessments', 'POST');
    expect(call!.params).toEqual({ agent_handle: HANDLE, id: candidateSkill.id });
    expect(call!.body).toEqual({ held_out_work_order_keys: ['WO-0011', 'WO-0012'] });
    expect(await within(assess).findByRole('status')).toHaveTextContent('Assessment recorded: verified');
  });

  it('opens a candidate skill from accepted practice with the opener’s independence stated', async () => {
    const api = installDefaultApi();
    api.on(
      'get',
      '/api/v1/action_items',
      actionItemsPage([
        actionItem({
          kind: 'practice_decision',
          step: 'open_skill',
          subject: { type: 'practice_assignment', id: '00000000-0000-4000-8000-0000000d0001', key: 'WO-0007' },
          agent: agents.businessAnalyst,
          acceptance_rule: INDEPENDENCE.open,
        }),
      ]),
    );
    api.on('post', '/api/v1/agents/{agent_handle}/skills', { data: skillDetail({ ...candidateSkill, skill_key: 'impact-analysis' }) });
    const { user } = renderApp(`/agents/${HANDLE}?practice=WO-0007`);

    const open = await form('Open a skill from accepted practice');
    expect(within(open).getByRole('textbox', { name: 'Accepted practice Work Order' })).toHaveValue('WO-0007');
    expect(within(open).getByText(INDEPENDENCE.open)).toBeInTheDocument();
    await user.type(within(open).getByRole('combobox', { name: 'Skill key (registry skill or capability)' }), 'impact-analysis');
    await user.click(within(open).getByRole('checkbox', { name: 'I understand that I will never be able to assess this skill' }));
    await user.click(within(open).getByRole('button', { name: 'Open candidate skill' }));

    await waitFor(() => expect(api.calls('/api/v1/agents/{agent_handle}/skills', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/agents/{agent_handle}/skills', 'POST')[0]!.body).toEqual({
      practice_work_order_key: 'WO-0007',
      skill_key: 'impact-analysis',
    });
  });

  it('exports a verified skill with the exporter rule; import waits for its confirmation', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/agents/{handle}/capability_profile', { data: verifiedCapabilityProfile });
    api.on('post', '/api/v1/capability_packages', {
      data: {
        id: '00000000-0000-4000-8000-0000000f0010',
        package_id: '00000000-0000-4000-8000-0000000f0011',
        digest: `sha256:${'aa'.repeat(32)}`,
        origin: 'exported',
        scope: 'enterprise',
        skill_key: 'impact-analysis',
        source_skill_id: verifiedSkill.id,
        created_by_principal_id: session.principal.id,
        created_at: '2026-11-20T09:30:00Z',
        document: {},
        lesson_count: 0,
        case_count: 1,
      },
    });
    const { user } = renderApp(`/agents/${HANDLE}?skill=${verifiedSkill.id}`);

    const exporter = await form('Export impact-analysis as a capability package');
    expect(within(exporter).getByText(INDEPENDENCE.export)).toBeInTheDocument();
    await user.selectOptions(within(exporter).getByRole('combobox', { name: 'Scope' }), 'enterprise');
    await user.click(within(exporter).getByRole('checkbox', { name: /never assess an agent that imports this package/ }));
    await user.click(within(exporter).getByRole('button', { name: 'Export package' }));
    await waitFor(() => expect(api.calls('/api/v1/capability_packages', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/capability_packages', 'POST')[0]!.body).toEqual({ skill_id: verifiedSkill.id, scope: 'enterprise' });

    // An eligible person imports through the compatibility check (ADR-0034): import stays disabled until it ran.
    const importer = screen.getByRole('region', { name: 'Import a capability package into this agent' });
    expect(within(importer).getByText(INDEPENDENCE.import)).toBeInTheDocument();
    expect(within(importer).getByRole('button', { name: 'Check compatibility' })).toBeEnabled();
    expect(within(importer).getByRole('button', { name: 'Import as candidate' })).toBeDisabled();
  });

  it('disables every capability step for a viewer, who has no manage rights', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/session', { ...session, grants: [{ role: 'viewer', scope_type: 'company', scope_key: 'software' }] });
    api.on('get', '/api/v1/agents/{handle}/capability_profile', { data: verifiedCapabilityProfile });
    renderApp(`/agents/${HANDLE}`);

    const importer = await form('Import a capability package into this agent');
    expect(within(importer).getByText(/Not available to you: You need manage rights on Software & Digital Systems/)).toBeInTheDocument();
    expect(within(importer).getByRole('textbox', { name: 'Package record id' })).toBeDisabled();
    expect(within(screen.getByRole('form', { name: 'Export impact-analysis as a capability package' })).getByRole('button', { name: 'Export package' })).toBeDisabled();
    expect(within(screen.getByRole('form', { name: 'Open a skill from accepted practice' })).getByRole('button', { name: 'Open candidate skill' })).toBeDisabled();
  });

  it('quarantines or rolls back a transfer with a reason the person confirms', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/agents/{handle}/capability_profile', { data: transferredProfile });
    api.on('get', '/api/v1/capability_transfers/{id}', { data: transfer });
    api.on('post', '/api/v1/capability_transfers/{id}/quarantine', { data: { ...transfer, quarantined: true } }, { status: 200 });
    const { user } = renderApp(`/agents/${HANDLE}`);

    const quarantine = await form('Quarantine the software.qa package');
    expect(within(quarantine).getByText(INDEPENDENCE.quarantine)).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Roll back the software.qa transfer' })).toHaveTextContent(INDEPENDENCE.rollback);
    await user.type(within(quarantine).getByRole('textbox', { name: 'Reason' }), 'Regressed in media');
    await user.click(within(quarantine).getByRole('checkbox', { name: /deciding this quarantine/ }));
    await user.click(within(quarantine).getByRole('button', { name: 'Quarantine package' }));

    await waitFor(() => expect(api.calls('/api/v1/capability_transfers/{id}/quarantine', 'POST')).toHaveLength(1));
    const [call] = api.calls('/api/v1/capability_transfers/{id}/quarantine', 'POST');
    expect(call!.params).toEqual({ id: TRANSFER_ID });
    expect(call!.body).toEqual({ reason: 'Regressed in media' });
  });
});
