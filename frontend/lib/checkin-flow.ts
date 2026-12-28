export type CheckInMethodValue = 'QR_CODE' | 'MANUAL';

export type CheckInMethodSource = 'scan' | 'typed' | 'search' | 'manual-card' | 'self';

export function checkInMethodForSource(source: CheckInMethodSource): CheckInMethodValue {
  if (source === 'scan' || source === 'self') return 'QR_CODE';
  return 'MANUAL';
}

export function checkedInKey(communityId: string, sessionSlot = ''): string {
  return `${communityId.trim().toUpperCase()}|${sessionSlot}`;
}

export function isAlreadyCheckedInLocal(
  checkedInKeys: Set<string>,
  communityId: string,
  sessionSlot = '',
): boolean {
  return checkedInKeys.has(checkedInKey(communityId, sessionSlot));
}

export function duplicateSlotConfirmMessage(title: string): string {
  return `This event is a duplicate of another session. Check in to "${title}" instead?`;
}

export function isMemberCheckedInForEvent(
  attendances: Array<{ eventId: string; sessionSlot?: string | null }>,
  eventId: string,
  sessionSlot?: string,
): boolean {
  return attendances.some((row) => {
    if (row.eventId !== eventId) return false;
    if (sessionSlot == null || sessionSlot === '') return true;
    return (row.sessionSlot ?? '') === sessionSlot;
  });
}

export function eventRegistrationsHref(eventId: string): string {
  return `/event-registrations?eventId=${encodeURIComponent(eventId)}`;
}

/** Duplicate-slot retry must use the canonical id, not the currently selected event. */
export function resolveCheckInEventId(
  selectedEventId: string,
  eventIdOverride?: string,
): string {
  return eventIdOverride || selectedEventId;
}
