import { describe, expect, it } from 'vitest';
import {
  defaultSessionSlot,
  getCheckInSessionSlotsForEvent,
  isMultiDayEvent,
} from './event-checkin-session-slots';

describe('isMultiDayEvent', () => {
  it('is false for a single Manila day', () => {
    expect(
      isMultiDayEvent({
        startDate: '2026-05-09T00:00:00+08:00',
        endDate: '2026-05-09T17:00:00+08:00',
      }),
    ).toBe(false);
  });

  it('is true when start and end fall on different Manila days', () => {
    expect(
      isMultiDayEvent({
        startDate: '2026-05-09T00:00:00+08:00',
        endDate: '2026-05-10T17:00:00+08:00',
      }),
    ).toBe(true);
  });
});

describe('getCheckInSessionSlotsForEvent', () => {
  it('returns AM and PM slots for each Manila day', () => {
    const slots = getCheckInSessionSlotsForEvent({
      startDate: '2026-05-09T00:00:00+08:00',
      endDate: '2026-05-10T17:00:00+08:00',
    });
    expect(slots.map((s) => s.value)).toEqual([
      '2026-05-09_AM',
      '2026-05-09_PM',
      '2026-05-10_AM',
      '2026-05-10_PM',
    ]);
  });
});

describe('defaultSessionSlot', () => {
  it('prefers today Manila AM/PM when that slot exists', () => {
    const slots = getCheckInSessionSlotsForEvent({
      startDate: '2026-05-09T00:00:00+08:00',
      endDate: '2026-05-10T17:00:00+08:00',
    });
    expect(defaultSessionSlot(slots, new Date('2026-05-09T03:00:00+08:00'))).toBe('2026-05-09_AM');
    expect(defaultSessionSlot(slots, new Date('2026-05-09T15:00:00+08:00'))).toBe('2026-05-09_PM');
  });
});
