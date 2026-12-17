import { describe, expect, it } from 'vitest';
import { eventChatbotService, eventLocationFor, EVENT_LOCATION_LABELS } from './event-chatbot-service';

type Internals = { state: { step: string; data: { location: string | null } } };

function atLocationStep() {
  eventChatbotService.reset();
  (eventChatbotService as unknown as Internals).state.step = 'collectingLocation';
}

describe('event chatbot Location (same dropdown as the event forms)', () => {
  it('offers exactly the event Location areas', () => {
    expect(EVENT_LOCATION_LABELS).toEqual([
      'Cebu', 'Manila', 'Danao-Compostela', 'Balamban', 'Daan Bantayan', 'Camotes', 'Barili',
    ]);
  });

  it.each([
    ['Cebu', 'Cebu'],
    ['mandaue', 'Cebu'],
    ['Talisay City', 'Cebu'],
    ['Lapu-Lapu', 'Cebu'],
    ['Compostela', 'Danao-Compostela'],
    ['Daanbantayan', 'Daan Bantayan'],
    ['camotes', 'Camotes'],
    ['BAR', 'Barili'],
    ['Manila', 'Manila'],
  ])('maps %j to %j', (input, label) => {
    expect(eventLocationFor(input)).toBe(label);
  });

  it.each(['Waterfront Hotel', 'Dumaguete', 'xy', ''])('does not accept %j as an area', (input) => {
    expect(eventLocationFor(input)).toBeNull();
  });

  it('a tapped / typed area is stored as the dropdown label and moves on to venue', async () => {
    atLocationStep();
    const reply = await eventChatbotService.processMessage('mandaue');
    const internals = eventChatbotService as unknown as Internals;
    expect(internals.state.data.location).toBe('Cebu');
    expect(internals.state.step).toBe('collectingVenue');
    expect(reply.content).toContain('Location: Cebu');
  });

  it('re-asks with the choices for anything that is not an area', async () => {
    atLocationStep();
    const reply = await eventChatbotService.processMessage('Waterfront Hotel');
    const internals = eventChatbotService as unknown as Internals;
    expect(internals.state.step).toBe('collectingLocation');
    expect(internals.state.data.location).toBeNull();
    expect(reply.choices).toEqual(EVENT_LOCATION_LABELS);
    expect(reply.content).toContain('choose Cebu');
  });

  it('asks the location question with the choices after the end time', async () => {
    eventChatbotService.reset();
    (eventChatbotService as unknown as Internals).state.step = 'collectingEndTime';
    const reply = await eventChatbotService.processMessage('skip');
    expect(reply.choices).toEqual(EVENT_LOCATION_LABELS);
  });
});
