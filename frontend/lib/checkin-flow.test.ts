import { describe, expect, it } from 'vitest';
import {
  checkInMethodForSource,
  checkedInKey,
  duplicateSlotConfirmMessage,
  eventRegistrationsHref,
  isAlreadyCheckedInLocal,
  isMemberCheckedInForEvent,
  resolveCheckInEventId,
} from './checkin-flow';

describe('checkInMethodForSource', () => {
  it('sends QR_CODE for scans and self check-in', () => {
    expect(checkInMethodForSource('scan')).toBe('QR_CODE');
    expect(checkInMethodForSource('self')).toBe('QR_CODE');
  });

  it('sends MANUAL for typed, search, and manual card', () => {
    expect(checkInMethodForSource('typed')).toBe('MANUAL');
    expect(checkInMethodForSource('search')).toBe('MANUAL');
    expect(checkInMethodForSource('manual-card')).toBe('MANUAL');
  });
});

describe('per-session already-checked-in keys', () => {
  it('treats the same member as not checked in on a different session', () => {
    const keys = new Set([checkedInKey('ceb-me1801', '2026-05-09_AM')]);
    expect(isAlreadyCheckedInLocal(keys, 'CEB-ME1801', '2026-05-09_AM')).toBe(true);
    expect(isAlreadyCheckedInLocal(keys, 'CEB-ME1801', '2026-05-09_PM')).toBe(false);
  });
});

describe('duplicateSlotConfirmMessage', () => {
  it('asks to check in to the other event without jargon', () => {
    const message = duplicateSlotConfirmMessage('Community Worship');
    expect(message).toContain('Community Worship');
    expect(message.toLowerCase()).not.toContain('canonical');
  });
});

describe('isMemberCheckedInForEvent', () => {
  it('matches eventId and optional session slot', () => {
    const rows = [
      { eventId: 'a', sessionSlot: '2026-05-09_AM' },
      { eventId: 'a', sessionSlot: '2026-05-09_PM' },
    ];
    expect(isMemberCheckedInForEvent(rows, 'a', '2026-05-09_AM')).toBe(true);
    expect(isMemberCheckedInForEvent(rows, 'a', '2026-05-10_AM')).toBe(false);
    expect(isMemberCheckedInForEvent(rows, 'b')).toBe(false);
    expect(isMemberCheckedInForEvent(rows, 'a')).toBe(true);
  });
});

describe('eventRegistrationsHref', () => {
  it('points at event-registrations with eventId', () => {
    expect(eventRegistrationsHref('evt-99')).toBe('/event-registrations?eventId=evt-99');
  });
});

describe('resolveCheckInEventId', () => {
  it('retries against the canonical event id, not the stale selected id', () => {
    expect(resolveCheckInEventId('duplicate-slot', 'canonical-id')).toBe('canonical-id');
    expect(resolveCheckInEventId('selected-only')).toBe('selected-only');
  });
});
