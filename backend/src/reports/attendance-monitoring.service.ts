import { ForbiddenException, Injectable } from '@nestjs/common';
import { EventKind, EventSeriesCode } from '@prisma/client';
import ExcelJS from 'exceljs';
import { PrismaService } from '../common/prisma/prisma.service';
import { getManilaDateParts, manilaYearBounds, toManilaDateString } from '../common/utils/manila-date.helper';
import {
  UNASSIGNED_MINISTRY,
  averagePct,
  compareEncounterClasses,
  compareMinistries,
  countAttendedHeld,
  countAttendedHeldFromEvents,
  countWscWithCarryover,
  countYtdWscAcrossMinistries,
  encounterClassLabel,
  eventsInManilaMonth,
  formatMemberReportName,
  gridPctCell,
  gridWeekMark,
  isCwEvent,
  isReportableOccurrence,
  isSessionHeld,
  isWscEvent,
  mapMonthWeekSlots,
  memberMinistryNote,
  ministryAtPeriodEnd,
  needsFollowUp,
  reportPeriodDateBounds,
  resolveAttendanceMonitoringMinistry,
  resolveCommunityStartDate,
  resolveMinistryRanges,
  sessionStatus,
  wscEventsForMinistry,
  type AttendanceWeekSlot,
  type MemberEligibility,
  type SessionEventInput,
  type WeekMark,
} from './attendance-monitoring.helpers';
import type {
  AttendanceMonitoringMemberRow,
  AttendanceMonitoringReport,
  MemberMonthBreakdown,
} from './attendance-monitoring.types';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

@Injectable()
export class AttendanceMonitoringService {
  constructor(private readonly prisma: PrismaService) {}

  async getReport(
    query: {
      year: number;
      month?: number;
      ministry?: string;
      encounterType?: string;
      classNumber?: number;
      groupBy?: 'ministry' | 'encounterClass';
    },
    user: { role?: string | null; ministry?: string | null },
  ): Promise<AttendanceMonitoringReport> {
    const scope = resolveAttendanceMonitoringMinistry(user, query.ministry);
    if (scope.forbidden) {
      throw new ForbiddenException('Attendance Monitoring is available to administrators only.');
    }

    const year = query.year;
    const month = query.month ?? null;
    const ministryFilter = scope.ministry;
    const encounterTypeFilter = query.encounterType?.trim() || null;
    const classNumberFilter = query.classNumber ?? null;
    const groupBy = query.groupBy === 'encounterClass' ? 'encounterClass' : 'ministry';

    const { start, end } = manilaYearBounds(year);
    const generatedAt = new Date();

    const periodBounds = reportPeriodDateBounds(year, month, generatedAt);

    const [members, events] = await Promise.all([
      this.prisma.member.findMany({
        where: {
          user: { isActive: true },
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          middleName: true,
          ministry: true,
          encounterType: true,
          classNumber: true,
          attendanceStartDate: true,
          createdAt: true,
        },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      }),
      this.prisma.event.findMany({
        where: {
          startDate: { gte: start, lte: end },
          eventKind: { not: EventKind.SERIES },
          seriesCode: { in: [EventSeriesCode.CW, EventSeriesCode.WSC] },
        },
        select: {
          id: true,
          startDate: true,
          status: true,
          seriesCode: true,
          ministry: true,
          eventKind: true,
          _count: { select: { attendances: true } },
        },
        orderBy: { startDate: 'asc' },
      }),
    ]);

    const memberIds = members.map((m) => m.id);
    const eventIds = events.map((e) => e.id);
    const [attendanceRows, earliestCheckIns, historyRows] = await Promise.all([
      eventIds.length
        ? this.prisma.attendance.findMany({
            where: { eventId: { in: eventIds } },
            select: { memberId: true, eventId: true },
          })
        : Promise.resolve([]),
      memberIds.length
        ? this.prisma.attendance.groupBy({
            by: ['memberId'],
            where: { memberId: { in: memberIds } },
            _min: { checkInTime: true },
          })
        : Promise.resolve([]),
      memberIds.length
        ? this.prisma.memberMinistryHistory.findMany({
            where: { memberId: { in: memberIds } },
            select: { memberId: true, ministry: true, startDate: true, endDate: true },
            orderBy: { startDate: 'asc' },
          })
        : Promise.resolve([]),
    ]);

    const attendedByMember = new Map<string, Set<string>>();
    for (const row of attendanceRows) {
      let set = attendedByMember.get(row.memberId);
      if (!set) {
        set = new Set();
        attendedByMember.set(row.memberId, set);
      }
      set.add(row.eventId);
    }

    const earliestByMember = new Map<string, Date>();
    for (const row of earliestCheckIns) {
      if (row._min.checkInTime) {
        earliestByMember.set(row.memberId, row._min.checkInTime);
      }
    }

    const historyByMember = new Map<string, typeof historyRows>();
    for (const row of historyRows) {
      const list = historyByMember.get(row.memberId) ?? [];
      list.push(row);
      historyByMember.set(row.memberId, list);
    }

    const eligibilityByMember = new Map<string, MemberEligibility>();
    for (const member of members) {
      const communityStart = resolveCommunityStartDate({
        attendanceStartDate: member.attendanceStartDate,
        earliestCheckIn: earliestByMember.get(member.id) ?? null,
        createdAt: member.createdAt,
      });
      eligibilityByMember.set(member.id, {
        communityStart,
        ranges: resolveMinistryRanges({
          currentMinistry: member.ministry,
          history: historyByMember.get(member.id) ?? [],
          communityStart,
        }),
      });
    }

    const scopedMembers = members.filter((member) => {
      const eligibility = eligibilityByMember.get(member.id);
      const current = ministryAtPeriodEnd(
        eligibility?.ranges ?? [],
        periodBounds.end,
        member.ministry,
      );
      if (ministryFilter && current !== ministryFilter) return false;
      if (encounterTypeFilter && (member.encounterType || '').trim() !== encounterTypeFilter) {
        return false;
      }
      if (classNumberFilter != null && member.classNumber !== classNumberFilter) {
        return false;
      }
      return true;
    });

    const sessions: SessionEventInput[] = events.map((e) => ({
      id: e.id,
      startDate: e.startDate,
      status: e.status,
      seriesCode: e.seriesCode,
      ministry: e.ministry,
      eventKind: e.eventKind,
      checkInCount: e._count.attendances,
    }));

    const reportable = sessions.filter(isReportableOccurrence);
    const allCw = reportable.filter(isCwEvent);
    const allWsc = reportable.filter(isWscEvent);

    const nowParts = getManilaDateParts(generatedAt);
    const ytdThroughMonth = month ?? (nowParts.year === year ? nowParts.month : 12);
    const ytdCw = allCw.filter((e) => getManilaDateParts(e.startDate).month <= ytdThroughMonth);
    const ytdWscEvents = allWsc.filter((e) => getManilaDateParts(e.startDate).month <= ytdThroughMonth);

    // Single-month view uses that month's sessions. All-months counts use every held
    // YTD session (same basis as YTD), not the first 5 week slots of the year.
    const periodCw = month ? eventsInManilaMonth(allCw, year, month) : ytdCw;
    const periodWscAll = month ? eventsInManilaMonth(allWsc, year, month) : ytdWscEvents;

    const cwWeekSlots = month ? mapMonthWeekSlots(periodCw) : [];

    const wscMinistries = new Set<string>();
    if (ministryFilter) {
      wscMinistries.add(ministryFilter);
    }
    for (const m of scopedMembers) {
      const eligibility = eligibilityByMember.get(m.id);
      const current = ministryAtPeriodEnd(
        eligibility?.ranges ?? [],
        periodBounds.end,
        m.ministry,
      );
      wscMinistries.add(current);
      for (const range of eligibility?.ranges ?? []) {
        wscMinistries.add(range.ministry);
      }
    }
    if (!ministryFilter) {
      for (const e of periodWscAll) {
        if (e.ministry) wscMinistries.add(e.ministry);
      }
    }

    const wscByMinistrySlots: Record<string, ReturnType<typeof mapMonthWeekSlots>> = {};
    for (const ministryName of wscMinistries) {
      const key = ministryName === UNASSIGNED_MINISTRY ? null : ministryName;
      wscByMinistrySlots[ministryName] = mapMonthWeekSlots(
        wscEventsForMinistry(periodWscAll, key),
      );
    }
    const periodWscForSummary = ministryFilter
      ? wscEventsForMinistry(periodWscAll, ministryFilter)
      : periodWscAll;

    const groupsMap = new Map<string, typeof scopedMembers>();
    for (const member of scopedMembers) {
      const eligibility = eligibilityByMember.get(member.id);
      const displayMinistry = ministryAtPeriodEnd(
        eligibility?.ranges ?? [],
        periodBounds.end,
        member.ministry,
      );
      const key =
        groupBy === 'encounterClass'
          ? encounterClassLabel(member.encounterType, member.classNumber)
          : displayMinistry;
      const list = groupsMap.get(key) ?? [];
      list.push(member);
      groupsMap.set(key, list);
    }

    const periodWscForMemberPct = periodWscAll;

    const cwSlotsByMonth: AttendanceWeekSlot[][] = [];
    const wscSlotsByMonthByMinistry: Array<Record<string, AttendanceWeekSlot[]>> = [];
    const wscEventsByMonth: SessionEventInput[][] = [];
    for (let m = 1; m <= 12; m++) {
      const monthCw = eventsInManilaMonth(allCw, year, m);
      const monthWsc = eventsInManilaMonth(allWsc, year, m);
      cwSlotsByMonth[m] = mapMonthWeekSlots(monthCw);
      wscEventsByMonth[m] = monthWsc;
      const byMinistry: Record<string, AttendanceWeekSlot[]> = {};
      for (const ministryName of wscMinistries) {
        const key = ministryName === UNASSIGNED_MINISTRY ? null : ministryName;
        byMinistry[ministryName] = mapMonthWeekSlots(wscEventsForMinistry(monthWsc, key));
      }
      wscSlotsByMonthByMinistry[m] = byMinistry;
    }

    const sortGroups = groupBy === 'encounterClass' ? compareEncounterClasses : compareMinistries;

    const groups = [...groupsMap.entries()]
      .sort(([a], [b]) => sortGroups(a, b))
      .map(([groupName, groupMembers]) => {
        const rows: AttendanceMonitoringMemberRow[] = groupMembers.map((member) => {
          const attended = attendedByMember.get(member.id) ?? new Set<string>();
          const eligibility = eligibilityByMember.get(member.id) ?? {
            communityStart: toManilaDateString(member.createdAt),
            ranges: [],
          };
          const displayMinistry = ministryAtPeriodEnd(
            eligibility.ranges,
            periodBounds.end,
            member.ministry,
          );
          const note = memberMinistryNote(eligibility.ranges, displayMinistry, periodBounds.start);
          const wscSlots = wscByMinistrySlots[displayMinistry] ?? [];
          const ytdCwStats = countAttendedHeldFromEvents(ytdCw, attended, {
            communityStart: eligibility.communityStart,
          });
          const ytdWscStats = countYtdWscAcrossMinistries(
            ytdWscEvents,
            attended,
            eligibility.ranges,
            eligibility.communityStart,
          );

          let cw;
          let wsc;
          if (month) {
            cw = countAttendedHeld(cwWeekSlots, attended, {
              communityStart: eligibility.communityStart,
            });
            wsc = countWscWithCarryover(
              wscSlots,
              wscByMinistrySlots,
              attended,
              eligibility.ranges,
              displayMinistry,
              eligibility.communityStart,
              periodWscForMemberPct,
            );
          } else {
            const cwCounts = countAttendedHeldFromEvents(periodCw, attended, {
              communityStart: eligibility.communityStart,
            });
            const wscCounts = countYtdWscAcrossMinistries(
              periodWscForMemberPct,
              attended,
              eligibility.ranges,
              eligibility.communityStart,
            );
            cw = { ...cwCounts, weeks: [] as WeekMark[] };
            wsc = { ...wscCounts, weeks: [] as WeekMark[], weekMinistries: [] as Array<string | null> };
          }

          const months: MemberMonthBreakdown[] = [];
          for (let m = 1; m <= 12; m++) {
            const monthCwSlots = cwSlotsByMonth[m] ?? [];
            const monthWscSlotsMap = wscSlotsByMonthByMinistry[m] ?? {};
            const monthWscSlots = monthWscSlotsMap[displayMinistry] ?? [];
            months.push({
              month: m,
              cw: countAttendedHeld(monthCwSlots, attended, {
                communityStart: eligibility.communityStart,
              }),
              wsc: countWscWithCarryover(
                monthWscSlots,
                monthWscSlotsMap,
                attended,
                eligibility.ranges,
                displayMinistry,
                eligibility.communityStart,
                wscEventsByMonth[m] ?? [],
              ),
            });
          }

          return {
            id: member.id,
            name: formatMemberReportName(member),
            firstName: member.firstName,
            lastName: member.lastName,
            ministry: member.ministry,
            encounterType: member.encounterType ?? null,
            classNumber: member.classNumber ?? null,
            attendanceStartDate: member.attendanceStartDate
              ? toManilaDateString(member.attendanceStartDate)
              : null,
            effectiveCommunityStart: eligibility.communityStart,
            joinedMinistryOn: note.joinedMinistryOn,
            ministryNote: note.ministryNote,
            cw,
            wsc,
            ytdCw: ytdCwStats,
            ytdWsc: ytdWscStats,
            needsFollowUp: needsFollowUp(cw.pct, wsc.pct),
            months,
          };
        });

        return {
          ministry: groupName,
          avgCwPct: averagePct(rows.map((r) => r.cw.pct)),
          avgWscPct: averagePct(rows.map((r) => r.wsc.pct)),
          avgYtdCwPct: averagePct(rows.map((r) => r.ytdCw.pct)),
          avgYtdWscPct: averagePct(rows.map((r) => r.ytdWsc.pct)),
          members: rows,
        };
      });

    const allRows = groups.flatMap((g) => g.members);
    const uniqueHeldIds = new Set<string>();
    const uniqueCancelledIds = new Set<string>();
    for (const e of [...periodCw, ...periodWscForSummary]) {
      const status = sessionStatus(e);
      if (status === 'held') uniqueHeldIds.add(e.id);
      if (status === 'cancelled') uniqueCancelledIds.add(e.id);
    }

    return {
      year,
      month,
      ministry: ministryFilter,
      encounterType: encounterTypeFilter,
      classNumber: classNumberFilter,
      groupBy,
      timezone: 'Asia/Manila',
      generatedAt: generatedAt.toISOString(),
      summary: {
        members: allRows.length,
        ministries: groups.filter((g) => g.ministry !== UNASSIGNED_MINISTRY || g.members.length > 0)
          .length,
        avgCwPct: averagePct(allRows.map((r) => r.cw.pct)),
        avgWscPct: averagePct(allRows.map((r) => r.wsc.pct)),
        ytdAvgCwPct: averagePct(allRows.map((r) => r.ytdCw.pct)),
        ytdAvgWscPct: averagePct(allRows.map((r) => r.ytdWsc.pct)),
        sessionsHeld: uniqueHeldIds.size,
        cwHeld: periodCw.filter(isSessionHeld).length,
        wscHeld: periodWscForSummary.filter(isSessionHeld).length,
        cancelled: uniqueCancelledIds.size,
      },
      weeks: {
        cw: cwWeekSlots,
        wscByMinistry: Object.fromEntries(
          [...wscMinistries].map((name) => [name, wscByMinistrySlots[name] ?? []]),
        ),
      },
      groups,
    };
  }

  async exportWorkbook(
    query: {
      year: number;
      month?: number;
      ministry?: string;
      encounterType?: string;
      classNumber?: number;
      groupBy?: 'ministry' | 'encounterClass';
      format?: 'xlsx' | 'csv';
      layout?: 'summary' | 'grid';
    },
    user: { role?: string | null; ministry?: string | null },
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const report = await this.getReport(query, user);
    const format = query.format ?? 'xlsx';
    const layout = query.layout ?? 'summary';
    const periodLabel = this.periodLabel(report.year, report.month);
    const ministryLabel = report.ministry || 'All';

    if (layout === 'grid') {
      const yearLabel = report.month ? `${MONTH_NAMES[report.month - 1]} ${report.year}` : String(report.year);
      const baseName = `BLD Attendance Monitoring ${yearLabel} grid`;
      if (format === 'csv') {
        return {
          buffer: Buffer.from(this.toGridCsv(report), 'utf8'),
          filename: `${baseName}.csv`,
          contentType: 'text/csv; charset=utf-8',
        };
      }
      return {
        buffer: await this.toGridXlsx(report),
        filename: `${baseName}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }

    const baseName = `BLD Attendance Monitoring ${periodLabel}`;
    if (format === 'csv') {
      const csv = this.toCsv(report);
      return {
        buffer: Buffer.from(csv, 'utf8'),
        filename: `${baseName}.csv`,
        contentType: 'text/csv; charset=utf-8',
      };
    }

    const buffer = await this.toXlsx(report, periodLabel, ministryLabel);
    return {
      buffer,
      filename: `${baseName}.xlsx`,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  periodLabel(year: number, month: number | null): string {
    if (!month) return String(year);
    return `${MONTH_NAMES[month - 1]} ${year}`;
  }

  private formatPct(pct: number | null): string {
    return pct == null ? '—' : `${pct}%`;
  }

  private formatAttHeld(attended: number, held: number): string {
    return held === 0 ? '—' : `${attended}/${held}`;
  }

  private memberExportName(member: { name: string; ministryNote: string | null }): string {
    return member.ministryNote ? `${member.name} (${member.ministryNote})` : member.name;
  }

  private toCsv(report: AttendanceMonitoringReport): string {
    const headers = [
      'Member',
      'Ministry',
      'CW att/held',
      'CW %',
      'WSC att/held',
      'WSC %',
      'YTD CW %',
      'YTD WSC %',
      'Needs follow-up',
    ];
    const lines = [headers.join(',')];
    for (const group of report.groups) {
      for (const member of group.members) {
        lines.push(
          [
            csvCell(this.memberExportName(member)),
            csvCell(group.ministry),
            csvCell(this.formatAttHeld(member.cw.attended, member.cw.held)),
            csvCell(this.formatPct(member.cw.pct)),
            csvCell(this.formatAttHeld(member.wsc.attended, member.wsc.held)),
            csvCell(this.formatPct(member.wsc.pct)),
            csvCell(this.formatPct(member.ytdCw.pct)),
            csvCell(this.formatPct(member.ytdWsc.pct)),
            member.needsFollowUp ? 'yes' : '',
          ].join(','),
        );
      }
      lines.push(
        [
          csvCell(`${group.ministry} average`),
          '',
          '',
          csvCell(this.formatPct(group.avgCwPct)),
          '',
          csvCell(this.formatPct(group.avgWscPct)),
          csvCell(this.formatPct(group.avgYtdCwPct)),
          csvCell(this.formatPct(group.avgYtdWscPct)),
          '',
        ].join(','),
      );
    }
    return lines.join('\n');
  }

  private async toXlsx(
    report: AttendanceMonitoringReport,
    periodLabel: string,
    ministryLabel: string,
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'BLD Online';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Attendance', {
      views: [{ state: 'frozen', ySplit: 5, xSplit: 1 }],
    });

    sheet.mergeCells('A1:H1');
    sheet.getCell('A1').value = 'BLD Cebu — Attendance Report';
    sheet.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FF1E3A5F' } };

    sheet.mergeCells('A2:H2');
    sheet.getCell('A2').value = 'Community Worship (CW) & WSC';
    sheet.getCell('A2').font = { size: 11, color: { argb: 'FF334155' } };

    sheet.getCell('A3').value = `Period: ${periodLabel}`;
    sheet.getCell('C3').value = `Ministry: ${ministryLabel}`;
    sheet.getCell('F3').value = `Generated: ${formatGeneratedManila(report.generatedAt)}`;

    sheet.getCell('A4').value = `Members: ${report.summary.members}`;
    sheet.getCell('C4').value = `Avg CW: ${this.formatPct(report.summary.avgCwPct)} (YTD ${this.formatPct(report.summary.ytdAvgCwPct)})`;
    sheet.getCell('E4').value = `Avg WSC: ${this.formatPct(report.summary.avgWscPct)} (YTD ${this.formatPct(report.summary.ytdAvgWscPct)})`;
    sheet.getCell('G4').value = `Sessions held / cancelled: ${report.summary.sessionsHeld} / ${report.summary.cancelled}`;

    const header = sheet.addRow([
      'Member',
      'Ministry',
      'CW att/held',
      'CW %',
      'WSC att/held',
      'WSC %',
      'YTD CW %',
      'YTD WSC %',
    ]);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
      cell.alignment = { vertical: 'middle' };
    });

    for (const group of report.groups) {
      for (const member of group.members) {
        const row = sheet.addRow([
          this.memberExportName(member),
          group.ministry,
          this.formatAttHeld(member.cw.attended, member.cw.held),
          this.formatPct(member.cw.pct),
          this.formatAttHeld(member.wsc.attended, member.wsc.held),
          this.formatPct(member.wsc.pct),
          this.formatPct(member.ytdCw.pct),
          this.formatPct(member.ytdWsc.pct),
        ]);
        if (member.needsFollowUp) {
          const cwCell = row.getCell(4);
          const wscCell = row.getCell(6);
          if (member.cw.pct != null && member.cw.pct < 50) {
            cwCell.font = { color: { argb: 'FFC2410C' }, bold: true };
          }
          if (member.wsc.pct != null && member.wsc.pct < 50) {
            wscCell.font = { color: { argb: 'FFC2410C' }, bold: true };
          }
        }
      }
      const avg = sheet.addRow([
        `${group.ministry} average`,
        '',
        '',
        this.formatPct(group.avgCwPct),
        '',
        this.formatPct(group.avgWscPct),
        this.formatPct(group.avgYtdCwPct),
        this.formatPct(group.avgYtdWscPct),
      ]);
      avg.font = { bold: true };
      avg.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      });
    }

    sheet.addRow([]);
    sheet.addRow([
      'Legend: % = attended ÷ sessions held after the community attendance start. Attendance follows the member to their current ministry. WSC denominator on each date = held WSC of the ministry they belonged to that day. YTD WSC % uses the same rule across the year. Sessions before the community start are not counted (— if none eligible). Orange = below 50% (follow-up suggested).',
    ]);
    sheet.mergeCells(`A${sheet.lastRow!.number}:H${sheet.lastRow!.number}`);

    sheet.columns = [
      { width: 28 },
      { width: 22 },
      { width: 14 },
      { width: 10 },
      { width: 14 },
      { width: 10 },
      { width: 12 },
      { width: 12 },
    ];

    const out = await workbook.xlsx.writeBuffer();
    return Buffer.from(out);
  }

  private gridMonths(report: AttendanceMonitoringReport): number[] {
    if (report.month) return [report.month];
    return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  }

  private monthBlockValues(monthData: MemberMonthBreakdown | undefined): string[] {
    const emptyWeeks = Array(5).fill('');
    const cwWeeks = [...(monthData?.cw.weeks ?? []), ...emptyWeeks].slice(0, 5).map(gridWeekMark);
    const wscWeeks = [...(monthData?.wsc.weeks ?? []), ...emptyWeeks].slice(0, 5).map(gridWeekMark);
    return [
      ...cwWeeks,
      ...wscWeeks,
      monthData ? String(monthData.cw.attended) : '',
      gridPctCell(monthData?.cw.pct ?? null),
      monthData ? String(monthData.wsc.attended) : '',
      gridPctCell(monthData?.wsc.pct ?? null),
    ];
  }

  private monthHeaderRow2(): string[] {
    return [
      'CW W1',
      'CW W2',
      'CW W3',
      'CW W4',
      'CW W5',
      'WSC W1',
      'WSC W2',
      'WSC W3',
      'WSC W4',
      'WSC W5',
      'CW n',
      'CW %',
      'WSC n',
      'WSC %',
    ];
  }

  private toGridCsv(report: AttendanceMonitoringReport): string {
    const months = this.gridMonths(report);
    const header1 = [
      "MINISTRY / MEMBER'S NAME",
      ...months.flatMap((m) => {
        const name = MONTH_NAMES[m - 1].toUpperCase();
        return [name, ...Array(13).fill('')];
      }),
      'TOTAL CW %',
      'TOTAL WSC %',
    ];
    const header2 = ['', ...months.flatMap(() => this.monthHeaderRow2()), '', ''];
    const lines = [header1.map(csvCell).join(','), header2.map(csvCell).join(',')];

    for (const group of report.groups) {
      lines.push([csvCell(group.ministry), ...Array(header1.length - 1).fill('')].join(','));
      for (const member of group.members) {
        const monthCells = months.flatMap((m) => {
          const monthData = member.months.find((row) => row.month === m);
          return this.monthBlockValues(monthData);
        });
        lines.push(
          [
            csvCell(this.memberExportName(member)),
            ...monthCells.map((v) => csvCell(v)),
            csvCell(gridPctCell(member.ytdCw.pct)),
            csvCell(gridPctCell(member.ytdWsc.pct)),
          ].join(','),
        );
      }
      const blankMonth = months.flatMap((m) => [
        ...Array(10).fill(''),
        '',
        gridPctCell(averagePct(group.members.map((mem) => mem.months.find((row) => row.month === m)?.cw.pct ?? null))),
        '',
        gridPctCell(averagePct(group.members.map((mem) => mem.months.find((row) => row.month === m)?.wsc.pct ?? null))),
      ]);
      lines.push(
        [
          csvCell(`${group.ministry} average`),
          ...blankMonth.map((v) => csvCell(v)),
          csvCell(gridPctCell(group.avgYtdCwPct)),
          csvCell(gridPctCell(group.avgYtdWscPct)),
        ].join(','),
      );
    }
    lines.push('');
    lines.push(
      csvCell(
        'Legend: ✓ = attended, – = absent, blank = cancelled (not counted), not held, or not yet a member. % = attended ÷ sessions held. n/a = no eligible sessions.',
      ),
    );
    return lines.join('\n');
  }

  private async toGridXlsx(report: AttendanceMonitoringReport): Promise<Buffer> {
    const months = this.gridMonths(report);
    const monthBlockCols = 14;
    const lastCol = 1 + months.length * monthBlockCols + 2;
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'BLD Online';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Attendance', {
      views: [{ state: 'frozen', ySplit: 3, xSplit: 1 }],
    });

    const navy = 'FF1E3A5F';
    const slateHeader = 'FFE2E8F0';
    const ministryFill = 'FFCBD5E1';
    const greyMark = 'FFCBD5E1';

    sheet.mergeCells(1, 1, 1, lastCol);
    sheet.getCell(1, 1).value = `BLD ATTENDANCE MONITORING ${report.year}`;
    sheet.getCell(1, 1).font = { bold: true, size: 16, color: { argb: navy } };

    sheet.getCell(2, 1).value = "MINISTRY / MEMBER'S NAME";
    sheet.getCell(2, 1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getCell(2, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };
    sheet.mergeCells(2, 1, 3, 1);

    months.forEach((month, index) => {
      const startCol = 2 + index * monthBlockCols;
      const endCol = startCol + monthBlockCols - 1;
      sheet.mergeCells(2, startCol, 2, endCol);
      const cell = sheet.getCell(2, startCol);
      cell.value = MONTH_NAMES[month - 1].toUpperCase();
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };
      cell.alignment = { horizontal: 'center' };
      this.monthHeaderRow2().forEach((label, i) => {
        const headerCell = sheet.getCell(3, startCol + i);
        headerCell.value = label;
        headerCell.font = { bold: true };
        headerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: slateHeader } };
        headerCell.alignment = { horizontal: 'center' };
      });
    });

    const totalCwCol = lastCol - 1;
    const totalWscCol = lastCol;
    sheet.mergeCells(2, totalCwCol, 3, totalCwCol);
    sheet.mergeCells(2, totalWscCol, 3, totalWscCol);
    sheet.getCell(2, totalCwCol).value = 'TOTAL CW %';
    sheet.getCell(2, totalWscCol).value = 'TOTAL WSC %';
    for (const col of [totalCwCol, totalWscCol]) {
      sheet.getCell(2, col).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      sheet.getCell(2, col).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };
      sheet.getCell(2, col).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    }

    const weekGrey = (mark: WeekMark | undefined) =>
      mark === 'cancelled' || mark === 'n/a' || mark === 'not_yet_member';

    for (const group of report.groups) {
      const headerRow = sheet.addRow([group.ministry]);
      sheet.mergeCells(headerRow.number, 1, headerRow.number, lastCol);
      headerRow.font = { bold: true };
      headerRow.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ministryFill } };
      });

      for (const member of group.members) {
        const values: Array<string | number> = [this.memberExportName(member)];
        const greyCols: number[] = [];
        months.forEach((m) => {
          const monthData = member.months.find((row) => row.month === m);
          const block = this.monthBlockValues(monthData);
          const colBase = values.length;
          block.forEach((v, i) => {
            if (i < 5 && weekGrey(monthData?.cw.weeks[i])) greyCols.push(colBase + i);
            if (i >= 5 && i < 10 && weekGrey(monthData?.wsc.weeks[i - 5])) greyCols.push(colBase + i);
            const isPct = i === 11 || i === 13;
            if (isPct && v !== 'n/a' && v !== '') {
              values.push(Number(v));
            } else if (i === 10 || i === 12) {
              values.push(v === '' ? '' : Number(v));
            } else {
              values.push(v);
            }
          });
        });
        values.push(member.ytdCw.pct == null ? 'n/a' : member.ytdCw.pct);
        values.push(member.ytdWsc.pct == null ? 'n/a' : member.ytdWsc.pct);
        const row = sheet.addRow(values);
        for (const col of greyCols) {
          row.getCell(col + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: greyMark } };
        }
      }

      const avgValues: Array<string | number> = [`${group.ministry} average`];
      months.forEach((m) => {
        const cwPct = averagePct(group.members.map((mem) => mem.months.find((row) => row.month === m)?.cw.pct ?? null));
        const wscPct = averagePct(group.members.map((mem) => mem.months.find((row) => row.month === m)?.wsc.pct ?? null));
        avgValues.push(...Array(10).fill(''));
        avgValues.push('');
        avgValues.push(cwPct == null ? 'n/a' : cwPct);
        avgValues.push('');
        avgValues.push(wscPct == null ? 'n/a' : wscPct);
      });
      avgValues.push(group.avgYtdCwPct == null ? 'n/a' : group.avgYtdCwPct);
      avgValues.push(group.avgYtdWscPct == null ? 'n/a' : group.avgYtdWscPct);
      const avgRow = sheet.addRow(avgValues);
      avgRow.font = { bold: true };
      avgRow.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: slateHeader } };
      });
    }

    sheet.addRow([]);
    const legend = sheet.addRow([
      'Legend: ✓ = attended, – = absent, blank = cancelled (not counted), not held, or not yet a member. % = attended ÷ sessions held. n/a = no eligible sessions.',
    ]);
    sheet.mergeCells(legend.number, 1, legend.number, lastCol);

    sheet.getColumn(1).width = 32;
    for (let col = 2; col <= lastCol; col++) {
      sheet.getColumn(col).width = 8;
    }

    const out = await workbook.xlsx.writeBuffer();
    return Buffer.from(out);
  }
}

function csvCell(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatGeneratedManila(iso: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export { MONTH_NAMES };
