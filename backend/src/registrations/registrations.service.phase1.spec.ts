import { BadRequestException } from '@nestjs/common';
import { EventStatus } from '@prisma/client';
import { RegistrationsService } from './registrations.service';

describe('RegistrationsService Phase 1', () => {
  const tx = {
    user: { create: jest.fn() },
    member: { create: jest.fn() },
    eventRegistration: { update: jest.fn() },
  };
  const prisma = {
    event: { findUnique: jest.fn() },
    eventRegistration: { count: jest.fn(), create: jest.fn(), update: jest.fn() },
    eventCandidate: { findFirst: jest.fn() },
    user: { findUnique: jest.fn(), findFirst: jest.fn() },
    member: { create: jest.fn() },
    communityIdCounter: { upsert: jest.fn() },
    $transaction: jest.fn(),
  };
  let service: RegistrationsService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new RegistrationsService(prisma as never);
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      hasRegistration: true,
      maxParticipants: null,
      registrationFee: null,
      status: EventStatus.UPCOMING,
    });
    prisma.eventRegistration.create.mockResolvedValue({ id: 'reg-1', notes: 'City: Cebu, Encounter: SPE, Class: 11' });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.communityIdCounter.upsert.mockResolvedValue({ nextSequence: 2 });
    prisma.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
    tx.user.create.mockResolvedValue({ id: 'user-new' });
    tx.member.create.mockResolvedValue({ id: 'member-new' });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('does not write a temp password into registration notes', async () => {
    await service.registerNonMember('e1', {
      firstName: 'Ana',
      lastName: 'Cruz',
      email: 'ana@example.com',
      city: 'Cebu',
      encounterType: 'SPE',
      classNumber: '11',
    } as never);

    const noteWrites = tx.eventRegistration.update.mock.calls.map(
      (call: [{ data: { notes?: string; memberId?: string } }]) => call[0]?.data?.notes,
    );
    expect(noteWrites.every((notes) => !notes || !/TEMP PASSWORD/i.test(notes))).toBe(true);
    const createNotes = prisma.eventRegistration.create.mock.calls[0][0].data.notes as string;
    expect(createNotes).not.toMatch(/TEMP PASSWORD/i);
  });

  it('rejects candidate quick check-in on a CANCELLED event', async () => {
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      hasRegistration: true,
      status: EventStatus.CANCELLED,
      startDate: new Date(),
      endDate: new Date(),
    });
    await expect(
      service.quickRegisterAndCheckInCandidate('e1', 'cand-1', { sessionSlot: '2026-05-09_AM' } as never, 'staff-1'),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.eventCandidate.findFirst).not.toHaveBeenCalled();
  });
});
