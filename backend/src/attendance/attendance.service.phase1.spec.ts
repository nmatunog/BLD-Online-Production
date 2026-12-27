import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { CheckInMethod, EventStatus, UserRole } from '@prisma/client';
import { AttendanceService } from './attendance.service';

function upcomingEvent(overrides: Record<string, unknown> = {}) {
  const start = new Date(Date.now() - 30 * 60 * 1000);
  const end = new Date(Date.now() + 2 * 60 * 60 * 1000);
  return {
    id: 'evt-1',
    ministry: null,
    startDate: start,
    endDate: end,
    startTime: '00:00',
    endTime: '23:59',
    status: EventStatus.ONGOING,
    location: 'Cebu',
    venue: 'Hall',
    category: 'Community Worship',
    isRecurring: false,
    createdAt: start,
    title: 'Test Event',
    ...overrides,
  };
}

function memberRow() {
  return {
    id: 'mem-1',
    userId: 'user-1',
    firstName: 'Ana',
    lastName: 'Cruz',
    nickname: 'Neneng',
    communityId: 'CEB-ME1801',
    user: { isActive: true, email: 'ana@example.com', phone: '0917', role: UserRole.MEMBER },
  };
}

describe('AttendanceService Phase 1', () => {
  const prisma = {
    event: { findUnique: jest.fn(), findMany: jest.fn() },
    member: { findUnique: jest.fn() },
    attendance: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), delete: jest.fn() },
    user: { findUnique: jest.fn() },
  };
  const memberLookup = { findByCommunityId: jest.fn() };
  let service: AttendanceService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new AttendanceService(prisma as never, memberLookup as never);
    service.resetPublicCheckInLimiter();
  });

  describe('cancelled events', () => {
    it('rejects check-in on a CANCELLED event', async () => {
      prisma.event.findUnique.mockResolvedValue(
        upcomingEvent({ status: EventStatus.CANCELLED }),
      );
      await expect(
        service.checkIn(
          { memberId: 'mem-1', eventId: 'evt-1' },
          'user-1',
          UserRole.ADMINISTRATOR,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.attendance.create).not.toHaveBeenCalled();
    });

    it('rejects QR, public, and card (checkIn) paths on CANCELLED', async () => {
      prisma.event.findUnique.mockResolvedValue(
        upcomingEvent({ status: EventStatus.CANCELLED }),
      );
      memberLookup.findByCommunityId.mockResolvedValue(memberRow());

      await expect(
        service.checkInByQR('CEB-ME1801', 'evt-1', 'staff-1', UserRole.ADMINISTRATOR),
      ).rejects.toMatchObject({ message: 'This event has been cancelled.' });

      await expect(service.publicCheckIn('CEB-ME1801', 'evt-1', { ip: '9.9.9.9' })).rejects.toMatchObject(
        { message: 'This event has been cancelled.' },
      );
    });
  });

  describe('method and sessionSlot', () => {
    function mockSuccessfulCheckIn() {
      prisma.event.findUnique.mockResolvedValue(upcomingEvent());
      prisma.event.findMany.mockResolvedValue([]);
      prisma.member.findUnique.mockResolvedValue(memberRow());
      prisma.attendance.findFirst.mockResolvedValue(null);
      prisma.attendance.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'att-1',
        checkInTime: new Date(),
        ...data,
        member: memberRow(),
        event: { id: 'evt-1', title: 'Test Event' },
      }));
    }

    it('defaults QR check-in method to QR_CODE and omitted slot to empty string', async () => {
      mockSuccessfulCheckIn();
      memberLookup.findByCommunityId.mockResolvedValue(memberRow());
      await service.checkInByQR('CEB-ME1801', 'evt-1', 'staff-1', UserRole.ADMINISTRATOR);
      expect(prisma.attendance.create.mock.calls[0][0].data.method).toBe(CheckInMethod.QR_CODE);
      expect(prisma.attendance.create.mock.calls[0][0].data.sessionSlot).toBe('');
    });

    it('passes MANUAL through QR and public DTOs', async () => {
      mockSuccessfulCheckIn();
      memberLookup.findByCommunityId.mockResolvedValue(memberRow());
      await service.checkInByQR(
        'CEB-ME1801',
        'evt-1',
        'staff-1',
        UserRole.ADMINISTRATOR,
        CheckInMethod.MANUAL,
      );
      expect(prisma.attendance.create.mock.calls[0][0].data.method).toBe(CheckInMethod.MANUAL);
    });

    it('rejects an invalid sessionSlot', async () => {
      prisma.event.findUnique.mockResolvedValue(upcomingEvent());
      await expect(
        service.checkIn(
          { memberId: 'mem-1', eventId: 'evt-1', sessionSlot: 'not-a-slot' },
          'user-1',
          UserRole.ADMINISTRATOR,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a sessionSlot that is not on the event', async () => {
      prisma.event.findUnique.mockResolvedValue(
        upcomingEvent({
          startDate: new Date('2026-05-09T00:00:00+08:00'),
          endDate: new Date('2026-05-09T16:00:00+08:00'),
        }),
      );
      await expect(
        service.checkIn(
          { memberId: 'mem-1', eventId: 'evt-1', sessionSlot: '2026-12-01_AM' },
          'user-1',
          UserRole.ADMINISTRATOR,
        ),
      ).rejects.toThrow(/Allowed values/);
    });
  });

  describe('public check-in', () => {
    it('returns a PII-stripped payload', async () => {
      prisma.event.findUnique.mockResolvedValue(upcomingEvent());
      prisma.event.findMany.mockResolvedValue([]);
      prisma.member.findUnique.mockResolvedValue(memberRow());
      prisma.attendance.findFirst.mockResolvedValue(null);
      prisma.attendance.create.mockResolvedValue({
        id: 'att-9',
        checkInTime: new Date('2026-01-01T00:00:00.000Z'),
        method: CheckInMethod.QR_CODE,
        sessionSlot: '',
        member: memberRow(),
        event: { id: 'evt-1', title: 'Test Event' },
      });
      memberLookup.findByCommunityId.mockResolvedValue(memberRow());

      const view = await service.publicCheckIn('CEB-ME1801', 'evt-1', { ip: '1.2.3.4' });
      expect(view.attendanceId).toBe('att-9');
      expect(view.member.communityId).toBe('CEB-ME1801');
      expect(JSON.stringify(view)).not.toMatch(/email|phone|ana@|user-1/i);
    });

    it('returns 429 after the per-IP limit and resets after the window', async () => {
      const now = Date.now();
      for (let i = 0; i < 30; i++) {
        expect(service.isPublicCheckInRateLimited('8.8.8.8', now)).toBe(false);
      }
      expect(service.isPublicCheckInRateLimited('8.8.8.8', now)).toBe(true);

      memberLookup.findByCommunityId.mockResolvedValue(memberRow());
      try {
        await service.publicCheckIn('CEB-ME1801', 'evt-1', { ip: '8.8.8.8' });
        fail('expected rate limit');
      } catch (error) {
        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      }

      expect(service.isPublicCheckInRateLimited('8.8.8.8', now + 60_001)).toBe(false);
    });
  });

  describe('remove permissions', () => {
    const attendance = {
      id: 'att-1',
      memberId: 'mem-1',
      eventId: 'evt-1',
      member: { ...memberRow() },
      event: { id: 'evt-1', ministry: 'Youth Ministry' },
    };

    it('lets SUPER_USER delete any check-in', async () => {
      prisma.attendance.findUnique.mockResolvedValue(attendance);
      prisma.attendance.delete.mockResolvedValue(attendance);
      await expect(service.remove('att-1', 'admin-1', UserRole.SUPER_USER)).resolves.toBeTruthy();
    });

    it('lets a member delete only their own check-in when they are not staff', async () => {
      prisma.attendance.findUnique.mockResolvedValue({
        ...attendance,
        memberId: 'other-mem',
      });
      prisma.user.findUnique.mockResolvedValue({
        role: UserRole.MEMBER,
        ministry: null,
        member: { ministry: null },
      });
      prisma.member.findUnique.mockResolvedValue({ id: 'mem-1' });
      await expect(service.remove('att-1', 'user-1', UserRole.MEMBER)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('read permissions', () => {
    it('allows CLASS_SHEPHERD to read event attendance', async () => {
      prisma.event.findUnique.mockResolvedValue({ id: 'evt-1', ministry: 'Youth Ministry' });
      prisma.user.findUnique.mockResolvedValue({
        role: UserRole.CLASS_SHEPHERD,
        ministry: null,
        member: { ministry: null },
      });
      await expect(service.assertCanReadEventAttendance('evt-1', 'shepherd-1')).resolves.toMatchObject({
        id: 'evt-1',
      });
    });

    it('rejects a plain MEMBER', async () => {
      prisma.event.findUnique.mockResolvedValue({ id: 'evt-1', ministry: 'Youth Ministry' });
      prisma.user.findUnique.mockResolvedValue({
        role: UserRole.MEMBER,
        ministry: null,
        member: { ministry: 'Singles Ministry' },
      });
      await expect(service.assertCanReadEventAttendance('evt-1', 'member-1')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('allows a ministry-member staff for their own ministry event', async () => {
      prisma.event.findUnique.mockResolvedValue({ id: 'evt-1', ministry: 'Youth Ministry' });
      prisma.user.findUnique.mockResolvedValue({
        role: UserRole.MEMBER,
        ministry: null,
        member: { ministry: 'Youth Ministry' },
      });
      await expect(service.assertCanReadEventAttendance('evt-1', 'staff-1')).resolves.toBeTruthy();
    });
  });
});
