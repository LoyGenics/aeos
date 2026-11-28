import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { goldenPathStatusMeta } from '../features/standards/registryFormat';
import { registrySkills } from '../test/fixtures';
import { problem } from '../test/mockApi';
import { installDefaultApi, renderApp } from '../test/renderApp';

function card(name: string): HTMLElement {
  return screen.getByRole('article', { name });
}

describe('standards & compliance', () => {
  it('shows the registry header, the status legend and policies before rules', async () => {
    installDefaultApi();
    const { user } = renderApp('/standards');

    expect(await screen.findByRole('heading', { level: 1, name: 'Standards registry' })).toBeInTheDocument();
    expect(await screen.findByText('0.2.0')).toBeInTheDocument();
    expect(screen.getByText('sha256:1acdf02fbeb7…')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy full registry digest' }));
    expect(await navigator.clipboard.readText()).toBe(
      'sha256:1acdf02fbeb74bf314d0ff6d4a981bf60682cd57e8938dd43bb5688788564eb3',
    );
    expect(screen.getByText('Copied')).toBeInTheDocument();

    const counts = screen.getByLabelText('Registry counts');
    expect(within(counts).getByText('Policies').closest('div')).toHaveTextContent('2');
    expect(within(counts).getByText('Rules').closest('div')).toHaveTextContent('3');
    expect(within(counts).getByText('Documented').closest('div')).toHaveTextContent('Guidance only, not checked');

    const legend = screen.getByLabelText('Verification status legend');
    expect(legend).toHaveTextContent('An automated check runs in CI wherever the standard applies.');
    expect(legend).toHaveTextContent('Guidance only. No automated check runs, so compliance is not verified.');
    expect(legend).toHaveTextContent('Not yet adopted.');

    const policies = await screen.findByRole('heading', { level: 2, name: 'Policies' });
    const rules = screen.getByRole('heading', { level: 2, name: 'Rules' });
    expect(policies.compareDocumentPosition(rules) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // A documented standard says it is guidance only and claims no CI check.
    const documented = card('No secrets in source control');
    expect(within(documented).getByText('STD-GEN-001')).toBeInTheDocument();
    expect(within(documented).getByText('Documented')).toBeInTheDocument();
    expect(within(documented).getByText(/guidance only — compliance is not checked automatically/)).toBeInTheDocument();
    expect(within(documented).queryByText('Runs in CI')).not.toBeInTheDocument();
    expect(within(documented).getByText('Always — no conditions, applies to all work.')).toBeInTheDocument();
    expect(within(documented).getByText('Version history (2 releases)')).toBeInTheDocument();

    // An enforced standard lists its CI check; applies_when is readable.
    const enforced = card('Strict TypeScript');
    expect(within(enforced).getByText('pnpm typecheck')).toBeInTheDocument();
    expect(within(enforced).getByText('Runs in CI')).toBeInTheDocument();
    expect(within(enforced).getByText('typescript >=5.0')).toBeInTheDocument();
    const proposed = card('Locked Python dependencies with uv');
    expect(within(proposed).getByText('Not run in CI')).toBeInTheDocument();
    expect(within(proposed).getByText('dependency update')).toBeInTheDocument();
    expect(within(card('Independent review for high-risk changes')).getByText('Risk levels')).toBeInTheDocument();
  });

  it('filters standards by status, kind, domain and search through the API', async () => {
    const api = installDefaultApi();
    const { user, router } = renderApp('/standards');
    await screen.findByRole('heading', { level: 2, name: 'Policies' });

    await user.selectOptions(screen.getByRole('combobox', { name: 'Verification' }), 'enforced');
    await waitFor(() => expect(api.calls('/api/v1/registry/standards').at(-1)!.query.get('status')).toBe('enforced'));
    await waitFor(() => expect(screen.queryByRole('heading', { level: 2, name: 'Policies' })).not.toBeInTheDocument());
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByText('Showing 2 of 5 standards')).toBeInTheDocument();

    expect(screen.getByRole('option', { name: 'governance' })).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Domain' }), 'security');
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
    expect(card('Static security analysis for Rails')).toBeInTheDocument();
    expect(router.state.location.search).toBe('?status=enforced&domain=security');

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Kind' }), 'policy');
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2));
    expect(screen.queryByRole('heading', { level: 2, name: 'Rules' })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Kind' }), '');
    await user.type(screen.getByRole('searchbox', { name: 'Search standards' }), 'typescript');
    await waitFor(() => expect(api.calls('/api/v1/registry/standards').at(-1)!.query.get('q')).toBe('typescript'));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
    expect(card('Strict TypeScript')).toBeInTheDocument();
  });

  it('distinguishes reviewed sources from sources not yet reviewed', async () => {
    installDefaultApi();
    renderApp('/standards');
    const standard = await screen.findByRole('article', { name: 'Static security analysis for Rails' });

    const reviewed = within(standard).getByRole('link', { name: /OWASP Ruby on Rails Cheat Sheet/ }).closest('li')!;
    const unreviewed = within(standard).getByRole('link', { name: /Brakeman documentation/ }).closest('li')!;
    expect(reviewed).toHaveTextContent('Reviewed Nov 22, 2026');
    expect(reviewed).not.toHaveTextContent('Not yet reviewed');
    expect(unreviewed).toHaveTextContent('Not yet reviewed');
    expect(unreviewed).toHaveTextContent('v8.1.1');
    expect(within(standard).getByRole('link', { name: /Brakeman documentation/ })).toHaveAttribute(
      'href',
      'https://brakemanscanner.org/docs/',
    );
  });

  it('explains that a candidate skill with no evidence has no evaluated outputs', async () => {
    installDefaultApi();
    renderApp('/standards/skills');

    const candidate = await screen.findByRole('article', { name: 'Independent verification' });
    expect(within(candidate).getByText('Candidate')).toBeInTheDocument();
    expect(within(candidate).getByRole('note')).toHaveTextContent('No evaluated real agent outputs yet.');
    expect(within(candidate).getByRole('note')).toHaveTextContent('The 5 evaluation cases test the evaluator itself');
    expect(within(candidate).getByText('Trust: Internal')).toBeInTheDocument();
    expect(within(candidate).getByText('references/report-example.json')).toBeInTheDocument();
    expect(within(candidate).getByText('review')).toBeInTheDocument();

    const verified = screen.getByRole('article', { name: 'Requirements analysis' });
    expect(within(verified).queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Skill status legend')).toHaveTextContent(
      'Becomes verified only with recorded evaluations of real agent outputs.',
    );
    const tabs = screen.getByRole('navigation', { name: 'Standards registry' });
    expect(within(tabs).getByRole('link', { name: /Skills/ })).toHaveAttribute('aria-current', 'page');
    expect(within(tabs).getByRole('link', { name: /Standards/ })).not.toHaveAttribute('aria-current');
  });

  it('separates shipped skill files from evaluation files not shipped to workspaces', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/registry/skills', {
      data: registrySkills.map((skill) =>
        skill.key === 'independent-verification'
          ? {
              ...skill,
              files: ['SKILL.md', 'references/report-example.json', 'evals/accepted.json', 'evals/rejected.json'],
            }
          : skill,
      ),
    });
    renderApp('/standards/skills');

    const candidate = await screen.findByRole('article', { name: 'Independent verification' });
    const shipped = within(candidate).getByRole('list', { name: 'Shipped files' });
    expect(within(shipped).getByText('SKILL.md')).toBeInTheDocument();
    expect(within(shipped).getByText('references/report-example.json')).toBeInTheDocument();
    expect(within(shipped).queryByText('evals/accepted.json')).not.toBeInTheDocument();
    expect(within(shipped).queryByText('evals/rejected.json')).not.toBeInTheDocument();

    const evals = within(candidate).getByRole('list', { name: 'Evaluation files (not shipped to workspaces)' });
    expect(within(evals).getByText('evals/accepted.json')).toBeInTheDocument();
    expect(within(evals).getByText('evals/rejected.json')).toBeInTheDocument();
    expect(within(evals).queryByText('SKILL.md')).not.toBeInTheDocument();

    const verified = screen.getByRole('article', { name: 'Requirements analysis' });
    expect(within(verified).getByRole('list', { name: 'Shipped files' })).toHaveTextContent('SKILL.md');
    expect(
      within(verified).queryByRole('heading', { name: 'Evaluation files (not shipped to workspaces)' }),
    ).not.toBeInTheDocument();
  });

  it('links golden path standards to their row on the Standards tab', async () => {
    installDefaultApi();
    const { user, router } = renderApp('/standards/golden-paths');

    const goldenPath = await screen.findByRole('article', { name: 'Rails 8.1 JSON API on PostgreSQL' });
    expect(within(goldenPath).getByText('rails 8.1.4.1')).toBeInTheDocument();
    expect(within(goldenPath).getByText('bin/brakeman --quiet --no-pager --exit-on-warn --exit-on-error')).toBeInTheDocument();
    const guaranteed = within(goldenPath).getByRole('list', { name: /Standards guaranteed by/ });
    await waitFor(() => expect(within(guaranteed).getByText('Static security analysis for Rails')).toBeInTheDocument());
    expect(within(guaranteed).getByText('Not in the current registry')).toBeInTheDocument();

    const link = within(guaranteed).getByRole('link', { name: 'STD-SEC-001' });
    expect(link).toHaveAttribute('href', '/standards#standard-STD-SEC-001');
    await user.click(link);

    await waitFor(() => expect(router.state.location.pathname).toBe('/standards'));
    expect(router.state.location.hash).toBe('#standard-STD-SEC-001');
    const target = await screen.findByRole('article', { name: 'Static security analysis for Rails' });
    expect(target).toHaveAttribute('id', 'standard-STD-SEC-001');
    expect(target).toHaveAttribute('aria-current', 'true');
    await waitFor(() => expect(target).toHaveFocus());
  });

  it('reports an empty registry and a failed request honestly', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/registry', {
      data: {
        registry_version: null,
        digest: null,
        imported_at: null,
        outcome: null,
        imported_by: null,
        counts: { standards: 0, policies: 0, rules: 0, enforced: 0, documented: 0, proposed: 0, skills: 0, golden_paths: 0 },
      },
    });
    api.on('get', '/api/v1/registry/skills', problem(403, 'Forbidden'));
    renderApp('/standards/skills');
    expect(await screen.findByText('No registry imported yet')).toBeInTheDocument();
    expect(await screen.findByText('Not permitted')).toBeInTheDocument();
  });
});

describe('golden path verification commands', () => {
  it('shows the environment each command needs', async () => {
    installDefaultApi();
    renderApp('/standards/golden-paths');
    expect(await screen.findByText('RAILS_ENV=test bin/rails test')).toBeInTheDocument();
  });

  it('renders a golden path status legend based on CI verification, not real agent outputs', async () => {
    installDefaultApi();
    renderApp('/standards/golden-paths');

    const goldenPath = await screen.findByRole('article', { name: 'Rails 8.1 JSON API on PostgreSQL' });
    const legend = screen.getByLabelText('Golden path status legend');
    expect(legend).toHaveTextContent(goldenPathStatusMeta.candidate.meaning);
    expect(legend).toHaveTextContent(goldenPathStatusMeta.verified.meaning);
    expect(legend).toHaveTextContent(goldenPathStatusMeta.deprecated.meaning);
    expect(legend).toHaveTextContent(
      'Not yet verified in CI. Becomes verified after its initialization and verification checks pass in CI.',
    );
    expect(legend).toHaveTextContent('Verified by passing initialization and all verification checks in CI.');
    expect(legend).toHaveTextContent('Kept for history; do not use for new projects.');
    expect(legend).not.toHaveTextContent(/real agent outputs/i);
    expect(within(goldenPath).getByText('Candidate')).toHaveAttribute('title', goldenPathStatusMeta.candidate.meaning);
  });
});

