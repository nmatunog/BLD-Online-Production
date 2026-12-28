import { EventStatus } from '@prisma/client';
import { combineManilaDateAndTime } from './manila-date.helper';

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_7_DAYS = 7 * 24 * MS_PER_HOUR;

export interface EventDateTimeFields {
  startDate: Date;
  endDate: Date;
  startTime?: string | null;
  endTime?: string | null;
}

/**
 * Actual start/end instants in UTC from Manila calendar date + startTime/endTime.
 * Safe for both storage shapes:
 * - generated occurrences: startDate already carries 19:00 Manila AND startTime is "19:00"
 * - date-only rows: startDate is midnight UTC (or Manila) and startTime is "19:00"
 */
export function actualEventStartEnd(event: EventDateTimeFields): { start: Date; end: Date } {
  return {
    start: combineManilaDateAndTime(event.startDate, event.startTime),
    end: combineManilaDateAndTime(event.endDate, event.endTime),
  };
}

export function computeEventLiveStatus(
  event: EventDateTimeFields,
  now: Date,
): typeof EventStatus.UPCOMING | typeof EventStatus.ONGOING | typeof EventStatus.COMPLETED {
  const { start, end } = actualEventStartEnd(event);
  if (end < now) return EventStatus.COMPLETED;
  if (start <= now && end >= now) return EventStatus.ONGOING;
  return EventStatus.UPCOMING;
}

/** Check-in window lengths are unchanged: 2 hours before start, 7 days after end for recurring. */
export function eventCheckInBounds(event: EventDateTimeFields): {
  start: Date;
  end: Date;
  twoHoursBeforeStart: Date;
  sevenDaysAfterEnd: Date;
} {
  const { start, end } = actualEventStartEnd(event);
  return {
    start,
    end,
    twoHoursBeforeStart: new Date(start.getTime() - 2 * MS_PER_HOUR),
    sevenDaysAfterEnd: new Date(end.getTime() + MS_7_DAYS),
  };
}
