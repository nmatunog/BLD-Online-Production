import { EventKind, EventSeriesCode, EventStatus } from '@prisma/client';
import { buildManilaDateTime, manilaMonthBounds } from '../common/utils/manila-date.helper';
import { ReportType } from './dto/report-query.dto';
import { ReportsService } from './reports.service';

describe('ReportsService Phase 2 recurring counts', () => {
  function createService(data: {
    members: Array<{
      id: string;
      apostolate?: string | null;
      ministry?: string | null;
      firstName?: string;
      lastName?: string;
      encounterType?: string;
      classNumber?: number;
    }>;
    events: Array<{
      id: string;
      startDate: Date;
      seriesCode: EventSeriesCode;
      ministry?: string | null;
      status?: EventStatus;
      eventKind?: EventKind;
      title?: string;
      category?: string;
      checkIns?: number;
    }>;
    attendance: Array<{
      memberId: string;
      eventId: string;
      checkInTime: Date;
    }>;
  }) {
    const eventsById = new Map(data.events.map((e) => [e.id, e]));
    const membersById = new Map(data.members.map((m) => [m.id, m]));
    const prisma = {
      event: {
        findMany: jest.fn().mockImplementation(async ({ where }: { where?: Record<string, unknown> }) => {
          const start = (where?.startDate as { gte?: Date; lte?: Date } | undefined)?.gte;
          const end = (where?.startDate as { gte?: Date; lte?: Date } | undefined)?.lte;
          const code = where?.seriesCode;
          return data.events
            .filter((e) => {
              if (start && e.startDate < start) return false;
              if (end && e.startDate > end) return false;
              if (code && e.seriesCode !== code) return false;
              if (where?.status && (where.status as { not?: EventStatus }).not === e.status) return false;
              return true;
            })
            .map((e) => ({
              ...e,
              _count: { attendances: e.checkIns ?? 1 },
            }));
        }),
      },
      member: {
        findMany: jest.fn().mockResolvedValue(data.members),
      },
      attendance: {
        findMany: jest.fn().mockImplementation(async ({ where }: { where?: Record<string, unknown> }) => {
          const eventFilter = where?.event as { startDate?: { gte?: Date; lte?: Date } } | undefined;
          const start = eventFilter?.startDate?.gte;
          const end = eventFilter?.startDate?.lte;
          return data.attendance
            .filter((row) => {
              const event = eventsById.get(row.eventId);
              if (!event) return false;
              if (start && event.startDate < start) return false;
              if (end && event.startDate > end) return false;
              return true;
            })
            .map((row) => ({
              ...row,
              member: membersById.get(row.memberId),
              event: eventsById.get(row.eventId),
            }));
        }),
      },
    };
    return new ReportsService(prisma as never);
  }

  it('includes members with no apostolate/ministry under Unassigned', async () => {
    const service = createService({
      members: [
        { id: 'm-assigned', apostolate: 'Pastoral Apostolate', ministry: 'Music Ministry' },
        { id: 'm-none', apostolate: null, ministry: null },
      ],
      events: [
        {
          id: 'cw-1',
          startDate: buildManilaDateTime(2026, 10, 6, 19, 0),
          seriesCode: EventSeriesCode.CW,
          checkIns: 1,
          status: EventStatus.COMPLETED,
          eventKind: EventKind.OCCURRENCE,
        },
      ],
      attendance: [],
    });
    const report = await service.generateRecurringAttendanceReport({
      reportType: ReportType.RECURRING_ATTENDANCE,
      recurringReportType: 'community',
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    });
    const rows = report.data as Array<{ apostolate: string; ministry: string }>;
    expect(rows.some((r) => r.apostolate === 'Unassigned' && r.ministry === 'Unassigned')).toBe(true);
  });

  it('counts a late check-in in the event month, not the check-in month', async () => {
    const eventStart = buildManilaDateTime(2026, 10, 27, 19, 0);
    const lateCheckIn = buildManilaDateTime(2026, 11, 1, 10, 0);
    const october = manilaMonthBounds(2026, 10);
    expect(lateCheckIn.getTime()).toBeGreaterThan(october.end.getTime());

    const service = createService({
      members: [
        {
          id: 'm-1',
          firstName: 'Ana',
          lastName: 'Cruz',
          ministry: 'Music Ministry',
          apostolate: 'Pastoral Apostolate',
          encounterType: 'ME',
          classNumber: 18,
        },
      ],
      events: [
        {
          id: 'cw-oct-31',
          startDate: eventStart,
          seriesCode: EventSeriesCode.CW,
          ministry: null,
          status: EventStatus.COMPLETED,
          eventKind: EventKind.OCCURRENCE,
          title: 'Community Worship',
          category: 'Community Worship',
          checkIns: 1,
        },
      ],
      attendance: [{ memberId: 'm-1', eventId: 'cw-oct-31', checkInTime: lateCheckIn }],
    });

    const octoberReport = await service.generateRecurringAttendanceReport({
      reportType: ReportType.RECURRING_ATTENDANCE,
      recurringReportType: 'ministry',
      ministry: 'Music Ministry',
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    });
    expect(octoberReport.data[0].corporateWorshipAttended).toBe(1);

    const novemberReport = await service.generateRecurringAttendanceReport({
      reportType: ReportType.RECURRING_ATTENDANCE,
      recurringReportType: 'ministry',
      ministry: 'Music Ministry',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    });
    expect(novemberReport.data[0].corporateWorshipAttended).toBe(0);
  });
});
