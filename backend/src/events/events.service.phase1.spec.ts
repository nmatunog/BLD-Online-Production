import { ForbiddenException } from '@nestjs/common';
import { EventKind, EventStatus, UserRole } from '@prisma/client';
import { EventsService } from './events.service';

describe('EventsService Phase 1', () => {
  const prisma = {
    event: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const bunny = {};
  let service: EventsService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new EventsService(prisma as never, bunny as never);
    prisma.event.findMany.mockResolvedValue([]);
    prisma.event.count.mockResolvedValue(0);
  });

  function listWhere() {
    const listCall = prisma.event.findMany.mock.calls.find(
      (call: [{ skip?: number }]) => call[0] && call[0].skip !== undefined,
    );
    return listCall?.[0]?.where;
  }

  it('maps eventType=RECURRING to recurrence, not the stored string', async () => {
    await service.findAll({ eventType: 'RECURRING', page: 1, limit: 10 } as never, {
      role: UserRole.SUPER_USER,
    });
    const where = listWhere();
    expect(where.eventType).toBeUndefined();
    expect(where.AND).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          OR: expect.arrayContaining([
            { isRecurring: true },
            { eventKind: EventKind.OCCURRENCE },
            { recurrenceTemplateId: { not: null } },
          ]),
        }),
      ]),
    );
  });

  it('maps eventType=NON_RECURRING to non-series one-offs', async () => {
    await service.findAll({ eventType: 'NON_RECURRING', page: 1, limit: 10 } as never, {
      role: UserRole.SUPER_USER,
    });
    const where = listWhere();
    expect(where.eventType).toBeUndefined();
    expect(where.AND).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          isRecurring: false,
          recurrenceTemplateId: null,
        }),
      ]),
    );
  });

  it('keeps exact match for other eventType values', async () => {
    await service.findAll({ eventType: 'ME', page: 1, limit: 10 } as never, {
      role: UserRole.SUPER_USER,
    });
    const where = listWhere();
    expect(where.eventType).toBe('ME');
  });

  describe('coordinator mutate scope', () => {
    const youthEvent = {
      id: 'evt-1',
      ministry: 'Youth Ministry',
      status: EventStatus.UPCOMING,
      recurrenceTemplateId: null,
      _count: { attendances: 0, registrations: 0 },
      classShepherds: [],
    };

    it('allows a coordinator to cancel their own ministry event', async () => {
      prisma.event.findUnique.mockResolvedValue(youthEvent);
      prisma.event.update.mockResolvedValue({ ...youthEvent, status: EventStatus.CANCELLED });
      await expect(
        service.cancel('evt-1', { cancellationReason: 'Rain' }, {
          role: UserRole.MINISTRY_COORDINATOR,
          ministry: 'Youth Ministry',
        }),
      ).resolves.toBeTruthy();
    });

    it('rejects a coordinator cancelling another ministry or a general event', async () => {
      prisma.event.findUnique.mockResolvedValue({ ...youthEvent, ministry: 'Singles Ministry' });
      await expect(
        service.cancel('evt-1', { cancellationReason: 'Rain' }, {
          role: UserRole.MINISTRY_COORDINATOR,
          ministry: 'Youth Ministry',
        }),
      ).rejects.toThrow(ForbiddenException);

      prisma.event.findUnique.mockResolvedValue({ ...youthEvent, ministry: null });
      await expect(
        service.cancel('evt-1', { cancellationReason: 'Rain' }, {
          role: UserRole.MINISTRY_COORDINATOR,
          ministry: 'Youth Ministry',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows admins to cancel any event', async () => {
      prisma.event.findUnique.mockResolvedValue({ ...youthEvent, ministry: null });
      prisma.event.update.mockResolvedValue({ ...youthEvent, status: EventStatus.CANCELLED });
      await expect(
        service.cancel('evt-1', { cancellationReason: 'Rain' }, {
          role: UserRole.ADMINISTRATOR,
        }),
      ).resolves.toBeTruthy();
    });

    it('rejects a coordinator editing another ministry one-off (plain PUT)', async () => {
      prisma.event.findUnique.mockResolvedValue({
        ...youthEvent,
        ministry: 'Singles Ministry',
        recurrenceTemplateId: null,
      });
      await expect(
        service.update(
          'evt-1',
          { title: 'Nope' } as never,
          'coord-1',
          UserRole.MINISTRY_COORDINATOR,
          'Youth Ministry',
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.event.update).not.toHaveBeenCalled();
    });

    it('rejects a coordinator editing a general one-off with no ministry', async () => {
      prisma.event.findUnique.mockResolvedValue({
        ...youthEvent,
        ministry: null,
        recurrenceTemplateId: null,
      });
      await expect(
        service.update(
          'evt-1',
          { title: 'Nope' } as never,
          'coord-1',
          UserRole.MINISTRY_COORDINATOR,
          'Youth Ministry',
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.event.update).not.toHaveBeenCalled();
    });

    it('rejects a coordinator editing another ministry single occurrence', async () => {
      prisma.event.findUnique.mockResolvedValue({
        ...youthEvent,
        ministry: 'Singles Ministry',
        recurrenceTemplateId: 'series-1',
      });
      await expect(
        service.update(
          'evt-1',
          { title: 'Nope', overwriteScope: 'OCCURRENCE' } as never,
          'coord-1',
          UserRole.MINISTRY_COORDINATOR,
          'Youth Ministry',
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.event.update).not.toHaveBeenCalled();
    });
  });
});
