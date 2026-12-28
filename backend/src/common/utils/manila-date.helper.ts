/**
 * Manila Timezone Helper Functions
 * 
 * BLD Event Standards v1: All event dates/times are in Asia/Manila timezone
 * These helpers ensure correct conversion between Manila calendar dates and UTC storage
 */

const MANILA_TZ = 'Asia/Manila';

/**
 * Convert a Date to Manila date string (YYYY-MM-DD)
 * Uses Intl.DateTimeFormat for accurate timezone conversion
 */
export function toManilaDateString(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: MANILA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/**
 * Get the weekday name for a date in Manila timezone
 */
export function getManilaWeekday(d: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: MANILA_TZ,
    weekday: 'long',
  }).format(d);
}

/**
 * Get Manila day of week (0 = Sunday, 1 = Monday, ..., 6 = Saturday)
 */
export function getManilaDayOfWeek(d: Date): number {
  const dateStr = toManilaDateString(d);
  // Parse the Manila date and get its day of week
  const [year, month, day] = dateStr.split('-').map(Number);
  const manilaDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0)); // Use noon to avoid edge cases
  return manilaDate.getUTCDay();
}

/**
 * Build a Manila date-time from calendar components
 * Returns a Date object representing the given Manila calendar date/time
 * 
 * Example: buildManilaDateTime(2026, 9, 15, 19, 0) 
 *   → Date representing Tuesday Sep 15, 2026 19:00 Manila (stored as 11:00 UTC)
 */
export function buildManilaDateTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number = 0,
): Date {
  // Build ISO string with Manila offset (+08:00)
  const isoString = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}+08:00`;
  return new Date(isoString);
}

/**
 * Get the next occurrence of a specific weekday in Manila timezone
 * @param baseDate - The date to start from (in UTC)
 * @param targetDayOfWeek - Target day (0 = Sunday, 1 = Monday, ..., 6 = Saturday)
 * @param hour - Hour in Manila time (0-23)
 * @param minute - Minute in Manila time (0-59)
 * @returns Date object representing the next occurrence of that weekday at the specified time
 */
export function getNextWeekdayManila(
  baseDate: Date,
  targetDayOfWeek: number,
  hour: number,
  minute: number,
): Date {
  // Get Manila date for base
  const manilaDateStr = toManilaDateString(baseDate);
  const [year, month, day] = manilaDateStr.split('-').map(Number);
  
  // Get current day of week in Manila
  const currentDayOfWeek = getManilaDayOfWeek(baseDate);
  
  // Calculate days until next occurrence
  let daysUntil = targetDayOfWeek - currentDayOfWeek;
  if (daysUntil <= 0) {
    daysUntil += 7; // Next week
  }
  
  // Build target date
  const targetDay = day + daysUntil;
  return buildManilaDateTime(year, month, targetDay, hour, minute);
}

/**
 * Check if a date (in Manila timezone) falls in the blackout period (Dec 24 - Jan 1)
 */
export function isInBlackoutPeriod(d: Date): boolean {
  const manilaStr = toManilaDateString(d);
  const [, month, day] = manilaStr.split('-').map(Number);
  return (month === 12 && day >= 24) || (month === 1 && day === 1);
}

/**
 * Get the week-of-month (1st, 2nd, 3rd, 4th, 5th) for a date in Manila timezone
 */
export function getWeekOfMonth(d: Date): number {
  const manilaStr = toManilaDateString(d);
  const [, , day] = manilaStr.split('-').map(Number);
  return Math.ceil(day / 7);
}

/**
 * Check if a date is 1st or 3rd Tuesday of the month (Holy Mass subtype for CW)
 */
export function isHolyMassTuesday(d: Date): boolean {
  const weekday = getManilaWeekday(d);
  if (weekday !== 'Tuesday') return false;
  
  const week = getWeekOfMonth(d);
  return week === 1 || week === 3;
}

/**
 * Add days to a Manila calendar date, preserving Manila time
 * @param date - Base date
 * @param days - Number of days to add (can be negative)
 * @returns New date with days added, preserving the same Manila time-of-day
 */
export function addDaysManila(date: Date, days: number): Date {
  // Get Manila date components
  const manilaDateStr = toManilaDateString(date);
  const [year, month, day] = manilaDateStr.split('-').map(Number);
  
  // Get Manila time components
  const manilaTime = new Intl.DateTimeFormat('en-US', {
    timeZone: MANILA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
  
  const [hour, minute, second] = manilaTime.split(':').map(Number);
  
  // Calculate new date
  const newDate = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  newDate.setUTCDate(newDate.getUTCDate() + days);
  
  const newYear = newDate.getUTCFullYear();
  const newMonth = newDate.getUTCMonth() + 1;
  const newDay = newDate.getUTCDate();
  
  return buildManilaDateTime(newYear, newMonth, newDay, hour, minute, second);
}

export interface ManilaDateParts {
  year: number;
  month: number;
  day: number;
}

/**
 * Calendar year/month/day in Asia/Manila for a stored UTC timestamp.
 */
export function getManilaDateParts(d: Date): ManilaDateParts {
  const [year, month, day] = toManilaDateString(d).split('-').map(Number);
  return { year, month, day };
}

/**
 * Inclusive UTC instants covering a Manila calendar year.
 */
export function manilaYearBounds(year: number): { start: Date; end: Date } {
  const start = buildManilaDateTime(year, 1, 1, 0, 0, 0);
  const nextStart = buildManilaDateTime(year + 1, 1, 1, 0, 0, 0);
  return { start, end: new Date(nextStart.getTime() - 1) };
}

/**
 * Inclusive UTC instants covering a Manila calendar month (1–12).
 */
export function manilaMonthBounds(year: number, month: number): { start: Date; end: Date } {
  const start = buildManilaDateTime(year, month, 1, 0, 0, 0);
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const nextStart = buildManilaDateTime(nextYear, nextMonth, 1, 0, 0, 0);
  return { start, end: new Date(nextStart.getTime() - 1) };
}

/**
 * Inclusive UTC instants from 1 Jan Manila through the last Manila day of `throughMonth`.
 */
export function manilaYtdBounds(year: number, throughMonth: number): { start: Date; end: Date } {
  const yearStart = manilaYearBounds(year).start;
  const monthEnd = manilaMonthBounds(year, throughMonth).end;
  return { start: yearStart, end: monthEnd };
}

/** Today's calendar date in Asia/Manila as YYYY-MM-DD. */
export function manilaTodayDateString(now: Date = new Date()): string {
  return toManilaDateString(now);
}

/**
 * Parse an admin-entered YYYY-MM-DD as midnight Asia/Manila.
 * Returns null for blank or malformed values.
 */
export function parseManilaDateInput(value?: string | null): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return buildManilaDateTime(year, month, day, 0, 0, 0);
}

export function parseHourMinute(time?: string | null): { hour: number; minute: number } | null {
  if (!time) return null;
  const trimmed = time.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':');
  const hour = parseInt(parts[0], 10);
  const minute = parseInt(parts[1] || '0', 10);
  if (Number.isNaN(hour) || Number.isNaN(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return { hour, minute };
}

/**
 * Combine a stored timestamp with an optional HH:MM time in Asia/Manila.
 *
 * Uses the Manila calendar date of `date` plus `time`, so generated occurrences
 * that already carry 19:00 Manila on startDate are not shifted a second time.
 * When `time` is omitted, the original instant is kept.
 */
export function combineManilaDateAndTime(date: Date, time?: string | null): Date {
  const hm = parseHourMinute(time);
  if (!hm) return date;
  const parts = getManilaDateParts(date);
  return buildManilaDateTime(parts.year, parts.month, parts.day, hm.hour, hm.minute);
}

/** Inclusive UTC instants covering one Manila calendar day (YYYY-MM-DD). */
export function manilaDayBounds(year: number, month: number, day: number): { start: Date; end: Date } {
  const start = buildManilaDateTime(year, month, day, 0, 0, 0);
  const next = addDaysManila(start, 1);
  return { start, end: new Date(next.getTime() - 1) };
}

/**
 * Date-only YYYY-MM-DD means midnight Asia/Manila. Other ISO values are used as-is.
 */
export function manilaStartOfInput(value: string): Date {
  const trimmed = value.trim();
  const dateOnly = parseManilaDateInput(trimmed);
  if (dateOnly) return dateOnly;
  return new Date(trimmed);
}

/**
 * Date-only YYYY-MM-DD means end of that Manila day (23:59:59.999). Other ISO values are used as-is.
 */
export function manilaEndOfInput(value: string): Date {
  const trimmed = value.trim();
  const dateOnly = parseManilaDateInput(trimmed);
  if (dateOnly) {
    const parts = getManilaDateParts(dateOnly);
    return manilaDayBounds(parts.year, parts.month, parts.day).end;
  }
  return new Date(trimmed);
}

/**
 * Monday 00:00 Asia/Manila for the week containing `d`.
 * Replaces UTC-Monday-00:00 which is Monday 08:00 Manila.
 */
export function getStartOfManilaWeek(d: Date): Date {
  const dow = getManilaDayOfWeek(d); // 0 = Sunday
  const daysFromMonday = dow === 0 ? 6 : dow - 1;
  const monday = addCalendarDays(toManilaDateString(d), -daysFromMonday);
  const [year, month, day] = monday.split('-').map(Number);
  return buildManilaDateTime(year, month, day, 0, 0, 0);
}

/** Add calendar days to a YYYY-MM-DD string without timezone shift. */
export function addCalendarDays(yyyyMmDd: string, days: number): string {
  const [year, month, day] = yyyyMmDd.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

export function dayBeforeDateString(yyyyMmDd: string): string {
  return addCalendarDays(yyyyMmDd, -1);
}

/** Last Manila calendar day of a month as YYYY-MM-DD. */
export function lastManilaDateOfMonth(year: number, month: number): string {
  return toManilaDateString(manilaMonthBounds(year, month).end);
}

/** Senior-friendly long date, e.g. "October 15, 2026". */
export function formatManilaLongDate(yyyyMmDd: string): string {
  const [year, month, day] = yyyyMmDd.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
