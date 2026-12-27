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

export type NavItem = { href: string; key: string; icon: LucideIcon };

/** The menu, group by group; `heading` and `key` are label keys in the `nav` namespace. */
export const NAV_GROUPS: ReadonlyArray<{ heading: string | null; items: ReadonlyArray<NavItem> }> = [
  { heading: null, items: [{ href: '/', key: 'dashboard', icon: LayoutDashboard }] },
  {
    heading: 'groups.recruitment',
    items: [
      { href: '/employers', key: 'employers', icon: Building },
      { href: '/vacancies', key: 'vacancies', icon: BriefcaseBusiness },
      { href: '/candidates', key: 'candidates', icon: Users },
      { href: '/deadlines', key: 'deadlines', icon: CalendarClock },
    ],
  },
  {
    heading: 'groups.finance',
    items: [
      { href: '/expenses', key: 'expenses', icon: Wallet },
      { href: '/commission', key: 'commission', icon: Percent },
      { href: '/housing', key: 'housing', icon: BedDouble },
    ],
  },
  {
    heading: 'groups.management',
    items: [
      { href: '/reports', key: 'reports', icon: ChartColumn },
      { href: '/settings', key: 'settings', icon: Settings },
    ],
  },
];

/** The same items in one list, without groups. */
export const NAV_ITEMS: ReadonlyArray<NavItem> = NAV_GROUPS.flatMap((group) => group.items);
