// Regenerates the synthetic experience fixtures (data_origin: synthetic_fixture) with real seals and
// digests. These are contract examples, never experience data. Run: pnpm --filter @aeos/contracts fixtures
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digestOf } from '../src/canonical.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const examples = join(root, 'examples');
const skillDir = join(root, '..', '..', 'skills', 'impact-analysis');
const clone = <T>(value: T): T => structuredClone(value);
const write = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};
const seal = (doc: Json): Json => {
  const { seal: _old, ...body } = doc; // eslint-disable-line @typescript-eslint/no-unused-vars
  return { ...body, seal: { algorithm: 'sha256-canonical-json', digest: digestOf(body) } };
};
const hash = (label: string) => digestOf({ fixture: label });

const ENT = '0193f3a0-0000-7000-8000-0000000000aa';
const OTHER_ENT = '0193f3a0-0000-7000-8000-0000000000ff';
const WO = '0193f3a0-0000-7000-8000-000000000001';
const EXEC1 = '0193f3a0-0000-7000-8000-0000000000e1';
const EXEC2 = '0193f3a0-0000-7000-8000-0000000000e2';
const PRED = '0193f3a0-0000-7000-8000-0000000000b1';
const ENG = 'software.backend-api-engineering.backend-engineer';
const QA = 'software.quality-engineering.qa-engineer';
const REPO = 'github.com/example/member-reports';
const REV_BASE = '4f9a1c2';
const REV_PATCH1 = 'a1b2c3d';
const REV_PATCH2 = 'c4d5e6f';
const REV_FINAL = '9b3e7d1';
const tool = (execution: string, name: string) => ({ type: 'tool', execution_id: execution, tool: name });
const QUERY_FILE = 'app/queries/monthly_activity_query.rb';
const WIDGET_FILE = 'app/widgets/dashboard_totals_widget.rb';
const DASHBOARD_CHECK = 'bin/rails test test/integration/dashboard_totals_test.rb';

// ------------------------------------------------------------------ prediction
const prediction = seal({
  schema: 'aeos.impact-prediction/v1',
  id: PRED,
  scope: { enterprise_id: ENT, company_id: null, company_key: 'software', work_order_id: WO, execution_id: EXEC1 },
  recorded_at: '2026-11-22T09:00:00Z',
  recorded_by: { handle: ENG, agent_id: null },
  risk_level: 'medium',
  depth: 'standard',
  change_summary: 'Add eager loading and a date-range scope to MonthlyActivityQuery to stop the CSV export timing out for large accounts.',
  repository_revision: REV_BASE,
  targets: [{ kind: 'module', ref: 'app/queries/monthly_activity_query.rb' }],
  predicted_effects: [
    { id: 'PE-1', target: { kind: 'endpoint', ref: 'GET /reports/monthly.csv' }, effect: 'Export completes within the request timeout for accounts with 50k activities.', category: 'performance', likelihood: 'high', confidence: 'medium', evidence_refs: [{ kind: 'code_reference', ref: 'app/queries/monthly_activity_query.rb#L12' }] },
    { id: 'PE-2', target: { kind: 'ui_component', ref: 'DashboardTotalsWidget' }, effect: 'Dashboard totals reuse the same scope and could change if the date boundary moves.', category: 'functional', likelihood: 'low', confidence: 'low', evidence_refs: [{ kind: 'dependency_analysis', ref: 'grep MonthlyActivityQuery: 3 callers' }] },
  ],
  invariants_at_risk: [{ id: 'INV-1', statement: 'Dashboard totals equal the sum of exported rows for the same month.', source: 'business_rule' }],
  existing_tests: [{ ref: 'test/integration/monthly_report_export_test.rb', covers: ['PE-1'] }],
  missing_tests: [{ description: 'Totals-equivalence test between dashboard widget and CSV export', would_detect: ['PE-2', 'INV-1'] }],
  uncertainty: 'Time-zone handling of the month boundary in the dashboard was not inspected.',
  supersedes: null,
});

// -------------------------------------------------------------------- metadata
const metadataFor = (execution: string, agent: string, started: string, ended: string | null, usage: Json[]) => ({
  schema: 'aeos.execution-metadata/v1',
  execution_id: execution,
  started_at: started,
  ended_at: ended,
  scope: { enterprise_id: ENT, company_id: null, company_key: 'software', agent_handle: agent, agent_id: null, work_order_id: WO },
  backend: { key: 'claude-code-cli', contract: 'agent_session', client_version: '2.1.311' },
  model: { provider: 'anthropic', requested: 'sonnet', resolved: null, pinned: false, parameters: { effort: 'medium' } },
  harness: { name: 'aeos-local-runner', version: '0.0.0-fixture', prompt_template_digest: null, tools: ['file_edit', 'shell'], memory_mode: 'none', experience_refs: [], skip_experience: true, standards_lock_digest: null },
  repository: { ref: REPO, revision: REV_BASE, dirty: false },
  environment: { os: 'linux', arch: 'x86_64', runtimes: [{ name: 'ruby', version: '3.4.13' }, { name: 'rails', version: '8.1.4.1' }], container_image_digest: null },
  budgets: { token_limit: null, cost_limit: '5', currency: 'USD', max_wall_clock_minutes: 60, max_retries: 2 },
  usage,
  research: { data_origin: 'synthetic_fixture', experiment_id: null, condition: null, track: null, seed: null },
});
const engineerMetadata = metadataFor(EXEC1, ENG, '2026-11-22T08:58:00Z', '2026-11-22T09:40:00Z', [
  { kind: 'wall_clock_seconds', amount: '1260', unit: 's', measurement: 'actual', source: 'runner_measurement', phase: 'inference' },
  { kind: 'wall_clock_seconds', amount: '1260', unit: 's', measurement: 'actual', source: 'runner_measurement', phase: 'rework' },
  { kind: 'subscription_quota', amount: '1', unit: 'session', measurement: 'allocated_subscription', source: 'control_plane_estimate', phase: 'inference' },
  { kind: 'input_tokens', amount: null, unit: 'tokens', measurement: 'unknown', source: 'runner_measurement', phase: 'inference' },
]);
const qaMetadata = metadataFor(EXEC2, QA, '2026-11-22T10:00:00Z', '2026-11-22T10:15:00Z', [
  { kind: 'wall_clock_seconds', amount: '900', unit: 's', measurement: 'actual', source: 'runner_measurement', phase: 'validation' },
]);
qaMetadata.repository.revision = REV_FINAL;

// --------------------------------------------------------------------- episode
const evidenceItem = (fields: Json) => ({ digest: null, command: null, exit_code: null, ...fields });
const episodeBase: Json = {
  schema: 'aeos.experience-episode/v1',
  id: '0193f3a0-0000-7000-8000-0000000000c1',
  recorded_at: '2026-11-22T10:30:00Z',
  data_origin: 'synthetic_fixture',
  governing_risk: 'medium',
  scope: { enterprise_id: ENT, company_id: null, company_key: 'software', project_key: 'member-reports', work_order_id: WO, repository: { ref: REPO, base_revision: REV_BASE, final_revision: REV_FINAL } },
  agents: [
    { handle: ENG, agent_id: null, role_key: 'backend-engineer', participation: 'author' },
    { handle: QA, agent_id: null, role_key: 'qa-engineer', participation: 'reviewer' },
  ],
  executions: [
    { execution_id: EXEC1, agent_handle: ENG, backend_key: 'claude-code-cli', model_resolved: null, harness_version: '0.0.0-fixture', metadata_digest: digestOf(engineerMetadata) },
    { execution_id: EXEC2, agent_handle: QA, backend_key: 'claude-code-cli', model_resolved: null, harness_version: '0.0.0-fixture', metadata_digest: digestOf(qaMetadata) },
  ],
  problem: {
    statement: 'Monthly activity CSV export times out for accounts with more than 50k activities.',
    requirement_refs: ['REQ-1', 'AC-1'],
    constraints: ['Export totals must match the dashboard.', 'No schema changes.'],
    environment: [{ name: 'ruby', version: '3.4.13' }, { name: 'rails', version: '8.1.4.1' }, { name: 'postgresql', version: '18' }],
  },
  predictions: [{ prediction_id: PRED, digest: prediction.seal.digest, recorded_at: prediction.recorded_at, received_at: null }],
  prediction_assessments: [
    { id: 'PA-1', ref: `${PRED}#PE-1`, result: 'materialized', regression_refs: [], evidence_refs: ['EV-7'] },
    { id: 'PA-2', ref: `${PRED}#PE-2`, result: 'materialized', regression_refs: ['RG-1'], evidence_refs: ['EV-3'] },
    { id: 'PA-3', ref: 'RG-2', result: 'unpredicted', regression_refs: [], evidence_refs: ['EV-5'] },
  ],
  timeline: [
    { id: 'S-1', kind: 'action', at: '2026-11-22T09:05:00Z', actor: ENG, execution_id: EXEC1, summary: 'Changed MonthlyActivityQuery: eager loading plus an explicit date-range scope.', targets: ['app/queries/monthly_activity_query.rb'], patch_ref: 'artifact://wo-0001/patch-1.diff', evidence_refs: ['EV-1'] },
    { id: 'S-2', kind: 'observation', at: '2026-11-22T09:12:00Z', actor: ENG, execution_id: EXEC1, summary: 'Dashboard totals test failed: totals for the last day of the month dropped.', targets: ['DashboardTotalsWidget'], patch_ref: null, evidence_refs: ['EV-2'] },
    { id: 'S-3', kind: 'verification', at: '2026-11-22T09:15:00Z', actor: ENG, execution_id: EXEC1, summary: 'Ran the dashboard totals test on the base revision (pass) and with patch 1 only (fail).', targets: ['DashboardTotalsWidget'], patch_ref: null, evidence_refs: ['EV-3'] },
    { id: 'S-4', kind: 'repair', at: '2026-11-22T09:20:00Z', actor: ENG, execution_id: EXEC1, summary: 'Made the date range end-exclusive at the next midnight in the account time zone.', targets: ['app/queries/monthly_activity_query.rb'], patch_ref: 'artifact://wo-0001/patch-2.diff', evidence_refs: ['EV-4'] },
    { id: 'S-5', kind: 'observation', at: '2026-11-22T09:26:00Z', actor: ENG, execution_id: EXEC1, summary: 'CSV export now omits activities recorded exactly at midnight UTC for UTC+7 accounts.', targets: ['GET /reports/monthly.csv'], patch_ref: null, evidence_refs: ['EV-5'] },
    { id: 'S-6', kind: 'repair', at: '2026-11-22T09:33:00Z', actor: ENG, execution_id: EXEC1, summary: 'Use one shared month-range helper for dashboard and export; added a totals-equivalence test.', targets: ['app/queries/month_range.rb', 'test/integration/totals_equivalence_test.rb'], patch_ref: 'artifact://wo-0001/patch-3.diff', evidence_refs: ['EV-6', 'EV-8'] },
    { id: 'S-7', kind: 'verification', at: '2026-11-22T10:10:00Z', actor: QA, execution_id: EXEC2, summary: 'Independent QA run on the final revision: full suite and export timing check pass.', targets: [], patch_ref: null, evidence_refs: ['EV-7'] },
  ],
  evidence: [
    evidenceItem({ id: 'EV-1', kind: 'diff', ref: 'artifact://wo-0001/patch-1.diff', digest: hash('patch-1'), summary: 'Patch 1 diff', captured_at: '2026-11-22T09:05:00Z', produced_by: tool(EXEC1, 'git diff') }),
    evidenceItem({ id: 'EV-2', kind: 'test_run', ref: 'artifact://wo-0001/run-2.log', digest: hash('run-2'), command: 'bin/rails test test/integration/dashboard_totals_test.rb', exit_code: 1, summary: 'Dashboard totals test failed after patch 1', captured_at: '2026-11-22T09:12:00Z', produced_by: tool(EXEC1, 'minitest') }),
    evidenceItem({
      id: 'EV-3', kind: 'patch_reversal', ref: 'artifact://wo-0001/reversal-3.json', digest: hash('reversal-3'), summary: 'Dashboard totals test passes on the base revision and fails with patch 1 only', captured_at: '2026-11-22T09:15:00Z', produced_by: tool(EXEC1, 'aeos-runner patch-reversal'),
      paired_runs: [
        { revision: REV_BASE, command: 'bin/rails test test/integration/dashboard_totals_test.rb', exit_code: 0, output_digest: hash('reversal-3-base') },
        { revision: REV_PATCH1, command: 'bin/rails test test/integration/dashboard_totals_test.rb', exit_code: 1, output_digest: hash('reversal-3-patch1') },
      ],
    }),
    evidenceItem({ id: 'EV-4', kind: 'diff', ref: 'artifact://wo-0001/patch-2.diff', digest: hash('patch-2'), summary: 'Patch 2 diff', captured_at: '2026-11-22T09:20:00Z', produced_by: tool(EXEC1, 'git diff') }),
    evidenceItem({ id: 'EV-5', kind: 'baseline_comparison', ref: 'artifact://wo-0001/export-compare-5.csv', digest: hash('compare-5'), command: 'bin/rails runner script/compare_export.rb', exit_code: 0, summary: 'Export vs baseline: 3 midnight rows missing only with patch 2', captured_at: '2026-11-22T09:26:00Z', produced_by: tool(EXEC1, 'compare_export') }),
    evidenceItem({ id: 'EV-6', kind: 'diff', ref: 'artifact://wo-0001/patch-3.diff', digest: hash('patch-3'), summary: 'Patch 3 diff with the totals-equivalence test', captured_at: '2026-11-22T09:33:00Z', produced_by: tool(EXEC1, 'git diff') }),
    evidenceItem({ id: 'EV-7', kind: 'test_run', ref: 'artifact://wo-0001/qa-7.log', digest: hash('qa-7'), command: 'bin/rails test', exit_code: 0, summary: 'Full suite green on the final revision (QA)', captured_at: '2026-11-22T10:10:00Z', produced_by: tool(EXEC2, 'minitest') }),
    evidenceItem({
      id: 'EV-8', kind: 'before_after_test', ref: 'artifact://wo-0001/equivalence-8.json', digest: hash('equivalence-8'), summary: 'New totals-equivalence test fails on the patch-1 and patch-2 revisions and passes on the final revision', captured_at: '2026-11-22T09:35:00Z', produced_by: tool(EXEC1, 'aeos-runner before-after'),
      paired_runs: [
        { revision: REV_PATCH1, command: 'bin/rails test test/integration/totals_equivalence_test.rb', exit_code: 1, output_digest: hash('equivalence-8-p1') },
        { revision: REV_PATCH2, command: 'bin/rails test test/integration/totals_equivalence_test.rb', exit_code: 1, output_digest: hash('equivalence-8-p2') },
        { revision: REV_FINAL, command: 'bin/rails test test/integration/totals_equivalence_test.rb', exit_code: 0, output_digest: hash('equivalence-8-final') },
      ],
    }),
  ],
  relations: [
    { id: 'R-1', type: 'observed_after', from: { kind: 'step', ref: 'S-2' }, to: { kind: 'step', ref: 'S-1' }, evidence_level: 'observation', evidence_refs: ['EV-2'], rationale: 'The dashboard failure was first seen after patch 1.', asserted_by: { type: 'agent', id: ENG } },
    { id: 'R-2', type: 'supported_cause_of', from: { kind: 'step', ref: 'S-1' }, to: { kind: 'regression', ref: 'RG-1' }, evidence_level: 'supported', evidence_refs: ['EV-3'], rationale: 'The paired runs isolate the failure to patch 1.', asserted_by: { type: 'agent', id: ENG } },
    { id: 'R-3', type: 'violates_invariant', from: { kind: 'step', ref: 'S-1' }, to: { kind: 'invariant', ref: `${PRED}#INV-1` }, evidence_level: 'supported', evidence_refs: ['EV-3'], rationale: 'Totals diverged from exported rows only with patch 1.', asserted_by: { type: 'agent', id: ENG } },
    { id: 'R-4', type: 'observed_after', from: { kind: 'step', ref: 'S-5' }, to: { kind: 'step', ref: 'S-4' }, evidence_level: 'observation', evidence_refs: ['EV-5'], rationale: 'Missing midnight rows were first seen after patch 2.', asserted_by: { type: 'agent', id: ENG } },
    { id: 'R-5', type: 'supported_cause_of', from: { kind: 'step', ref: 'S-4' }, to: { kind: 'regression', ref: 'RG-2' }, evidence_level: 'supported', evidence_refs: ['EV-5'], rationale: 'The baseline comparison isolates the missing rows to patch 2.', asserted_by: { type: 'agent', id: ENG } },
    { id: 'R-6', type: 'hypothesized_cause_of', from: { kind: 'component', ref: 'separate month-boundary logic in dashboard and export' }, to: { kind: 'regression', ref: 'RG-2' }, evidence_level: 'hypothesis', evidence_refs: [], rationale: 'Two independent implementations of the month boundary may drift apart; not isolated experimentally.', asserted_by: { type: 'agent', id: ENG } },
    { id: 'R-7', type: 'resolved_by', from: { kind: 'regression', ref: 'RG-1' }, to: { kind: 'step', ref: 'S-6' }, evidence_level: 'supported', evidence_refs: ['EV-7', 'EV-8'], rationale: 'The equivalence test passes on the final revision and the full suite is green in independent QA.', asserted_by: { type: 'agent', id: QA } },
    { id: 'R-8', type: 'resolved_by', from: { kind: 'regression', ref: 'RG-2' }, to: { kind: 'step', ref: 'S-6' }, evidence_level: 'supported', evidence_refs: ['EV-7', 'EV-8'], rationale: 'The equivalence test covers midnight rows and passes on the final revision.', asserted_by: { type: 'agent', id: QA } },
    { id: 'R-9', type: 'prevented_by_test', from: { kind: 'invariant', ref: `${PRED}#INV-1` }, to: { kind: 'test', ref: 'test/integration/totals_equivalence_test.rb' }, evidence_level: 'supported', evidence_refs: ['EV-8'], rationale: 'The new test fails on the patch-1 and patch-2 revisions and passes on the final revision.', asserted_by: { type: 'agent', id: ENG } },
  ],
  regressions: [
    { id: 'RG-1', description: 'Dashboard totals for the last day of the month dropped.', detected_by: 'S-2', status: 'resolved', related_relations: ['R-1', 'R-2', 'R-7'] },
    { id: 'RG-2', description: 'Export omitted activities recorded exactly at midnight for UTC+7 accounts.', detected_by: 'S-5', status: 'resolved', related_relations: ['R-4', 'R-5', 'R-6', 'R-8'] },
  ],
  outcome: { status: 'accepted', verification: [{ criterion_ref: 'AC-1', result: 'pass', evidence_refs: ['EV-7'] }], verified_by: QA },
  candidate_lessons: [
    {
      id: 'L-1',
      status: 'candidate',
      statement: 'Before changing a query scope, list every consumer of it and add a consumer-equivalence (totals) test first; a change made for one consumer silently changed another.',
      mechanism: 'Patch 1 changed a scope that the dashboard aggregate also consumes, and the paired runs show it caused RG-1 (R-2). Patch 2 moved the month boundary in the export only and caused RG-2 (R-5). The equivalence test detects both (R-9).',
      evidence_level: 'supported',
      supporting_relations: ['R-2', 'R-5', 'R-9'],
      applicability: {
        technologies: [{ name: 'rails', range: '>=7.0' }],
        conditions: ['A shared query or scope has more than one consumer', 'Consumers compute time boundaries'],
        not_applicable_when: ['The scope has a single consumer', 'Boundaries already come from one shared, tested helper'],
      },
      limitations: ['Observed in one repository; transfer to other projects not yet evaluated.', 'Whether two independent boundary implementations are the root cause (R-6) remains a hypothesis.'],
      consequence_chain: {
        chain_ref: 'CC-1', repository_ref: REPO, action_components: [QUERY_FILE], affected_components: [WIDGET_FILE], via_components: [],
        checks: [DASHBOARD_CHECK], effect: 'regressed', epistemic_status: 'experimentally_supported', link_refs: ['CL-3'],
      },
    },
  ],
  // ADR-0031: patch 1 (A: the shared query) → dashboard totals (B) regressed; experimentally supported by the patch reversal EV-3.
  consequence_chains: [
    {
      id: 'CC-1',
      initial_conditions: { repository_ref: REPO, base_revision: REV_BASE, checks: [{ check: DASHBOARD_CHECK, result: 'pass', evidence_refs: ['EV-3'] }] },
      action: { step_ref: 'S-1', components: [QUERY_FILE], symbols: ['MonthlyActivityQuery'], head_revision: REV_PATCH1, evidence_refs: ['EV-1'] },
      links: [
        {
          id: 'CL-1', kind: 'dependency', from: WIDGET_FILE, to: QUERY_FILE, epistemic_status: 'inferred_mechanism', evidence_refs: [],
          alternative_explanations: ['The widget may reach the data through another query object.'],
          uncertainty: "Stated from the prediction's caller search; no dependency analysis tool ran.", asserted_by: { type: 'agent', id: ENG },
        },
        {
          id: 'CL-2', kind: 'observation', from: DASHBOARD_CHECK, to: DASHBOARD_CHECK, check: DASHBOARD_CHECK, before: 'pass', after: 'fail', effect: 'regressed',
          epistemic_status: 'observed', evidence_refs: ['EV-3'], alternative_explanations: [], uncertainty: 'One run per revision; flakiness is not ruled out.',
          asserted_by: { type: 'tool', id: 'aeos-runner patch-reversal' },
        },
        {
          id: 'CL-3', kind: 'effect', from: 'action', to: WIDGET_FILE, check: DASHBOARD_CHECK, effect: 'regressed', consequence: 'direct', via: ['CL-1'],
          epistemic_status: 'experimentally_supported', evidence_refs: ['EV-3'],
          alternative_explanations: ['Another part of patch 1 than the scope change may be responsible.'],
          uncertainty: 'The reversal isolates patch 1 as a whole on this revision, not which line of it.', asserted_by: { type: 'agent', id: ENG },
        },
        {
          id: 'CL-4', kind: 'mechanism', from: 'action', to: WIDGET_FILE, consequence: 'direct', via: ['CL-1'], epistemic_status: 'inferred_mechanism', evidence_refs: ['EV-3'],
          alternative_explanations: ['Time-zone handling inside the widget rather than the shared scope.'],
          uncertainty: 'Propagation through the shared scope is inferred, not tested.', asserted_by: { type: 'agent', id: ENG },
        },
      ],
      predicted_effects: [{ ref: `${PRED}#PE-2`, target: 'DashboardTotalsWidget', assessment: 'materialized' }],
      corrective_action: { step_ref: 'S-6', summary: 'One shared month-range helper for dashboard and export, with a totals-equivalence test.', evidence_refs: ['EV-6', 'EV-8'] },
      environmental_assumptions: ['Accounts in UTC and UTC+7 time zones', 'Rails 8.1 on Ruby 3.4'],
    },
  ],
  known_limitations: ['R-6 (independent boundary implementations as root cause) remains a hypothesis.'],
  usage: [{ execution_id: null, kind: 'wall_clock_seconds', amount: '42', unit: 's', measurement: 'actual', source: 'runner_measurement', phase: 'storage' }],
  access: { classification: 'internal', visibility: 'company', shareable_across_companies: false },
  retention: { policy: 'experience-default-3y', retain_until: '2029-11-22', legal_hold: false },
  redaction: { applied: true, redactor: 'aeos-redactor@0.0.0-fixture', redacted_kinds: [] },
  provenance: { version: 1, recorded_by: { type: 'system', id: 'runner-capture' }, source: 'synthetic contract fixture', supersedes: null },
};
const episode = seal(episodeBase);

// ---------------------------------------------------------------- write valid
for (const dir of ['impact-prediction.v1', 'execution-metadata.v1', 'experience-episode.v1', 'invalid/impact-prediction.v1', 'invalid/execution-metadata.v1', 'invalid/experience-episode.v1', 'invariant-violations']) {
  rmSync(join(examples, dir), { recursive: true, force: true });
}
write(join(examples, 'impact-prediction.v1/medium-risk-scope-change.json'), prediction);
write(join(examples, 'execution-metadata.v1/claude-code-session.json'), engineerMetadata);
write(join(examples, 'execution-metadata.v1/qa-session.json'), qaMetadata);
write(join(examples, 'experience-episode.v1/chain-a-b-c.json'), episode);

// ------------------------------------------------------- schema-invalid cases
// expected.json: case file → JSON pointer (instancePath prefix) of an expected schema error.
const invalid = (stem: string, cases: Record<string, [Json, string]>) => {
  const expected: Record<string, string> = {};
  for (const [name, [doc, path]] of Object.entries(cases)) {
    write(join(examples, 'invalid', stem, `${name}.json`), doc);
    expected[`${name}.json`] = path;
  }
  write(join(examples, 'invalid', stem, 'expected.json'), expected);
};
const mutate = (doc: Json, change: (d: Json) => void, reseal = true) => {
  const copy = clone(doc);
  change(copy);
  return reseal && copy.seal ? seal(copy) : copy;
};

invalid('impact-prediction.v1', {
  'medium-risk-light-depth': [mutate(prediction, (d) => { d.depth = 'light'; }), '/depth'],
  'timestamp-with-offset': [mutate(prediction, (d) => { d.recorded_at = '2026-11-22T16:00:00+07:00'; }), '/recorded_at'],
  'fractional-seconds': [mutate(prediction, (d) => { d.recorded_at = '2026-11-22T09:00:00.000Z'; }), '/recorded_at'],
  'high-risk-without-invariants': [mutate(prediction, (d) => { d.risk_level = 'high'; d.depth = 'deep'; d.invariants_at_risk = []; d.existing_tests = []; d.missing_tests = []; }), '/invariants_at_risk'],
});

invalid('execution-metadata.v1', {
  'estimate-labelled-as-telemetry': [mutate(engineerMetadata, (d) => { d.usage[0] = { ...d.usage[0], kind: 'input_tokens', source: 'provider_telemetry', measurement: 'estimated', rate_card_ref: 'anthropic-2026-11' }; }), '/usage/0'],
  'credentials-in-repository-ref': [mutate(engineerMetadata, (d) => { d.repository.ref = 'https://user:token@github.com/example/member-reports'; }), '/repository/ref'],
  'token-query-in-repository-ref': [mutate(engineerMetadata, (d) => { d.repository.ref = 'github.com/example/member-reports?access_token=abc'; }), '/repository/ref'],
  'unlisted-model-parameter': [mutate(engineerMetadata, (d) => { d.model.parameters = { api_key: 'redacted' }; }), '/model/parameters'],
  'unknown-amount-as-zero': [mutate(engineerMetadata, (d) => { d.usage[3].amount = '0'; }), '/usage/3/amount'],
  'estimate-without-rate-card': [mutate(engineerMetadata, (d) => { d.usage[0] = { ...d.usage[0], measurement: 'estimated', source: 'control_plane_estimate' }; }), '/usage/0'],
  'actual-cost-from-runner': [mutate(engineerMetadata, (d) => { d.usage.push({ kind: 'cost', amount: '0.42', unit: 'USD', measurement: 'actual', source: 'runner_measurement', phase: 'inference' }); }), '/usage/4/source'],
  'unnormalized-decimal': [mutate(engineerMetadata, (d) => { d.usage[0].amount = '1260.0'; }), '/usage/0/amount'],
  'skip-experience-with-refs': [mutate(engineerMetadata, (d) => { d.harness.memory_mode = 'episodic'; d.harness.experience_refs = [{ kind: 'episode', id: episode.id, version: 1, digest: episode.seal.digest, disclosure_level: 'insight' }]; }), '/harness/experience_refs'],
  'research-without-experiment': [mutate(engineerMetadata, (d) => { d.research.data_origin = 'research'; }), '/research/experiment_id'],
  'model-capability-unpinned': [mutate(engineerMetadata, (d) => { d.research = { data_origin: 'research', experiment_id: 'exp-a', condition: 'with-experience', track: 'model_capability', seed: 7 }; }), '/model/pinned'],
  'seed-beyond-safe-integer': [mutate(engineerMetadata, (d) => { d.research.seed = 1152921504606846976; }), '/research/seed'],
});

invalid('experience-episode.v1', {
  'supported-cause-without-evidence': [mutate(episode, (d) => { d.relations[1].evidence_refs = []; }), '/relations/1/evidence_refs'],
  'temporal-order-claimed-as-cause': [mutate(episode, (d) => { d.relations[0].evidence_level = 'supported'; }), '/relations/0/evidence_level'],
  'lesson-promoted-inside-episode': [mutate(episode, (d) => { d.candidate_lessons[0].status = 'promoted'; }), '/candidate_lessons/0/status'],
  'accepted-without-verifier': [mutate(episode, (d) => { d.outcome.verified_by = null; }), '/outcome/verified_by'],
  'medium-risk-without-predictions': [mutate(episode, (d) => { d.predictions = []; }), '/predictions'],
  'generalizes-to-marked-supported': [mutate(episode, (d) => { d.relations.push({ id: 'R-10', type: 'generalizes_to', from: { kind: 'lesson', ref: 'L-1' }, to: { kind: 'component', ref: 'any shared scope' }, evidence_level: 'supported', evidence_refs: ['EV-1'], rationale: 'Seems general.', asserted_by: { type: 'agent', id: ENG } }); }), '/relations/9/evidence_level'],
  'strong-evidence-without-digest': [mutate(episode, (d) => { d.evidence[4].digest = null; }), '/evidence/4/digest'],
  'strong-evidence-from-agent-statement': [mutate(episode, (d) => { d.evidence[4].produced_by = { type: 'agent', execution_id: EXEC1, tool: null }; }), '/evidence/4/produced_by/type'],
  'patch-reversal-without-paired-runs': [mutate(episode, (d) => { delete d.evidence[2].paired_runs; }), '/evidence/2'],
  'unqualified-invariant-node': [mutate(episode, (d) => { d.relations[2].to.ref = 'INV-1'; }), '/relations/2/to/ref'],
  'unpredicted-assessment-pointing-at-effect': [mutate(episode, (d) => { d.prediction_assessments[2].ref = `${PRED}#PE-1`; }), '/prediction_assessments/2/ref'],
  'pass-without-evidence': [mutate(episode, (d) => { d.outcome.verification[0].evidence_refs = []; }), '/outcome/verification/0/evidence_refs'],
  'work-order-visibility-without-work-order': [mutate(episode, (d) => { d.access.visibility = 'work_order'; d.scope.work_order_id = null; }), '/scope/work_order_id'],
  'confidential-shared-across-companies': [mutate(episode, (d) => { d.access = { classification: 'confidential', visibility: 'enterprise', shareable_across_companies: true }; }), '/access/shareable_across_companies'],
  'production-without-redaction': [mutate(episode, (d) => { d.data_origin = 'production'; d.redaction = { applied: false, redactor: null, redacted_kinds: [] }; }), '/redaction/applied'],
  'indefinite-retention-without-hold': [mutate(episode, (d) => { d.retention.retain_until = null; }), '/retention'],
  'execution-usage-restated': [mutate(episode, (d) => { d.usage[0].phase = 'rework'; }), '/usage/0/phase'],
  'unpinned-execution-metadata': [mutate(episode, (d) => { d.executions[1].metadata_digest = null; }), '/executions/1/metadata_digest'],
  'non-utc-timestamp': [mutate(episode, (d) => { d.timeline[0].at = '2026-11-22T16:05:00+07:00'; }), '/timeline/0/at'],
  'chain-link-unknown-status': [mutate(episode, (d) => { d.consequence_chains[0].links[2].epistemic_status = 'proven'; }), '/consequence_chains/0/links/2/epistemic_status'],
  'chain-claim-free-form-field': [mutate(episode, (d) => { d.candidate_lessons[0].consequence_chain.instruction = 'always run every test'; }), '/candidate_lessons/0/consequence_chain'],
});

// ---------------------------------------------------------- invariant cases
// Each case is schema-valid; only the named invariants fail. expected.json: case → sorted codes.
const violations: Record<string, Record<string, [Json, string[]]>> = { 'impact-prediction.v1': {}, 'execution-metadata.v1': {}, 'experience-episode.v1': {} };
const episodeCase = (name: string, codes: string[], change: (c: { episode: Json; predictions: Json[]; metadata: Json[] }) => void) => {
  const context = { episode: clone(episodeBase), predictions: [clone(prediction)], metadata: [clone(engineerMetadata), clone(qaMetadata)] };
  change(context);
  context.episode.executions.forEach((ref: Json) => {
    const metadata = context.metadata.find((m) => m.execution_id === ref.execution_id);
    if (metadata && ref.metadata_digest === 'RECOMPUTE') ref.metadata_digest = digestOf(metadata);
  });
  const sealedEpisode = context.episode.seal ? context.episode : seal(context.episode);
  violations['experience-episode.v1'][name] = [{ episode: sealedEpisode, predictions: context.predictions, metadata: context.metadata }, codes];
};
const resealPrediction = (c: { episode: Json; predictions: Json[] }, change: (p: Json) => void, updateRef = true) => {
  const p = clone(c.predictions[0]);
  change(p);
  c.predictions[0] = seal(p);
  if (updateRef) c.episode.predictions[0].digest = c.predictions[0].seal.digest;
};

episodeCase('late-prediction', ['prediction.late'], (c) => { resealPrediction(c, (p) => { p.recorded_at = '2026-11-22T09:06:00Z'; }); c.episode.predictions[0].recorded_at = '2026-11-22T09:06:00Z'; });
episodeCase('reference-recorded-at-mismatch', ['prediction.recorded_at_mismatch'], (c) => { c.episode.predictions[0].recorded_at = '2026-11-22T08:59:00Z'; });
episodeCase('resealed-rewrite-after-outcome', ['prediction.late', 'prediction.recorded_at_mismatch'], (c) => resealPrediction(c, (p) => { p.recorded_at = '2026-11-22T09:10:00Z'; p.predicted_effects[1].effect = 'Dashboard totals WILL drop for the last day of the month.'; p.predicted_effects[1].likelihood = 'high'; }));
episodeCase('received-after-first-change', ['prediction.received_late'], (c) => { c.episode.predictions[0].received_at = '2026-11-22T09:06:00Z'; });
episodeCase('prediction-from-another-execution', ['prediction.execution_not_in_episode'], (c) => resealPrediction(c, (p) => { p.scope.execution_id = '0193f3a0-0000-7000-8000-0000000000e9'; }));
episodeCase('prediction-from-another-tenant', ['tenant.mismatch'], (c) => resealPrediction(c, (p) => { p.scope.enterprise_id = OTHER_ENT; }));
episodeCase('prediction-risk-below-governing', ['prediction.risk_below_governing'], (c) => { c.episode.governing_risk = 'high'; });
episodeCase('prediction-not-provided', ['prediction.not_found', 'reference.unknown_prediction_node'], (c) => { c.predictions = []; });
episodeCase('self-verification-via-reviewer-label', ['verification.pass_without_verifier_evidence', 'verification.self_verified'], (c) => { c.episode.agents[0].participation = 'reviewer'; c.episode.outcome.verified_by = ENG; });
episodeCase('verifier-not-in-agents', ['verification.pass_without_verifier_evidence', 'verification.verifier_not_reviewer'], (c) => { c.episode.outcome.verified_by = 'software.quality-engineering.unknown-reviewer'; });
episodeCase('pass-on-author-evidence', ['verification.pass_without_verifier_evidence'], (c) => { c.episode.outcome.verification[0].evidence_refs = ['EV-2']; });
episodeCase('criterion-without-result', ['verification.missing_result'], (c) => { c.episode.problem.requirement_refs.push('AC-2'); });
episodeCase('agent-asserted-cause-without-tool-evidence', ['causal.agent_assertion_without_tool_evidence'], (c) => {
  c.episode.evidence.push({ id: 'EV-9', kind: 'review', ref: 'artifact://wo-0001/note-9.md', digest: null, command: null, exit_code: null, summary: 'Engineer believes patch 1 broke the invariant', captured_at: '2026-11-22T09:16:00Z', produced_by: { type: 'agent', execution_id: EXEC1, tool: null } });
  c.episode.relations[2].evidence_refs = ['EV-9'];
});
episodeCase('external-text-as-causal-support', ['causal.external_evidence'], (c) => {
  c.episode.evidence.push({ id: 'EV-9', kind: 'log_excerpt', ref: 'https://forum.example.com/thread/42', digest: null, command: null, exit_code: null, summary: 'Forum post claiming the same failure', captured_at: '2026-11-22T09:16:00Z', produced_by: { type: 'external', execution_id: null, tool: null } });
  c.episode.relations[2].evidence_refs = ['EV-3', 'EV-9'];
});
episodeCase('weak-evidence-for-supported-cause', ['causal.weak_evidence'], (c) => { c.episode.relations[1].evidence_refs = ['EV-2']; c.episode.prediction_assessments[1].evidence_refs = ['EV-2']; });
episodeCase('strong-evidence-captured-before-step', ['evidence.captured_before_step'], (c) => { c.episode.evidence[2].captured_at = '2026-11-22T09:04:00Z'; });
episodeCase('paired-runs-without-differing-outcomes', ['evidence.paired_runs_invalid'], (c) => { c.episode.evidence[7].paired_runs.forEach((run: Json) => { run.exit_code = 0; }); });
episodeCase('lesson-overstated', ['lesson.overstated'], (c) => { c.episode.candidate_lessons[0].supporting_relations = ['R-3', 'R-7']; });
episodeCase('lesson-cites-unknown-evidence', ['reference.unknown_evidence'], (c) => {
  Object.assign(c.episode.candidate_lessons[0], { context: 'CSV export of member reports for large accounts.', consequence: 'Export completed after the date-range scope was added.', uncertainty: 'One repository; untested on other report types.', evidence_refs: ['EV-3', 'EV-42'] });
});
episodeCase('applied-experience-mismatch', ['experience.applied_mismatch'], (c) => {
  // The episode claims a lesson was supplied to EXEC1, but EXEC1's pinned metadata says no experience was given.
  c.episode.applied_experience = [{
    execution_id: EXEC1,
    context_packet: { id: '0193f3a0-0000-7000-8000-0000000000c9', digest: hash('context-packet') },
    supplied_digest: hash('supplied-context'),
    memory_mode: 'consequence_aware',
    skip_experience: false,
    refs: [{ kind: 'lesson', id: '0193f3a0-0000-7000-8000-0000000000d1', version: 1, digest: hash('lesson'), disclosure_level: 'insight' }],
  }];
});
episodeCase('regression-without-assessment', ['assessment.regression_unaccounted'], (c) => { c.episode.prediction_assessments.splice(2, 1); });
episodeCase('resolved-without-resolution', ['regression.resolved_without_resolution'], (c) => { c.episode.relations.splice(7, 1); c.episode.regressions[1].related_relations = ['R-4', 'R-5', 'R-6']; });
episodeCase('accepted-with-open-regression', ['outcome.open_regressions'], (c) => { c.episode.regressions[1].status = 'open'; });
episodeCase('duplicate-evidence-id', ['ids.duplicate'], (c) => { c.episode.evidence.push({ ...clone(c.episode.evidence[6]) }); });
episodeCase('unfinished-metadata-referenced', ['metadata.unfinished'], (c) => { c.metadata[1].ended_at = null; c.episode.executions[1].metadata_digest = 'RECOMPUTE'; });
episodeCase('metadata-digest-mismatch', ['metadata.digest_mismatch'], (c) => { c.metadata[1].usage[0].amount = '901'; });
episodeCase('metadata-from-another-tenant', ['tenant.mismatch'], (c) => { c.metadata[1].scope.enterprise_id = OTHER_ENT; c.episode.executions[1].metadata_digest = 'RECOMPUTE'; });
episodeCase('timeline-out-of-order', ['timeline.out_of_order'], (c) => { c.episode.timeline[1].at = '2026-11-22T09:04:00Z'; });
episodeCase('unknown-predicted-effect', ['reference.unknown_prediction_node'], (c) => { c.episode.prediction_assessments[0].ref = `${PRED}#PE-9`; });
episodeCase('secret-in-evidence-command', ['secret.detected'], (c) => { c.episode.evidence[1].command = 'DATABASE_URL=postgres://app:hunter2@db/prod bin/rails test'; });
episodeCase('edited-without-reseal', ['episode.seal_mismatch'], (c) => { c.episode = seal(c.episode); c.episode.timeline[0].summary = 'Changed MonthlyActivityQuery (summary edited after sealing).'; });
// Consequence chains (ADR-0031): a status is never claimed without the evidence it needs.
episodeCase('chain-experimental-without-reversal', ['chain.experimental_without_reversal'], (c) => { c.episode.consequence_chains[0].links[2].evidence_refs = ['EV-2']; });
episodeCase('chain-correlated-without-paired-evidence', ['chain.claim_overstated', 'chain.correlation_without_paired_evidence'], (c) => {
  Object.assign(c.episode.consequence_chains[0].links[2], { epistemic_status: 'correlated', evidence_refs: ['EV-2'] });
});
episodeCase('chain-mechanism-overstated', ['chain.status_not_allowed'], (c) => { c.episode.consequence_chains[0].links[3].epistemic_status = 'experimentally_supported'; });
episodeCase('chain-dependency-observed-without-analysis', ['chain.status_without_tool_evidence'], (c) => { c.episode.consequence_chains[0].links[0].epistemic_status = 'observed'; });
episodeCase('chain-inference-without-alternatives', ['chain.alternatives_missing'], (c) => { c.episode.consequence_chains[0].links[3].alternative_explanations = []; });
episodeCase('chain-indirect-without-path', ['chain.path_invalid'], (c) => { c.episode.consequence_chains[0].links[2].consequence = 'indirect'; });
episodeCase('chain-unknown-action-step', ['chain.unknown_reference'], (c) => { c.episode.consequence_chains[0].action.step_ref = 'S-9'; });

violations['impact-prediction.v1']['seal-mismatch'] = [{ prediction: { ...clone(prediction), uncertainty: 'Edited after sealing: nothing was uncertain.' } }, ['prediction.seal_mismatch']];
violations['impact-prediction.v1']['dangling-test-reference'] = [{ prediction: seal({ ...clone(prediction), existing_tests: [{ ref: 'test/integration/monthly_report_export_test.rb', covers: ['PE-9'] }] }) }, ['prediction.dangling_reference']];
violations['impact-prediction.v1']['secret-in-prediction-text'] = [{ prediction: seal({ ...clone(prediction), uncertainty: 'Ran with export ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123 set.' }) }, ['secret.detected']];
violations['execution-metadata.v1']['secret-in-model-parameters'] = [{ metadata: mutate(engineerMetadata, (d) => { d.model.parameters.stop = 'Bearer abcdefghijklmnopqrstuvwxyz012345'; }) }, ['secret.detected']];
violations['execution-metadata.v1']['ended-before-started'] = [{ metadata: mutate(engineerMetadata, (d) => { d.ended_at = '2026-11-22T08:00:00Z'; }) }, ['metadata.ended_before_started']];

for (const [stem, cases] of Object.entries(violations)) {
  const expected: Record<string, string[]> = {};
  for (const [name, [doc, codes]] of Object.entries(cases)) {
    write(join(examples, 'invariant-violations', stem, `${name}.json`), doc);
    expected[`${name}.json`] = [...codes].sort();
  }
  write(join(examples, 'invariant-violations', stem, 'expected.json'), expected);
}

// ------------------------------------------------------ impact-analysis skill
// Skill evaluation inputs derive from the same prediction; regenerated so seals stay valid.
write(join(skillDir, 'references/prediction-example.json'), prediction);
write(join(skillDir, 'evals/valid-medium-risk.json'), prediction);
write(join(skillDir, 'evals/seal-mismatch.json'), { ...clone(prediction), predicted_effects: prediction.predicted_effects.map((e: Json, i: number) => (i === 1 ? { ...e, likelihood: 'high', effect: 'Dashboard totals WILL drop (edited after the outcome).' } : e)) });
write(join(skillDir, 'evals/unknown-reference.json'), seal({ ...clone(prediction), existing_tests: [{ ref: 'test/integration/monthly_report_export_test.rb', covers: ['PE-1', 'PE-9'] }] }));
write(join(skillDir, 'evals/unsupported-high-likelihood.json'), seal({ ...clone(prediction), predicted_effects: prediction.predicted_effects.map((e: Json, i: number) => (i === 0 ? { ...e, evidence_refs: [] } : e)) }));
write(join(skillDir, 'evals/untested-effect.json'), seal({ ...clone(prediction), missing_tests: [{ description: 'Totals-equivalence test between dashboard widget and CSV export', would_detect: ['INV-1'] }] }));

console.log(`prediction ${prediction.seal.digest}\nepisode ${episode.seal.digest}`);
