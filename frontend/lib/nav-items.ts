/**
 * Role-aware dashboard navigation. Keep in sync with DashboardHeader.
 */

import { getRoleDisplayName } from '@/lib/member-constants';

export type NavIconKey =
  | 'home'
  | 'checkin'
  | 'members'
  | 'cards'
  | 'events'
  | 'registrations'
  | 'reports'
  | 'profile';

export interface DashboardNavItem {
  href: string;
  label: string;
  iconKey: NavIconKey;
}

export interface HomeTile {
  href: string;
  title: string;
  description: string;
  iconKey: NavIconKey;
}

const ADMIN_ROLES = [
  'SUPER_USER',
  'ADMINISTRATOR',
  'DCS',
  'MINISTRY_COORDINATOR',
  'CLASS_SHEPHERD',
];

export function isAdminRole(role: string | null | undefined): boolean {
  return !!role && ADMIN_ROLES.includes(role);
}

export function isMemberRole(role: string | null | undefined): boolean {
  return role === 'MEMBER';
}

const CARD_ADMIN_ROLES = ['SUPER_USER', 'ADMINISTRATOR', 'DCS'];

export function isCardAdminRole(role: string | null | undefined): boolean {
  return !!role && CARD_ADMIN_ROLES.includes(role);
}

/** Plain everyday role name. Never show raw enums like SUPER_USER. */
export function formatRoleName(role: string | null | undefined): string {
  if (!role) return '';
  return getRoleDisplayName(role);
}

export function getVisibleNavItems(role: string | null | undefined): DashboardNavItem[] {
  const member = isMemberRole(role);
  const admin = isAdminRole(role);

  const items: Array<DashboardNavItem & { show: boolean }> = [
    { href: '/dashboard', label: 'Home', iconKey: 'home', show: true },
    {
      href: member ? '/checkin/self-checkin' : '/checkin',
      label: 'Check in',
      iconKey: 'checkin',
      show: true,
    },
    { href: '/profile', label: 'My profile', iconKey: 'profile', show: true },
    { href: '/events', label: 'Events', iconKey: 'events', show: true },
    {
      href: '/event-registrations',
      label: 'Sign-ups',
      iconKey: 'registrations',
      show: true,
    },
    { href: '/members', label: 'Members', iconKey: 'members', show: admin },
    { href: '/cards', label: 'ID cards', iconKey: 'cards', show: isCardAdminRole(role) },
    { href: '/reports', label: 'Reports', iconKey: 'reports', show: admin },
  ];

  return items.filter((item) => item.show).map(({ show, ...item }) => {
    void show;
    return item;
  });
}

export function isNavItemActive(pathname: string, href: string): boolean {
  if (href === '/dashboard') {
    return pathname === '/dashboard';
  }
  if (href === '/checkin') {
    return pathname === '/checkin' || (pathname.startsWith('/checkin/') && !pathname.startsWith('/checkin/self-checkin'));
  }
  if (href === '/checkin/self-checkin') {
    return pathname.startsWith('/checkin/self-checkin');
  }
  if (href === '/events') {
    return pathname === '/events' || pathname.startsWith('/events/');
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function getDashboardPageTitle(pathname: string): string {
  if (pathname.startsWith('/checkin/self-checkin')) return 'Check in';
  if (pathname.startsWith('/candidate-checkin')) return 'Candidate check-in';
  if (pathname.startsWith('/checkin')) return 'Check in';
  if (pathname.startsWith('/members')) return 'Members';
  if (pathname.startsWith('/cards')) return 'ID cards';
  if (pathname.startsWith('/events/new')) return 'Set up an event';
  if (/^\/events\/[^/]+/.test(pathname)) return 'Event';
  if (pathname.startsWith('/events')) return 'Events';
  if (pathname.startsWith('/event-registrations')) return 'Sign-ups';
  if (pathname.startsWith('/reports/attendance-monitoring')) return 'Attendance Monitoring';
  if (pathname.startsWith('/reports')) return 'Reports';
  if (pathname.startsWith('/profile')) return 'My profile';
  if (pathname.startsWith('/accounting')) return 'Accounting';
  if (pathname.startsWith('/dashboard')) return 'Home';
  return 'BLD Cebu';
}

export function getHomePrimaryAction(role: string | null | undefined): {
  href: string;
  label: string;
} {
  if (isMemberRole(role)) {
    return { href: '/checkin/self-checkin', label: 'Check in' };
  }
  return { href: '/checkin', label: 'Check in members' };
}

const TILE_COPY: Record<
  string,
  { title: string; memberDescription: string; staffDescription: string }
> = {
  '/events': {
    title: 'Events',
    memberDescription: 'See events',
    staffDescription: 'See and set up events',
  },
  '/members': {
    title: 'Members',
    memberDescription: 'Find or add a member',
    staffDescription: 'Find or add a member',
  },
  '/cards': {
    title: 'ID cards',
    memberDescription: 'Print and issue ID cards',
    staffDescription: 'Print and issue ID cards',
  },
  '/reports': {
    title: 'Reports',
    memberDescription: 'See who attended',
    staffDescription: 'See who attended',
  },
  '/profile': {
    title: 'My profile',
    memberDescription: 'My details and QR code',
    staffDescription: 'My details and QR code',
  },
  '/event-registrations': {
    title: 'Sign-ups',
    memberDescription: 'Your event sign-ups',
    staffDescription: 'Event sign-ups',
  },
};

const HOME_TILE_ORDER = [
  '/events',
  '/members',
  '/cards',
  '/reports',
  '/profile',
  '/event-registrations',
] as const;

/**
 * 3–5 Home tiles. Home and Check in are the greeting + primary button, not tiles.
 * Super User / card admins skip Sign-ups so the row stays at 5 (matches the approved mockup).
 */
export function getHomeTiles(role: string | null | undefined): HomeTile[] {
  const member = isMemberRole(role);
  const visible = new Map(getVisibleNavItems(role).map((item) => [item.href, item]));

  const candidates = HOME_TILE_ORDER.filter((href) => visible.has(href)).map(
    (href) => visible.get(href)!,
  );
  const selected =
    candidates.length > 5
      ? candidates.filter((item) => item.href !== '/event-registrations').slice(0, 5)
      : candidates.slice(0, 5);

  return selected.map((item) => {
    const copy = TILE_COPY[item.href];
    return {
      href: item.href,
      title: copy?.title ?? item.label,
      description: member
        ? (copy?.memberDescription ?? item.label)
        : (copy?.staffDescription ?? item.label),
      iconKey: item.iconKey,
    };
  });
}
