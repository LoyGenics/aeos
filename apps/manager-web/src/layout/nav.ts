import {
  Activity,
  BadgeCheck,
  Bot,
  Cable,
  CircleDollarSign,
  ClipboardList,
  GitBranch,
  LayoutDashboard,
  Network,
  ScrollText,
  ShieldCheck,
  Telescope,
  type LucideIcon,
} from 'lucide-react';
import { paths } from '../lib/routes';

interface BaseItem {
  id: string;
  label: string;
  icon: LucideIcon;
}

export interface AvailableNavItem extends BaseItem {
  status: 'available';
  to: string;
  /** Path prefixes that mark this item as current. */
  match: (pathname: string) => boolean;
}

export interface PlannedNavItem extends BaseItem {
  status: 'planned';
  /** Which milestone and which missing capability; shown as tooltip and screen-reader text. */
  note: string;
}

export type NavItem = AvailableNavItem | PlannedNavItem;

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const startsWith =
  (...prefixes: string[]) =>
  (pathname: string) =>
    prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

/**
 * Full admin model. Only modules backed by the Milestone 1 API are links; the
 * rest are listed so the information architecture is visible, but they are
 * not navigable. Milestones follow docs/IMPLEMENTATION_STATUS.md.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Enterprise',
    items: [
      {
        id: 'overview',
        label: 'Enterprise Overview',
        icon: LayoutDashboard,
        status: 'available',
        to: paths.overview(),
        match: (pathname) => pathname === '/',
      },
      {
        id: 'organization',
        label: 'Organization Explorer',
        icon: Network,
        status: 'available',
        to: paths.organization(),
        match: startsWith('/organization'),
      },
      {
        id: 'activity-network',
        label: 'Activity Network',
        icon: Activity,
        status: 'planned',
        note: 'Planned for Milestone 6 (realtime enterprise network). Needs an execution backend that records real agent activity and handoffs.',
      },
    ],
  },
  {
    label: 'Work & Workforce',
    items: [
      {
        id: 'work-orders',
        label: 'Work Orders',
        icon: ClipboardList,
        status: 'planned',
        note: 'Planned for Milestone 3. Needs the Work Order engine.',
      },
      {
        id: 'agents',
        label: 'Agents & Skills',
        icon: Bot,
        status: 'available',
        to: paths.agents(),
        match: startsWith('/agents', '/roles', '/capabilities'),
      },
      {
        id: 'connections',
        label: 'AI Connections & Runners',
        icon: Cable,
        status: 'planned',
        note: 'Planned for Milestone 4. Needs AI provider connections and runner registration.',
      },
    ],
  },
  {
    label: 'Governance & Insight',
    items: [
      {
        id: 'standards',
        label: 'Standards & Compliance',
        icon: ShieldCheck,
        status: 'planned',
        note: 'Planned for Milestone 2. Needs the standards resolver, skills registry and policy checks.',
      },
      {
        id: 'evolution',
        label: 'Organization Evolution',
        icon: GitBranch,
        status: 'planned',
        note: 'Planned for Milestone 8. Needs organization change proposals and cross-functional review.',
      },
      {
        id: 'finops',
        label: 'Costs & FinOps',
        icon: CircleDollarSign,
        status: 'planned',
        note: 'Planned for Milestones 3–5. Needs a usage and cost ledger fed by real executions.',
      },
      {
        id: 'research',
        label: 'Research Observatory',
        icon: Telescope,
        status: 'planned',
        note: 'Planned for Milestone 9. Needs the research harness and evaluation pipelines.',
      },
      {
        id: 'approvals',
        label: 'Approvals',
        icon: BadgeCheck,
        status: 'planned',
        note: 'Planned for Milestone 3. Needs policy-gated human approval workflows.',
      },
      {
        id: 'audit',
        label: 'Audit & Security',
        icon: ScrollText,
        status: 'available',
        to: paths.audit(),
        match: startsWith('/audit'),
      },
    ],
  },
];
