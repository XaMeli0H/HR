import {
  BedDouble,
  BriefcaseBusiness,
  Building,
  CalendarClock,
  ChartColumn,
  LayoutDashboard,
  Percent,
  Settings,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

/** Sidebar items; `key` is the label key in the `nav` namespace. */
export const NAV_ITEMS: ReadonlyArray<{ href: string; key: string; icon: LucideIcon }> = [
  { href: '/', key: 'dashboard', icon: LayoutDashboard },
  { href: '/candidates', key: 'candidates', icon: Users },
  { href: '/employers', key: 'employers', icon: Building },
  { href: '/vacancies', key: 'vacancies', icon: BriefcaseBusiness },
  { href: '/expenses', key: 'expenses', icon: Wallet },
  { href: '/commission', key: 'commission', icon: Percent },
  { href: '/housing', key: 'housing', icon: BedDouble },
  { href: '/deadlines', key: 'deadlines', icon: CalendarClock },
  { href: '/reports', key: 'reports', icon: ChartColumn },
  { href: '/settings', key: 'settings', icon: Settings },
];
