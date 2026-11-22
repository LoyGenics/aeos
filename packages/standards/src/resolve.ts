import semver from 'semver';
import { compareAscii } from './registry.ts';
import type { AppliesWhen, Registry, Resolution, ResolveContext, Skill, Standard } from './types.ts';

/**
 * Standards Resolver (master prompt §5.3): selects the standards and skills
 * relevant to one task in one repository, and explains every inclusion and
 * exclusion. Pure function of (registry, context).
 *
 * Semantics
 * - A standard applies when every dimension present in `applies_when` matches
 *   (AND across dimensions, OR within one). An omitted dimension matches all.
 * - Unspecified task types or role in the context mean "repository-wide
 *   instructions": task- and role-specific standards are included.
 * - Unknown technology versions match (conservative) and say so.
 * - Policies cannot be excluded by constraints; rules can, with a reason.
 * - Deprecated standards are never included; `proposed` ones only when
 *   explicitly included.
 * - Dependencies of included standards are included.
 */
export function resolveStandards(registry: Registry, context: ResolveContext): Resolution {
  const byId = new Map(registry.standards.map((s) => [s.id, s]));
  const include = new Set(context.include ?? []);
  const exclude = new Set(context.exclude ?? []);
  const errors: string[] = [];
  for (const id of [...include, ...exclude]) if (!byId.has(id)) errors.push(`unknown standard ${id} in constraints`);

  const selected = new Map<string, string[]>();
  const excluded = new Map<string, string>();

  for (const standard of registry.standards) {
    if (standard.deprecated) {
      excluded.set(standard.id, `deprecated${standard.superseded_by ? `, superseded by ${standard.superseded_by}` : ''}`);
      continue;
    }
    const match = matches(standard.applies_when, context);
    if (include.has(standard.id) && !match.ok) {
      selected.set(standard.id, ['explicitly included by task constraints']);
      continue;
    }
    if (!match.ok) {
      excluded.set(standard.id, match.reason);
      continue;
    }
    if (standard.verification_status === 'proposed' && !include.has(standard.id)) {
      excluded.set(standard.id, 'proposed standard (not yet adopted); include explicitly to apply it');
      continue;
    }
    if (exclude.has(standard.id)) {
      if (standard.kind === 'policy') {
        errors.push(`policy ${standard.id} cannot be excluded`);
      } else {
        excluded.set(standard.id, 'excluded by task constraints');
        continue;
      }
    }
    selected.set(standard.id, match.reasons);
  }

  // Pull in dependencies (transitively) of selected standards.
  const queue = [...selected.keys()];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    for (const dep of byId.get(id)?.dependencies ?? []) {
      if (selected.has(dep)) continue;
      selected.set(dep, [`required by ${id}`]);
      excluded.delete(dep);
      queue.push(dep);
    }
  }

  const standards = [...selected.entries()]
    .map(([id, reasons]) => ({ standard: byId.get(id) as Standard, reasons }))
    .sort((a, b) => orderKey(a.standard).localeCompare(orderKey(b.standard)));

  const skills: Resolution['skills'] = [];
  const skippedSkills: Resolution['skippedSkills'] = [];
  for (const skill of registry.skills) {
    const verdict = skillApplies(skill, context);
    if (verdict.ok) skills.push({ skill, reasons: verdict.reasons });
    else skippedSkills.push({ key: skill.manifest.key, reason: verdict.reason });
  }

  return {
    context,
    standards,
    excluded: [...excluded.entries()].map(([id, reason]) => ({ id, reason })).sort((a, b) => compareAscii(a.id, b.id)),
    skills: skills.sort((a, b) => compareAscii(a.skill.manifest.key, b.skill.manifest.key)),
    skippedSkills,
    errors,
  };
}

type Match = { ok: true; reasons: string[] } | { ok: false; reason: string };

function matches(when: AppliesWhen, context: ResolveContext): Match {
  const reasons: string[] = [];

  if (when.technologies && when.technologies.length > 0) {
    const hits: string[] = [];
    const misses: string[] = [];
    for (const condition of when.technologies) {
      const tech = context.technologies.find((t) => t.name === condition.name);
      if (!tech) continue;
      if (!condition.range) {
        hits.push(tech.version ? `${tech.name} ${tech.version}` : tech.name);
      } else if (!tech.version) {
        hits.push(`${tech.name} (version unknown; range ${condition.range} assumed)`);
      } else if (semver.satisfies(tech.version, condition.range, { includePrerelease: true })) {
        hits.push(`${tech.name} ${tech.version} satisfies ${condition.range}`);
      } else {
        misses.push(`${tech.name} ${tech.version} does not satisfy ${condition.range}`);
      }
    }
    if (hits.length === 0) {
      const wanted = when.technologies.map((c) => (c.range ? `${c.name} ${c.range}` : c.name)).join(' or ');
      return { ok: false, reason: misses.length > 0 ? misses.join('; ') : `requires ${wanted}` };
    }
    reasons.push(`technology: ${hits.join(', ')}`);
  }

  if (when.project_types && when.project_types.length > 0) {
    const hit = when.project_types.filter((t) => context.projectTypes.includes(t));
    if (hit.length === 0) return { ok: false, reason: `project type ${when.project_types.join('/')} not detected` };
    reasons.push(`project type: ${hit.join(', ')}`);
  }

  if (when.task_types && when.task_types.length > 0) {
    if (context.taskTypes.length === 0) {
      reasons.push(`task types ${when.task_types.join('/')} (context: repository-wide)`);
    } else {
      const hit = when.task_types.filter((t) => context.taskTypes.includes(t));
      if (hit.length === 0) return { ok: false, reason: `applies to task types ${when.task_types.join('/')} only` };
      reasons.push(`task type: ${hit.join(', ')}`);
    }
  }

  if (when.roles && when.roles.length > 0) {
    if (context.role === null) reasons.push(`roles ${when.roles.join('/')} (context: any role)`);
    else if (!when.roles.includes(context.role)) return { ok: false, reason: `applies to roles ${when.roles.join('/')} only` };
    else reasons.push(`role: ${context.role}`);
  }

  if (when.risk_levels && when.risk_levels.length > 0) {
    if (!when.risk_levels.includes(context.riskLevel)) return { ok: false, reason: `applies to risk ${when.risk_levels.join('/')} only (context: ${context.riskLevel})` };
    reasons.push(`risk: ${context.riskLevel}`);
  }

  if (reasons.length === 0) reasons.push('applies to every repository and task');
  return { ok: true, reasons };
}

function skillApplies(skill: Skill, context: ResolveContext): Match {
  const { manifest } = skill;
  if (manifest.status === 'deprecated') return { ok: false, reason: 'deprecated' };
  if (manifest.trust === 'external_untrusted') return { ok: false, reason: 'external skill not reviewed (untrusted)' };
  const reasons: string[] = [];
  const roles = manifest.applies_when.roles ?? [];
  if (roles.length > 0) {
    if (context.role === null) reasons.push(`roles ${roles.join('/')} (context: any role)`);
    else if (!roles.includes(context.role)) return { ok: false, reason: `for roles ${roles.join('/')} only` };
    else reasons.push(`role: ${context.role}`);
  }
  const tasks = manifest.applies_when.task_types ?? [];
  if (tasks.length > 0 && context.taskTypes.length > 0) {
    const hit = tasks.filter((t) => context.taskTypes.includes(t));
    if (hit.length === 0) return { ok: false, reason: `for task types ${tasks.join('/')} only` };
    reasons.push(`task type: ${hit.join(', ')}`);
  }
  const risks = manifest.applies_when.risk_levels ?? [];
  if (risks.length > 0) {
    if (!risks.includes(context.riskLevel)) return { ok: false, reason: `for risk ${risks.join('/')} only (context: ${context.riskLevel})` };
    reasons.push(`risk: ${context.riskLevel}`);
  }
  if (reasons.length === 0) reasons.push('applies to every task');
  return { ok: true, reasons };
}

const DOMAIN_ORDER = ['security', 'governance', 'quality', 'data', 'api', 'engineering', 'operations'];

function orderKey(standard: Standard): string {
  const kind = standard.kind === 'policy' ? '0' : '1';
  const domain = String(DOMAIN_ORDER.indexOf(standard.domain)).padStart(2, '0');
  return `${kind}-${domain}-${standard.id}`;
}
