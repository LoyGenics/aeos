import type {
  RegistryGoldenPath,
  RegistryStandard,
  SkillStatus,
  SkillTrust,
  StandardKind,
  StandardStatus,
} from '../../api/types';
import type { BadgeTone } from '../../components/Badge';

export const standardStatusMeta: Record<StandardStatus, { label: string; tone: BadgeTone; meaning: string }> = {
  enforced: {
    label: 'Enforced',
    tone: 'success',
    meaning: 'An automated check runs in CI wherever the standard applies.',
  },
  documented: {
    label: 'Documented',
    tone: 'neutral',
    meaning: 'Guidance only. No automated check runs, so compliance is not verified.',
  },
  proposed: {
    label: 'Proposed',
    tone: 'outline',
    meaning: 'Not yet adopted. Listed for review; not a requirement.',
  },
};

export const standardKindMeta: Record<StandardKind, { label: string; plural: string; meaning: string }> = {
  policy: { label: 'Policy', plural: 'Policies', meaning: 'Mandatory whenever it applies.' },
  rule: { label: 'Rule', plural: 'Rules', meaning: 'A convention for a specific context.' },
};

export const skillStatusMeta: Record<SkillStatus, { label: string; tone: BadgeTone; meaning: string }> = {
  candidate: {
    label: 'Candidate',
    tone: 'outline',
    meaning: 'Not verified. Becomes verified only with recorded evaluations of real agent outputs.',
  },
  verified: {
    label: 'Verified',
    tone: 'success',
    meaning: 'Verified with recorded evaluations of real agent outputs.',
  },
  deprecated: { label: 'Deprecated', tone: 'warning', meaning: 'Kept for history; do not use for new work.' },
};

export const skillTrustMeta: Record<SkillTrust, { label: string; tone: BadgeTone }> = {
  internal: { label: 'Internal', tone: 'neutral' },
  external_reviewed: { label: 'External · reviewed', tone: 'neutral' },
  external_untrusted: { label: 'External · untrusted', tone: 'danger' },
};

export const goldenPathStatusMeta: Record<
  RegistryGoldenPath['status'],
  { label: string; tone: BadgeTone; meaning: string }
> = {
  candidate: {
    label: 'Candidate',
    tone: 'outline',
    meaning: 'Not yet verified in CI. Becomes verified after its initialization and verification checks pass in CI.',
  },
  verified: {
    label: 'Verified',
    tone: 'success',
    meaning: 'Verified by passing initialization and all verification checks in CI.',
  },
  deprecated: {
    label: 'Deprecated',
    tone: 'warning',
    meaning: 'Kept for history; do not use for new projects.',
  },
};

/** `sha256:1acdf02fbeb7…` — algorithm prefix kept, hex shortened. */
export function shortDigest(digest: string, length = 12): string {
  const [algorithm, hex] = digest.includes(':') ? digest.split(':', 2) : [null, digest];
  const short = (hex ?? '').length > length ? `${(hex ?? '').slice(0, length)}…` : (hex ?? '');
  return algorithm ? `${algorithm}:${short}` : short;
}

function humanize(value: string): string {
  return value.replaceAll('_', ' ').replaceAll('-', ' ');
}

export interface Condition {
  label: string;
  values: string[];
}

const KNOWN_CONDITIONS: { key: string; label: string; format?: (value: string) => string }[] = [
  { key: 'technologies', label: 'Technologies' },
  { key: 'project_types', label: 'Project types', format: humanize },
  { key: 'task_types', label: 'Task types', format: humanize },
  { key: 'roles', label: 'Roles' },
  { key: 'risk_levels', label: 'Risk levels', format: humanize },
];

function stringify(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'name' in value && typeof value.name === 'string') {
    const range = 'range' in value && typeof value.range === 'string' ? ` ${value.range}` : '';
    return `${value.name}${range}`;
  }
  return JSON.stringify(value);
}

/**
 * Turns an `applies_when` object into labelled conditions. Known keys come
 * first in a fixed order; unknown keys (the schema allows them) follow.
 * An empty list means the item always applies.
 */
export function describeAppliesWhen(appliesWhen: Record<string, unknown>): Condition[] {
  const conditions: Condition[] = [];
  const seen = new Set<string>();
  for (const { key, label, format } of KNOWN_CONDITIONS) {
    seen.add(key);
    const value = appliesWhen[key];
    if (!Array.isArray(value) || value.length === 0) continue;
    conditions.push({ label, values: value.map((item) => (format ? format(stringify(item)) : stringify(item))) });
  }
  for (const [key, value] of Object.entries(appliesWhen)) {
    if (seen.has(key) || value === null || value === undefined) continue;
    const values = Array.isArray(value) ? value.map(stringify) : [stringify(value)];
    if (values.length === 0) continue;
    const label = humanize(key);
    conditions.push({ label: label.charAt(0).toUpperCase() + label.slice(1), values });
  }
  return conditions;
}

const shellQuote = (arg: string) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`);

/** Renders an argv array (with its required environment) as a copy-pasteable shell command. */
export function formatCommand(argv: string[], env: Record<string, string> = {}): string {
  const assignments = Object.entries(env).map(([name, value]) => `${name}=${shellQuote(value)}`);
  return [...assignments, ...argv.map(shellQuote)].join(' ');
}

export function isExternalLocation(location: string): boolean {
  return /^https?:\/\//i.test(location);
}

/** Policies first, then rules; API order is kept inside each group. */
export function groupByKind(standards: RegistryStandard[]): { kind: StandardKind; items: RegistryStandard[] }[] {
  return (['policy', 'rule'] as const)
    .map((kind) => ({ kind, items: standards.filter((standard) => standard.kind === kind) }))
    .filter((group) => group.items.length > 0);
}
