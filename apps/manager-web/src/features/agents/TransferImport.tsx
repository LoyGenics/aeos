import { useState, type FormEvent } from 'react';
import { useCompatibilityDryRun, useImportCapabilityPackage } from '../../api/capabilities';
import type { CapabilityCompatibility, CapabilityCompatibilityClass } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { formatProblemError } from '../work/workFormat';
import styles from './SkillsPanel.module.css';

export const compatibilityLabel: Record<CapabilityCompatibilityClass, string> = {
  same_technology: 'Same technology',
  adjacent_technology: 'Adjacent technology',
  cross_technology: 'Cross technology',
  incompatible: 'Incompatible',
};

export const compatibilityTone: Record<CapabilityCompatibilityClass, BadgeTone> = {
  same_technology: 'success',
  adjacent_technology: 'neutral',
  cross_technology: 'warning',
  incompatible: 'danger',
};

/** A transfer's recorded class; transfers imported before ADR-0034 have none. */
export function transferClassLabel(value: CapabilityCompatibilityClass | null | undefined): string {
  return value ? compatibilityLabel[value] : 'Unclassified (imported before compatibility checks)';
}

/** What an import would do for this class (ADR-0034). */
function consequence(compatibility: CapabilityCompatibility): string {
  const withheld = compatibility.withheld?.length ?? 0;
  switch (compatibility.class) {
    case 'incompatible':
      return 'Import is refused for this agent.';
    case 'cross_technology':
      return `Imported as a candidate without ${withheld} technology-specific item(s) of the package. A person recognizes it only on at least 5 held-out Work Orders in the agent's own technology, with 9 of 10 passing.`;
    default:
      return 'Imported as a candidate. A person recognizes it only on the agent’s own held-out work.';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Checks a stored capability package against this agent before a person
 * imports it: the dry run writes nothing and shows the compatibility class
 * and its reasons; the import creates a candidate skill only.
 */
export function TransferImport({ handle }: { handle: string }) {
  const dryRun = useCompatibilityDryRun();
  const importer = useImportCapabilityPackage(handle);
  const [packageRecordId, setPackageRecordId] = useState('');
  const [validation, setValidation] = useState<string | null>(null);
  const evaluation = dryRun.data?.evaluations.find((entry) => entry.recipient_agent.handle === handle) ?? null;
  const checkedId = dryRun.variables?.packageRecordId;
  const compatibility = evaluation?.compatibility ?? null;
  const importable = Boolean(dryRun.isSuccess && checkedId === packageRecordId && evaluation && evaluation.outcome.startsWith('import_as'));
  const failure = dryRun.isError ? dryRun.error : importer.isError ? importer.error : null;
  const problem = failure ? formatProblemError(failure) : null;
  const imported = importer.isSuccess ? importer.data.transfers[0] : null;

  function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = packageRecordId.trim();
    if (!UUID.test(id)) {
      setValidation('Enter the id of a capability package stored here.');
      return;
    }
    setValidation(null);
    importer.reset();
    dryRun.mutate({ packageRecordId: id, agentHandle: handle });
  }

  return (
    <form className={styles.importForm} onSubmit={check} aria-label="Import a capability package">
      <p className={styles.importHint}>
        Check a capability package against this agent before importing it. Nothing is recorded until you import, and an imported
        skill stays a candidate until a person assesses it on the agent’s own held-out work.
      </p>
      <label className={fieldStyles.field}>
        <span className={fieldStyles.label}>Package record id</span>
        <input
          className={fieldStyles.input}
          name="package_record_id"
          value={packageRecordId}
          onChange={(event) => setPackageRecordId(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <div className={styles.importActions}>
        <Button type="submit" disabled={dryRun.isPending}>
          {dryRun.isPending ? 'Checking…' : 'Check compatibility'}
        </Button>
        <Button
          variant="primary"
          disabled={!importable || importer.isPending || importer.isSuccess}
          onClick={() => importer.mutate({ packageRecordId: packageRecordId.trim(), agentHandle: handle })}
        >
          {importer.isPending ? 'Importing…' : 'Import as candidate'}
        </Button>
      </div>
      {validation ? <p className={styles.importAlert} role="alert">{validation}</p> : null}
      {problem ? (
        <p className={styles.importAlert} role="alert">
          {[problem.title, problem.detail].filter(Boolean).join('. ')}
        </p>
      ) : null}
      {evaluation && checkedId === packageRecordId ? (
        <section className={styles.compatibility} aria-label="Compatibility result">
          {compatibility?.class ? (
            <>
              <p>
                <Badge tone={compatibilityTone[compatibility.class]}>{compatibilityLabel[compatibility.class]}</Badge>{' '}
                {dryRun.data?.package.skill_key} for {evaluation.recipient_agent.handle}
              </p>
              <p className={styles.importHint}>{consequence(compatibility)}</p>
              {compatibility.reasons && compatibility.reasons.length > 0 ? (
                <ul className={styles.reasons} aria-label="Compatibility reasons">
                  {compatibility.reasons.map((reason) => (
                    <li key={`${reason.code}:${reason.subject ?? ''}`}>
                      <code>{reason.code}</code> ({reason.effect}) — {reason.message}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.importHint}>No differences recorded.</p>
              )}
            </>
          ) : (
            <p className={styles.importHint}>Not importable for this agent: {evaluation.skip_reason ?? 'skipped'}.</p>
          )}
        </section>
      ) : null}
      {imported ? (
        <p className={styles.importHint} role="status">
          Imported as a {imported.recipient_skill_status} skill ({transferClassLabel(imported.compatibility_class)}).
        </p>
      ) : null}
    </form>
  );
}
