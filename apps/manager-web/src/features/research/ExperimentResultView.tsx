import { Download } from 'lucide-react';
import { useId, useMemo } from 'react';
import type { ResearchExperimentRecord, ResearchExperimentResult } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import tableStyles from '../../components/Table.module.css';
import styles from './ResearchPage.module.css';

type Run = ResearchExperimentResult['runs'][number];
type AnalysisStatus = ResearchExperimentResult['analysis']['status'];

const statusTone: Record<AnalysisStatus, BadgeTone> = {
  positive: 'success',
  negative: 'danger',
  inconclusive: 'neutral',
  not_evaluable: 'outline',
};

const RUN_STATUS_LABEL: Record<Run['status'], string> = {
  completed: 'Completed',
  engineer_unsuccessful: 'Engineer unsuccessful',
  harness_error: 'Harness error',
  not_run: 'Not run',
};

/** Narrows the stored `results` to an experiment-result.v1 document (core-api validates it on write). */
export function asExperimentResult(results: ResearchExperimentRecord['results']): ResearchExperimentResult | null {
  return 'schema' in results && results.schema === 'aeos.experiment-result/v1' ? (results as ResearchExperimentResult) : null;
}

const dash = (value: string | number | null | undefined) => (value === null || value === undefined || value === '' ? '—' : String(value));
const shortDigest = (digest: string) => `${digest.replace(/^sha256:/, '').slice(0, 12)}…`;

function sumUsage(run: Run, kind: string, measurement?: string): number | null {
  const items = run.usage.filter((u) => u.kind === kind && u.amount !== null && (!measurement || u.measurement === measurement));
  return items.length === 0 ? null : items.reduce((sum, u) => sum + Number(u.amount), 0);
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Raw run rows as CSV, built only from the recorded result (no recomputation). */
export function runsCsv(result: ResearchExperimentResult): string {
  const header = ['sequence', 'task_id', 'condition', 'arm', 'status', 'oracle_passed', 'oracle_regressions', 'qa_verdict', 'experience_refs', 'experience_source_tasks', 'input_tokens', 'output_tokens', 'cost_usd_estimated', 'wall_clock_seconds', 'failure'];
  const rows = result.runs.map((run) =>
    [
      run.sequence,
      run.task_id,
      run.condition,
      run.arm,
      run.status,
      run.oracle.passed,
      run.oracle.regressions,
      run.pipeline.qa_verdict,
      run.experience.refs.length,
      run.experience.source_task_ids.join(' '),
      sumUsage(run, 'input_tokens'),
      sumUsage(run, 'output_tokens'),
      sumUsage(run, 'cost', 'estimated'),
      run.wall_clock_seconds,
      run.failure,
    ]
      .map(csvCell)
      .join(','),
  );
  return `${[header.join(','), ...rows].join('\n')}\n`;
}

function dataHref(mime: string, content: string): string {
  return `data:${mime};charset=utf-8,${encodeURIComponent(content)}`;
}

export function ExperimentResultView({ experimentId, result }: { experimentId: string; result: ResearchExperimentResult }) {
  const armsId = useId();
  const comparisonsId = useId();
  const runsId = useId();
  const fixture = result.evidence_class === 'test_fixture';
  const downloads = useMemo(
    () => ({ json: dataHref('application/json', `${JSON.stringify(result, null, 2)}\n`), csv: dataHref('text/csv', runsCsv(result)) }),
    [result],
  );
  const { summary, analysis } = result;

  return (
    <div className={styles.result}>
      <div className={styles.resultHeader}>
        {fixture ? (
          <Badge tone="warning" title="Produced by the deterministic test double to exercise the harness">
            Test fixture — not a finding
          </Badge>
        ) : (
          <Badge tone="success" title="Every row comes from an executed run">
            Executed runs
          </Badge>
        )}
        <Badge tone={statusTone[analysis.status]}>Analysis: {analysis.status.replaceAll('_', ' ')}</Badge>
        <span className={styles.muted}>
          {summary.runs_executed} of {summary.runs_planned} planned runs executed
          {summary.runs_not_run > 0 ? ` · ${summary.runs_not_run} not run` : ''}
          {summary.runs_harness_error > 0 ? ` · ${summary.runs_harness_error} harness errors` : ''} · stop reason {summary.stop_reason.replaceAll('_', ' ')}
        </span>
      </div>
      <p className={styles.rationale}>{analysis.status_rationale}</p>
      <dl className={styles.meta}>
        <div>
          <dt>Dataset</dt>
          <dd title={result.dataset.digest}>
            {result.dataset.name}@{result.dataset.version} · {shortDigest(result.dataset.digest)}
          </dd>
        </div>
        <div>
          <dt>Model</dt>
          <dd>
            {result.runner.model_requested} → {result.runner.models_resolved.length > 0 ? result.runner.models_resolved.join(', ') : 'none resolved'}
          </dd>
        </div>
        <div>
          <dt>Runner</dt>
          <dd>
            {result.runner.executor} · planning {result.runner.planning} · commands in {result.runner.command_isolation} · code {result.runner.code_revision.slice(0, 7)}
          </dd>
        </div>
        <div>
          <dt>Independent unit</dt>
          <dd>
            {analysis.statistics.independent_unit} · Clopper–Pearson 95% · paired bootstrap 95% · exact sign test
          </dd>
        </div>
      </dl>

      <h4 id={armsId} className={styles.sectionTitle}>
        Conditions (hidden-oracle outcomes)
      </h4>
      <div className={tableStyles.wrap}>
        <table className={tableStyles.table} aria-labelledby={armsId}>
          <thead>
            <tr>
              <th scope="col">Condition</th>
              <th scope="col">Runs</th>
              <th scope="col">Accepted</th>
              <th scope="col">Rate [95% CI]</th>
              <th scope="col">Runs with regressions</th>
              <th scope="col">Retention kept</th>
              <th scope="col">Tokens in / cached / out</th>
              <th scope="col">Cost USD (estimated)</th>
            </tr>
          </thead>
          <tbody>
            {analysis.arms.map((arm) => (
              <tr key={arm.condition}>
                <th scope="row">
                  {arm.condition} <span className={styles.muted}>({arm.arm.replaceAll('_', ' ')})</span>
                </th>
                <td>{arm.runs_executed}</td>
                <td>{arm.accepted}</td>
                <td>
                  {dash(arm.accepted_rate)}
                  {arm.accepted_rate_ci95 ? ` [${arm.accepted_rate_ci95.lower}, ${arm.accepted_rate_ci95.upper}]` : ''}
                </td>
                <td>
                  {arm.regression_runs}/{arm.runs_executed}
                </td>
                <td>
                  {arm.retention_checks_kept}/{arm.retention_checks}
                </td>
                <td>
                  {arm.tokens.input} / {arm.tokens.cached_input} / {arm.tokens.output}
                </td>
                <td>{arm.cost_usd.estimated}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h4 id={comparisonsId} className={styles.sectionTitle}>
        Against the no-memory baseline
      </h4>
      <div className={tableStyles.wrap}>
        <table className={tableStyles.table} aria-labelledby={comparisonsId}>
          <thead>
            <tr>
              <th scope="col">Treatment</th>
              <th scope="col">Paired units</th>
              <th scope="col">Experience gain [95% CI]</th>
              <th scope="col">Exact p (better / worse)</th>
              <th scope="col">Transfer gain (units)</th>
              <th scope="col">Negative transfer</th>
              <th scope="col">Incremental cost USD</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {analysis.comparisons.map((comparison) => (
              <tr key={comparison.treatment}>
                <th scope="row">{comparison.treatment}</th>
                <td>{comparison.paired_units}</td>
                <td>
                  {dash(comparison.experience_gain)}
                  {comparison.ci95 ? ` [${comparison.ci95.lower}, ${comparison.ci95.upper}]` : ''}
                </td>
                <td>
                  {dash(comparison.exact_test.p_value)} ({comparison.exact_test.treatment_only} / {comparison.exact_test.baseline_only})
                </td>
                <td>
                  {dash(comparison.transfer_gain)} ({comparison.transfer_units})
                </td>
                <td>
                  {comparison.negative_transfer_units}/{comparison.paired_units}
                </td>
                <td>{dash(comparison.incremental_cost_usd)}</td>
                <td title={comparison.rationale}>{comparison.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h4 id={runsId} className={styles.sectionTitle}>
        Raw runs
      </h4>
      <div className={tableStyles.wrap}>
        <table className={tableStyles.table} aria-labelledby={runsId}>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Task</th>
              <th scope="col">Condition</th>
              <th scope="col">Status</th>
              <th scope="col">Oracle</th>
              <th scope="col">Regressions</th>
              <th scope="col">QA verdict</th>
              <th scope="col">Experience (sources)</th>
              <th scope="col">Cost USD (est.)</th>
              <th scope="col">Wall s</th>
            </tr>
          </thead>
          <tbody>
            {result.runs.map((run) => (
              <tr key={run.run_id}>
                <td>{run.sequence}</td>
                <td>
                  {run.task_id}
                  {run.transfer ? <span className={styles.muted}> (transfer)</span> : null}
                </td>
                <td>{run.condition}</td>
                <td title={run.failure ?? undefined}>{RUN_STATUS_LABEL[run.status]}</td>
                <td>{run.oracle.passed === null ? '—' : run.oracle.passed ? 'pass' : 'fail'}</td>
                <td>{dash(run.oracle.regressions)}</td>
                <td>{dash(run.pipeline.qa_verdict)}</td>
                <td>{run.experience.refs.length > 0 ? `${run.experience.refs.length} ${run.experience.memory_mode.replaceAll('_', ' ')} (${run.experience.source_task_ids.join(', ')})` : 'none'}</td>
                <td>{dash(sumUsage(run, 'cost', 'estimated')?.toFixed(4))}</td>
                <td>{dash(run.wall_clock_seconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={styles.downloads}>
        <a className={styles.download} href={downloads.json} download={`${experimentId}-result.json`}>
          <Download aria-hidden size={14} /> Export result JSON
        </a>
        <a className={styles.download} href={downloads.csv} download={`${experimentId}-runs.csv`}>
          <Download aria-hidden size={14} /> Export runs CSV
        </a>
      </div>

      <h4 className={styles.sectionTitle}>Limitations</h4>
      <ul className={styles.limitations}>
        {result.limitations.map((limitation) => (
          <li key={limitation}>{limitation}</li>
        ))}
      </ul>
    </div>
  );
}
