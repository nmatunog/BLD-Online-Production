export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function manilaTodayParts(): { year: number; month: number; day: number } {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [year, month, day] = formatted.split('-').map(Number);
  return { year, month, day };
}

export function formatPct(pct: number | null): string {
  return pct == null ? '—' : `${pct}%`;
}

export function formatAttendedHeld(attended: number, held: number): string {
  return held === 0 ? '—' : `${attended}/${held}`;
}

/** YYYY-MM-DD in Asia/Manila for date inputs. */
export function toManilaDateInput(value?: string | Date | null): string {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function manilaTodayDateInput(): string {
  return toManilaDateInput(new Date());
}

export function periodLabel(year: number, month: number | null): string {
  if (!month) return String(year);
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

export function formatGeneratedAt(iso: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export function isLowPct(pct: number | null): boolean {
  return pct != null && pct < 50;
}

export type PeriodKind = 'weekly' | 'monthly' | 'quarterly' | 'ytd' | 'annual';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function ymd(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Period start/end as YYYY-MM-DD in Asia/Manila (never browser or UTC local). */
export function manilaPeriodDates(
  period: PeriodKind,
  options?: { month?: string; year?: string; quarter?: string; now?: Date },
): { startDate: string; endDate: string } {
  const today = (() => {
    if (options?.now) {
      const formatted = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(options.now);
      const [year, month, day] = formatted.split('-').map(Number);
      return { year, month, day };
    }
    return manilaTodayParts();
  })();
  const year = options?.year ? parseInt(options.year, 10) : today.year;
  const monthIndex = options?.month ? parseInt(options.month, 10) - 1 : today.month - 1;

  switch (period) {
    case 'weekly': {
      const dow = new Date(
        `${ymd(today.year, today.month, today.day)}T12:00:00+08:00`,
      ).getUTCDay();
      const daysFromMonday = dow === 0 ? 6 : dow - 1;
      const mondayUtc = Date.UTC(today.year, today.month - 1, today.day - daysFromMonday);
      const monday = new Date(mondayUtc);
      const sunday = new Date(Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate() + 6));
      return {
        startDate: ymd(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate()),
        endDate: ymd(sunday.getUTCFullYear(), sunday.getUTCMonth() + 1, sunday.getUTCDate()),
      };
    }
    case 'monthly': {
      const startMonth = monthIndex + 1;
      return {
        startDate: ymd(year, startMonth, 1),
        endDate: ymd(year, startMonth, lastDayOfMonth(year, startMonth)),
      };
    }
    case 'quarterly': {
      const quarterMonth = options?.quarter
        ? options.quarter === 'Q1'
          ? 1
          : options.quarter === 'Q2'
            ? 4
            : options.quarter === 'Q3'
              ? 7
              : 10
        : Math.floor((today.month - 1) / 3) * 3 + 1;
      const endMonth = quarterMonth + 2;
      return {
        startDate: ymd(year, quarterMonth, 1),
        endDate: ymd(year, endMonth, lastDayOfMonth(year, endMonth)),
      };
    }
    case 'ytd':
      return {
        startDate: ymd(year, 1, 1),
        endDate: year < today.year ? ymd(year, 12, 31) : ymd(today.year, today.month, today.day),
      };
    case 'annual':
      return {
        startDate: ymd(year, 1, 1),
        endDate: ymd(year, 12, 31),
      };
    default:
      return { startDate: '', endDate: '' };
  }
}

export function manilaCurrentMonthRange(now?: Date): { startDate: string; endDate: string } {
  return manilaPeriodDates('monthly', { now });
}

/** Ministry filter options. Encounter-class group labels must not appear here. */
export function ministryDropdownOptions(
  official: string[],
  groupNames: string[],
  groupBy: 'ministry' | 'encounterClass',
): string[] {
  const set = new Set(official);
  if (groupBy === 'ministry') {
    for (const name of groupNames) {
      if (name) set.add(name);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

export function isInManilaYearMonth(
  value: string | Date | null | undefined,
  year: number,
  month: number,
): boolean {
  const ymd = toManilaDateInput(value);
  if (!ymd) return false;
  const [y, m] = ymd.split('-').map(Number);
  return y === year && m === month;
}

export function buildAttendanceMonitoringUrlQuery(input: {
  year: number;
  month: number | null;
  ministry?: string;
  encounterType?: string;
  classNumber?: string;
  groupBy?: 'ministry' | 'encounterClass';
}): string {
  const params = new URLSearchParams();
  params.set('year', String(input.year));
  params.set('month', input.month == null ? 'all' : String(input.month));
  if (input.ministry && input.ministry !== 'all') params.set('ministry', input.ministry);
  if (input.encounterType && input.encounterType !== 'all') params.set('encounterType', input.encounterType);
  if (input.classNumber && input.classNumber !== 'all') params.set('classNumber', input.classNumber);
  if (input.groupBy === 'encounterClass') params.set('groupBy', 'encounterClass');
  return params.toString();
}
