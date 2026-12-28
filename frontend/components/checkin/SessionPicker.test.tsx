import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SessionPicker } from './SessionPicker';
import { getCheckInSessionSlotsForEvent } from '@/lib/event-checkin-session-slots';

describe('SessionPicker', () => {
  it('renders nothing when there are no sessions', () => {
    const { container } = render(
      <SessionPicker sessions={[]} value="" onChange={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the session dropdown for multi-day events', () => {
    const sessions = getCheckInSessionSlotsForEvent({
      startDate: '2026-05-09T00:00:00+08:00',
      endDate: '2026-05-10T17:00:00+08:00',
    });
    render(
      <SessionPicker sessions={sessions} value="2026-05-09_AM" onChange={vi.fn()} />,
    );
    expect(screen.getByText('Check-in session')).toBeInTheDocument();
    expect(screen.getByRole('combobox')).toBeInTheDocument();
  });
});
