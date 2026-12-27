const SLOT_RE = /^\d{4}-\d{2}-\d{2}_(AM|PM)$/;
const MANILA_TZ = 'Asia/Manila';

export type CheckInSessionOption = { value: string; label: string };

export function manilaDateKey(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: MANILA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function manilaHour(d: Date): number {
  const hour = new Intl.DateTimeFormat('en-US', {
    timeZone: MANILA_TZ,
    hour: 'numeric',
    hour12: false,
  }).format(d);
  const parsed = parseInt(hour, 10);
  return Number.isNaN(parsed) ? 0 : parsed % 24;
}

function addUtcDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 24 * 60 * 60 * 1000);
}

function formatSessionLabel(dateKey: string, period: 'AM' | 'PM'): string {
  const d = new Date(`${dateKey}T12:00:00+08:00`);
  const datePart = d.toLocaleDateString('en-US', {
    timeZone: MANILA_TZ,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const periodLabel = period === 'AM' ? 'Morning (AM)' : 'Afternoon (PM)';
  return `${datePart} — ${periodLabel}`;
}

export function getCheckInSessionSlotsForEvent(event: {
  startDate: string | Date;
  endDate: string | Date;
}): CheckInSessionOption[] {
  const slots: CheckInSessionOption[] = [];
  let cur = new Date(event.startDate);
  const end = new Date(event.endDate);
  const endKey = manilaDateKey(end);

  while (slots.length < 400) {
    const key = manilaDateKey(cur);
    slots.push(
      { value: `${key}_AM`, label: formatSessionLabel(key, 'AM') },
      { value: `${key}_PM`, label: formatSessionLabel(key, 'PM') },
    );
    if (key >= endKey) break;
    cur = addUtcDays(cur, 1);
  }

  return slots;
}

/** Multi-day = more than one Manila calendar day. */
export function isMultiDayEvent(event: {
  startDate: string | Date;
  endDate: string | Date;
}): boolean {
  return manilaDateKey(new Date(event.startDate)) !== manilaDateKey(new Date(event.endDate));
}

export function defaultSessionSlot(
  slots: CheckInSessionOption[],
  now = new Date(),
): string {
  if (slots.length === 0) return '';
  const key = manilaDateKey(now);
  const preferred = `${key}_${manilaHour(now) < 12 ? 'AM' : 'PM'}`;
  if (slots.some((s) => s.value === preferred)) return preferred;
  const todayAm = slots.find((s) => s.value === `${key}_AM`);
  if (todayAm) return todayAm.value;
  return slots[0].value;
}

export function isValidSessionSlotFormat(slot: string): boolean {
  return slot === '' || SLOT_RE.test(slot);
}

export function sessionLabelForSlot(
  slots: CheckInSessionOption[],
  sessionSlot: string | null | undefined,
): string | null {
  if (!sessionSlot) return null;
  return slots.find((s) => s.value === sessionSlot)?.label ?? sessionSlot;
}
