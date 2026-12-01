import {
  Activity,
  BadgeCheck,
  Bot,
  BrainCircuit,
  Cable,
  CalendarClock,
  CircleDollarSign,
  ClipboardList,
  GitBranch,
  Globe,
  GraduationCap,
  Hand,
  Inbox,
  LayoutDashboard,
  Network,
  Radar,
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
  /** Path and search matcher that marks this item as current. */
  match: (pathname: string, search?: string) => boolean;
  /** Shows a live count next to the label (pending human actions this person may perform). */
  count?: 'actionItems';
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
 * Full AEOS Human Manager navigation model. Every link is backed by real,
 * authorized Core API endpoints (Milestones 1–11).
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
        id: 'needs-you',
        label: 'Needs you',
        icon: Hand,
        status: 'available',
        to: paths.needsYou(),
        match: startsWith('/needs-you'),
        count: 'actionItems',
      },
      {
        id: 'living-world',
        label: 'Living World',
        icon: Globe,
        status: 'available',
        to: paths.world('world'),
        match: (pathname, search = '') => pathname === '/world' && new URLSearchParams(search).get('view') !== 'network',
      },
      {
        id: 'operations-network',
        label: 'Operations Network',
        icon: Activity,
        status: 'available',
        to: paths.world('network'),
        match: (pathname, search = '') => pathname === '/world' && new URLSearchParams(search).get('view') === 'network',
      },
      {
        id: 'organization',
        label: 'Organization Explorer',
        icon: Network,
        status: 'available',
        to: paths.organization(),
        match: startsWith('/organization'),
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
        status: 'available',
        to: paths.workOrders(),
        match: startsWith('/work-orders'),
      },
      {
        id: 'customer-requests',
        label: 'Customer Requests',
        icon: Inbox,
        status: 'available',
        to: paths.customerRequests(),
        match: startsWith('/customer-requests'),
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
        status: 'available',
        to: paths.connections(),
        match: startsWith('/connections'),
      },
      {
        id: 'schedules',
        label: 'Scheduled Operations',
        icon: CalendarClock,
        status: 'available',
        to: paths.schedules(),
        match: startsWith('/schedules'),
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
        status: 'available',
        to: paths.standards(),
        match: startsWith('/standards'),
      },
      {
        id: 'experience',
        label: 'Experience & Learning',
        icon: BrainCircuit,
        status: 'available',
        to: paths.experience(),
        match: startsWith('/experience'),
      },
      {
        id: 'technology-radar',
        label: 'Technology Radar',
        icon: Radar,
        status: 'available',
        to: paths.technologyRadar(),
        match: startsWith('/technology-radar'),
      },
      {
        id: 'academy',
        label: 'AI Academy',
        icon: GraduationCap,
        status: 'available',
        to: paths.academy(),
        match: startsWith('/academy'),
      },
      {
        id: 'evolution',
        label: 'Organization Evolution',
        icon: GitBranch,
        status: 'available',
        to: paths.evolution(),
        match: startsWith('/evolution'),
      },
      {
        id: 'finops',
        label: 'Costs & FinOps',
        icon: CircleDollarSign,
        status: 'available',
        to: paths.finops(),
        match: startsWith('/finops'),
      },
      {
        id: 'research',
        label: 'Research Observatory',
        icon: Telescope,
        status: 'available',
        to: paths.research(),
        match: startsWith('/research'),
      },
      {
        id: 'approvals',
        label: 'Approvals',
        icon: BadgeCheck,
        status: 'available',
        to: paths.approvals(),
        match: startsWith('/approvals'),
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
