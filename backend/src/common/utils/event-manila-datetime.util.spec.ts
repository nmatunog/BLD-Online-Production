import { EventStatus } from '@prisma/client';
import { buildManilaDateTime } from './manila-date.helper';
import {
  actualEventStartEnd,
  computeEventLiveStatus,
  eventCheckInBounds,
} from './event-manila-datetime.util';

describe('event Manila datetime (storage shapes)', () => {
  it('does not double-shift generated occurrences that already carry Manila time', () => {
    const startDate = buildManilaDateTime(2026, 9, 15, 19, 0);
    const { start, end } = actualEventStartEnd({
      startDate,
      endDate: buildManilaDateTime(2026, 9, 15, 21, 0),
      startTime: '19:00',
      endTime: '21:00',
    });
    expect(start.toISOString()).toBe('2026-09-15T11:00:00.000Z');
    expect(end.toISOString()).toBe('2026-09-15T13:00:00.000Z');
  });

  it('combines date-only midnight UTC with startTime as Manila clock time', () => {
    const { start } = actualEventStartEnd({
      startDate: new Date('2026-09-15T00:00:00.000Z'),
      endDate: new Date('2026-09-15T00:00:00.000Z'),
      startTime: '19:00',
      endTime: '21:00',
    });
    expect(start.toISOString()).toBe('2026-09-15T11:00:00.000Z');
  });

  it('uses the Manila date of a 06:00 Manila event (UTC previous day)', () => {
    const startDate = buildManilaDateTime(2026, 9, 15, 6, 0);
    expect(startDate.toISOString()).toBe('2026-09-14T22:00:00.000Z');
    const { start } = actualEventStartEnd({
      startDate,
      endDate: buildManilaDateTime(2026, 9, 15, 8, 0),
      startTime: '06:00',
      endTime: '08:00',
    });
    expect(start.toISOString()).toBe('2026-09-14T22:00:00.000Z');
  });
});

describe('CW 19:00–21:00 Manila status transitions', () => {
  const cw = {
    startDate: buildManilaDateTime(2026, 9, 15, 19, 0),
    endDate: buildManilaDateTime(2026, 9, 15, 21, 0),
    startTime: '19:00',
    endTime: '21:00',
  };

  it('is UPCOMING before 19:00 Manila, ONGOING during, COMPLETED after 21:00', () => {
    expect(computeEventLiveStatus(cw, new Date('2026-09-15T10:59:00.000Z'))).toBe(EventStatus.UPCOMING);
    expect(computeEventLiveStatus(cw, new Date('2026-09-15T11:00:00.000Z'))).toBe(EventStatus.ONGOING);
    expect(computeEventLiveStatus(cw, new Date('2026-09-15T12:30:00.000Z'))).toBe(EventStatus.ONGOING);
    expect(computeEventLiveStatus(cw, new Date('2026-09-15T13:00:00.000Z'))).toBe(EventStatus.ONGOING);
    expect(computeEventLiveStatus(cw, new Date('2026-09-15T13:00:01.000Z'))).toBe(EventStatus.COMPLETED);
  });
});

describe('check-in window (lengths unchanged)', () => {
  it('opens 2 hours before CW 19:00 Manila', () => {
    const bounds = eventCheckInBounds({
      startDate: buildManilaDateTime(2026, 9, 15, 19, 0),
      endDate: buildManilaDateTime(2026, 9, 15, 21, 0),
      startTime: '19:00',
      endTime: '21:00',
    });
    expect(bounds.twoHoursBeforeStart.toISOString()).toBe('2026-09-15T09:00:00.000Z');
    expect(bounds.sevenDaysAfterEnd.toISOString()).toBe('2026-09-22T13:00:00.000Z');
  });
});
