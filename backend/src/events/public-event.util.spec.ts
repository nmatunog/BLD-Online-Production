import { toPublicEvent } from './public-event.util';

describe('toPublicEvent', () => {
  it('returns only the safe public subset', () => {
    const view = toPublicEvent({
      id: 'evt-1',
      title: 'ME 18',
      category: 'Marriage Encounter',
      occurrenceSubtype: null,
      startDate: new Date('2026-05-09T00:00:00.000Z'),
      endDate: new Date('2026-05-10T00:00:00.000Z'),
      startTime: '08:00',
      endTime: '17:00',
      location: 'Cebu',
      venue: 'Main Hall',
      status: 'UPCOMING',
      ministry: 'Marriage Encounter Program',
      hasRegistration: true,
      paymentInstructions: 'Send to 09xx',
      gcashQrCodeUrl: 'https://secret.example/gcash.png',
      registrationFee: 1500,
      createdById: 'user-secret',
    } as never);

    expect(view).toEqual({
      id: 'evt-1',
      title: 'ME 18',
      category: 'Marriage Encounter',
      occurrenceSubtype: null,
      startDate: new Date('2026-05-09T00:00:00.000Z'),
      endDate: new Date('2026-05-10T00:00:00.000Z'),
      startTime: '08:00',
      endTime: '17:00',
      location: 'Cebu',
      venue: 'Main Hall',
      status: 'UPCOMING',
      ministry: 'Marriage Encounter Program',
      hasRegistration: true,
    });
    expect(JSON.stringify(view)).not.toMatch(/paymentInstructions|gcashQrCodeUrl|registrationFee|createdBy/i);
  });
});
