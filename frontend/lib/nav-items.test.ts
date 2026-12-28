import { describe, expect, it } from 'vitest';
import {
  formatRoleName,
  getDashboardPageTitle,
  getHomePrimaryAction,
  getHomeTiles,
  getVisibleNavItems,
  isNavItemActive,
} from './nav-items';

describe('getVisibleNavItems', () => {
  it('shows member check-in as Check in and hides admin tools', () => {
    const items = getVisibleNavItems('MEMBER');
    const hrefs = items.map((i) => i.href);
    expect(hrefs).toContain('/checkin/self-checkin');
    expect(hrefs).not.toContain('/checkin');
    expect(hrefs).not.toContain('/members');
    expect(hrefs).not.toContain('/cards');
    expect(hrefs).not.toContain('/reports');
    expect(hrefs).toContain('/events');
    expect(hrefs).toContain('/profile');
    expect(items.find((i) => i.href === '/dashboard')?.label).toBe('Home');
    expect(items.find((i) => i.href === '/checkin/self-checkin')?.label).toBe('Check in');
    expect(items.find((i) => i.href === '/profile')?.label).toBe('My profile');
    expect(items.find((i) => i.href === '/event-registrations')?.label).toBe('Sign-ups');
  });

  it('shows staff Check in plus Members and Reports for admins', () => {
    const items = getVisibleNavItems('ADMINISTRATOR');
    const hrefs = items.map((i) => i.href);
    expect(hrefs).toContain('/checkin');
    expect(hrefs).toContain('/members');
    expect(hrefs).toContain('/cards');
    expect(hrefs).toContain('/reports');
    expect(items.find((i) => i.href === '/checkin')?.label).toBe('Check in');
    expect(items.find((i) => i.href === '/cards')?.label).toBe('ID cards');
  });

  it('hides ID cards from ministry coordinators', () => {
    const hrefs = getVisibleNavItems('MINISTRY_COORDINATOR').map((i) => i.href);
    expect(hrefs).toContain('/members');
    expect(hrefs).not.toContain('/cards');
  });
});

describe('formatRoleName', () => {
  it('shows roles in plain words, never raw enums', () => {
    expect(formatRoleName('SUPER_USER')).toBe('Super User');
    expect(formatRoleName('ADMINISTRATOR')).toBe('Admin');
    expect(formatRoleName('DCS')).toBe('DCS');
    expect(formatRoleName('MINISTRY_COORDINATOR')).toBe('Ministry Coordinator');
    expect(formatRoleName('CLASS_SHEPHERD')).toBe('Class Shepherd');
    expect(formatRoleName('STAFF')).toBe('Staff');
    expect(formatRoleName('MEMBER')).toBe('Member');
  });
});

describe('getHomePrimaryAction', () => {
  it('sends members to self check-in and staff to member check-in', () => {
    expect(getHomePrimaryAction('MEMBER')).toEqual({
      href: '/checkin/self-checkin',
      label: 'Check in',
    });
    expect(getHomePrimaryAction('STAFF')).toEqual({
      href: '/checkin',
      label: 'Check in members',
    });
    expect(getHomePrimaryAction('SUPER_USER')).toEqual({
      href: '/checkin',
      label: 'Check in members',
    });
  });
});

describe('getHomeTiles', () => {
  it('gives members 3 tiles and hides admin tools', () => {
    const tiles = getHomeTiles('MEMBER');
    const hrefs = tiles.map((t) => t.href);
    expect(hrefs).toEqual(['/events', '/profile', '/event-registrations']);
    expect(hrefs).not.toContain('/members');
    expect(hrefs).not.toContain('/reports');
    expect(hrefs).not.toContain('/cards');
    expect(tiles).toHaveLength(3);
  });

  it('gives Super User five tiles without duplicating Check in', () => {
    const tiles = getHomeTiles('SUPER_USER');
    const hrefs = tiles.map((t) => t.href);
    expect(hrefs).not.toContain('/checkin');
    expect(hrefs).not.toContain('/dashboard');
    expect(hrefs).toContain('/events');
    expect(hrefs).toContain('/members');
    expect(hrefs).toContain('/cards');
    expect(hrefs).toContain('/reports');
    expect(hrefs).toContain('/profile');
    expect(tiles).toHaveLength(5);
  });
});

describe('isNavItemActive', () => {
  it('highlights the current check-in route without colliding with self check-in', () => {
    expect(isNavItemActive('/checkin', '/checkin')).toBe(true);
    expect(isNavItemActive('/checkin/self-checkin', '/checkin')).toBe(false);
    expect(isNavItemActive('/checkin/self-checkin', '/checkin/self-checkin')).toBe(true);
    expect(isNavItemActive('/dashboard', '/dashboard')).toBe(true);
    expect(isNavItemActive('/events/new', '/events')).toBe(true);
  });
});

describe('getDashboardPageTitle', () => {
  it('returns a visible page title for known routes', () => {
    expect(getDashboardPageTitle('/checkin')).toBe('Check in');
    expect(getDashboardPageTitle('/checkin/self-checkin')).toBe('Check in');
    expect(getDashboardPageTitle('/candidate-checkin')).toBe('Candidate check-in');
    expect(getDashboardPageTitle('/events/new')).toBe('Set up an event');
    expect(getDashboardPageTitle('/events/abc')).toBe('Event');
    expect(getDashboardPageTitle('/dashboard')).toBe('Home');
    expect(getDashboardPageTitle('/cards')).toBe('ID cards');
    expect(getDashboardPageTitle('/event-registrations')).toBe('Sign-ups');
    expect(getDashboardPageTitle('/profile')).toBe('My profile');
    expect(getDashboardPageTitle('/reports/attendance-monitoring')).toBe('Attendance Monitoring');
  });
});
