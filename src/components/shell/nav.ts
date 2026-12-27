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

/** The id of the left menu from `md` up; the button that hides it points at it. */
export const SIDE_MENU_ID = 'side-menu';

/** Sidebar items; `key` is the label key in the `nav` namespace. */
export const NAV_ITEMS: ReadonlyArray<{ href: string; key: string; icon: LucideIcon }> = [
  { href: '/', key: 'dashboard', icon: LayoutDashboard },
  { href: '/employers', key: 'employers', icon: Building },
  { href: '/vacancies', key: 'vacancies', icon: BriefcaseBusiness },
  { href: '/candidates', key: 'candidates', icon: Users },
  { href: '/deadlines', key: 'deadlines', icon: CalendarClock },
  { href: '/expenses', key: 'expenses', icon: Wallet },
  { href: '/commission', key: 'commission', icon: Percent },
  { href: '/housing', key: 'housing', icon: BedDouble },
  { href: '/reports', key: 'reports', icon: ChartColumn },
  { href: '/settings', key: 'settings', icon: Settings },
];
