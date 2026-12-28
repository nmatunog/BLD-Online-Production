import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Event } from '@/services/events.service';

const { update, push } = vi.hoisted(() => ({
  update: vi.fn(),
  push: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }),
}));

vi.mock('@/services/events.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/events.service')>();
  return {
    ...actual,
    eventsService: { update },
  };
});

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import EventEditForm, {
  canEditEvent,
  ministrySelectToApiValue,
  GENERAL_MINISTRY,
  toManilaDateInput,
} from './EventEditForm';

function sampleEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: 'evt-1',
    title: 'ME 18 Weekend',
    eventType: 'ME',
    category: 'Marriage Encounter',
    description: 'Weekend',
    startDate: '2026-05-09T00:00:00.000Z',
    endDate: '2026-05-10T00:00:00.000Z',
    startTime: '08:00',
    endTime: '17:00',
    location: 'Cebu',
    venue: 'Main Hall',
    status: 'UPCOMING',
    cancellationReason: null,
    hasRegistration: true,
    registrationFee: 1500,
    isRecurring: false,
    recurrencePattern: null,
    recurrenceDays: [],
    recurrenceInterval: null,
    monthlyType: null,
    monthlyDayOfMonth: null,
    monthlyWeekOfMonth: null,
    monthlyDayOfWeek: null,
    recurrenceTemplateId: null,
    encounterType: 'ME',
    classNumber: 18,
    ministry: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('canEditEvent', () => {
  it('allows only the four event-write roles', () => {
    expect(canEditEvent('SUPER_USER', null, 'Youth Ministry')).toBe(true);
    expect(canEditEvent('ADMINISTRATOR', null, null)).toBe(true);
    expect(canEditEvent('DCS', 'Youth Ministry', 'Singles Ministry')).toBe(true);
    expect(canEditEvent('MINISTRY_COORDINATOR', 'Youth Ministry', 'Youth Ministry')).toBe(true);
  });

  it('hides the form from members and shepherds even when ministry matches', () => {
    expect(canEditEvent('MEMBER', 'Youth Ministry', 'Youth Ministry')).toBe(false);
    expect(canEditEvent('CLASS_SHEPHERD', 'Youth Ministry', 'Youth Ministry')).toBe(false);
  });

  it('blocks a ministry coordinator from another ministry or a general event', () => {
    expect(canEditEvent('MINISTRY_COORDINATOR', 'Youth Ministry', 'Youth Ministry')).toBe(true);
    expect(canEditEvent('MINISTRY_COORDINATOR', 'Youth Ministry', 'Singles Ministry')).toBe(false);
    expect(canEditEvent('MINISTRY_COORDINATOR', 'Youth Ministry', null)).toBe(false);
  });
});

describe('ministrySelectToApiValue', () => {
  it('sends null for General so JSON does not omit the field', () => {
    expect(ministrySelectToApiValue(GENERAL_MINISTRY)).toBeNull();
    expect(ministrySelectToApiValue('')).toBeNull();
    expect(ministrySelectToApiValue('Youth Ministry')).toBe('Youth Ministry');
  });
});

describe('EventEditForm', () => {
  beforeEach(() => {
    update.mockReset();
    push.mockReset();
    update.mockResolvedValue({ success: true, data: sampleEvent() });
  });

  it('pre-fills title and saves a one-off without overwriteScope', async () => {
    render(<EventEditForm event={sampleEvent()} />);
    expect(screen.getByLabelText('Title')).toHaveValue('ME 18 Weekend');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const payload = update.mock.calls[0][1];
    expect(payload.title).toBe('ME 18 Weekend');
    expect(payload.overwriteScope).toBeUndefined();
    expect(payload.ministry).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(payload, 'ministry')).toBe(true);
    expect(push).toHaveBeenCalledWith('/events/evt-1');
  });

  it('keeps a specific ministry when that option is selected', async () => {
    render(<EventEditForm event={sampleEvent({ ministry: 'Youth Ministry' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1].ministry).toBe('Youth Ministry');
  });

  it('sends overwriteScope for a series occurrence', async () => {
    render(
      <EventEditForm
        event={sampleEvent({
          recurrenceTemplateId: 'series-1',
          isRecurring: true,
          title: 'Community Worship',
          category: 'Community Worship',
          eventType: 'Worship',
        })}
        initialScope="OCCURRENCE"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1].overwriteScope).toBe('OCCURRENCE');
  });
});

describe('toManilaDateInput', () => {
  it('formats an ISO timestamp as a Manila calendar date', () => {
    expect(toManilaDateInput('2026-05-09T16:00:00.000Z')).toBe('2026-05-10');
  });
});
