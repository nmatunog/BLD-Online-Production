/**
 * Safe subset returned by GET /events/public/:id.
 * No payment instructions, GCash QR, fees, creator, or attendance counts.
 */
export type PublicEventView = {
  id: string;
  title: string;
  category: string;
  occurrenceSubtype: string | null;
  startDate: Date;
  endDate: Date;
  startTime: string | null;
  endTime: string | null;
  location: string;
  venue: string | null;
  status: string;
  ministry: string | null;
  hasRegistration: boolean;
};

export function toPublicEvent(event: {
  id: string;
  title: string;
  category: string;
  occurrenceSubtype?: string | null;
  startDate: Date;
  endDate: Date;
  startTime?: string | null;
  endTime?: string | null;
  location: string;
  venue?: string | null;
  status: string;
  ministry?: string | null;
  hasRegistration?: boolean;
}): PublicEventView {
  return {
    id: event.id,
    title: event.title,
    category: event.category,
    occurrenceSubtype: event.occurrenceSubtype ?? null,
    startDate: event.startDate,
    endDate: event.endDate,
    startTime: event.startTime ?? null,
    endTime: event.endTime ?? null,
    location: event.location,
    venue: event.venue ?? null,
    status: event.status,
    ministry: event.ministry ?? null,
    hasRegistration: event.hasRegistration ?? false,
  };
}
