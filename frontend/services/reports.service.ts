import { apiClient } from './api-client';
import { ApiResponse } from '@/types/api.types';
import * as XLSX from 'xlsx';

export enum ReportType {
  ATTENDANCE = 'ATTENDANCE',
  REGISTRATION = 'REGISTRATION',
  MEMBER = 'MEMBER',
  EVENT = 'EVENT',
  RECURRING_ATTENDANCE = 'RECURRING_ATTENDANCE',
}

export enum RecurringReportType {
  INDIVIDUAL = 'individual',
  MINISTRY = 'ministry',
  COMMUNITY = 'community',
}

export enum PeriodType {
  WEEKLY = 'weekly',
  MONTHLY = 'monthly',
  QUARTERLY = 'quarterly',
  YTD = 'ytd',
  ANNUAL = 'annual',
}

export enum ExportFormat {
  CSV = 'CSV',
  PDF = 'PDF',
  EXCEL = 'EXCEL',
}

export interface ReportQueryParams {
  reportType: ReportType;
  eventId?: string;
  memberId?: string;
  startDate?: string;
  endDate?: string;
  encounterType?: string;
  ministry?: string;
  city?: string;
  format?: ExportFormat;
  // Recurring attendance report fields
  recurringReportType?: RecurringReportType;
  period?: PeriodType;
  apostolate?: string;
}

export interface AttendanceReport {
  data: Array<{
    id: string;
    memberId: string;
    eventId: string;
    checkInTime: string;
    method: 'QR_CODE' | 'MANUAL';
    member: {
      id: string;
      firstName: string;
      lastName: string;
      nickname?: string;
      communityId: string;
      user: {
        email?: string;
        phone?: string;
        role: string;
      };
    };
    event: {
      id: string;
      title: string;
      startDate: string;
      endDate: string;
      location: string;
      category: string;
    };
  }>;
  statistics: {
    total: number;
    qrCodeCount: number;
    manualCount: number;
    uniqueMembers: number;
    uniqueEvents: number;
  };
  summary: {
    reportType: ReportType;
    generatedAt: string;
    filters: Record<string, any>;
  };
}

export interface RegistrationReport {
  data: Array<{
    id: string;
    eventId: string;
    memberId?: string;
    registrationType: 'MEMBER' | 'NON_MEMBER' | 'COUPLE';
    firstName: string;
    lastName: string;
    email?: string;
    phone?: string;
    paymentStatus: 'PENDING' | 'PAID' | 'REFUNDED' | 'CANCELLED';
    paymentAmount?: number;
    roomAssignment?: string;
    member?: {
      id: string;
      communityId: string;
    };
    event: {
      id: string;
      title: string;
      startDate: string;
      endDate: string;
      location: string;
      category: string;
    };
  }>;
  statistics: {
    total: number;
    memberCount: number;
    nonMemberCount: number;
    coupleCount: number;
    paidCount: number;
    pendingCount: number;
    totalRevenue: number;
  };
  summary: {
    reportType: ReportType;
    generatedAt: string;
    filters: Record<string, any>;
  };
}

export interface MemberReport {
  data: Array<{
    id: string;
    firstName: string;
    lastName: string;
    nickname?: string;
    communityId: string;
    city: string;
    encounterType: string;
    classNumber: number;
    ministry?: string;
    apostolate?: string;
    user: {
      email?: string;
      phone?: string;
      role: string;
      isActive: boolean;
    };
    attendances: Array<{
      id: string;
      eventId: string;
      checkInTime: string;
    }>;
    registrations: Array<{
      id: string;
      eventId: string;
      registrationType: string;
      paymentStatus: string;
      createdAt: string;
    }>;
  }>;
  statistics: {
    total: number;
    activeMembers: number;
    inactiveMembers: number;
    byEncounterType: Record<string, number>;
    byMinistry: Record<string, number>;
    byCity: Record<string, number>;
  };
  summary: {
    reportType: ReportType;
    generatedAt: string;
    filters: Record<string, any>;
  };
}

export interface EventReport {
  data: Array<{
    id: string;
    title: string;
    category: string;
    startDate: string;
    endDate: string;
    location: string;
    status: string;
    attendances: Array<{
      id: string;
      member: {
        id: string;
        firstName: string;
        lastName: string;
        nickname?: string;
        communityId: string;
      };
    }>;
    registrations: Array<{
      id: string;
      registrationType: string;
      paymentStatus: string;
      paymentAmount?: number;
    }>;
    account?: {
      incomeEntries: Array<any>;
      expenseEntries: Array<any>;
    };
  }>;
  statistics: {
    total: number;
    upcoming: number;
    ongoing: number;
    completed: number;
    cancelled: number;
    totalAttendances: number;
    totalRegistrations: number;
    totalRevenue: number;
  };
  summary: {
    reportType: ReportType;
    generatedAt: string;
    filters: Record<string, any>;
  };
}

/** Community Report: per apostolate/ministry summary (no per-member list) */
export interface CommunitySummaryRow {
  apostolate: string;
  ministry: string;
  totalMembers: number;
  totalCwAttended: number;
  totalCwInPeriod: number;
  cwPercentage: number;
  totalWscAttended: number;
  totalWscInPeriod: number;
  wscPercentage: number;
}

export interface RecurringAttendanceReport {
  data: Array<{
    id?: string;
    communityId?: string;
    firstName?: string;
    lastName?: string;
    middleName?: string;
    middleInitial?: string;
    meClass?: string;
    ministry?: string;
    apostolate?: string;
    corporateWorshipAttended?: number;
    wordSharingCirclesAttended?: number;
    totalCwInPeriod?: number;
    totalWscInPeriod?: number;
    totalAttended?: number;
    totalPossible?: number;
    percentage?: number;
    corporateWorshipPercentage?: number;
    wordSharingCirclesPercentage?: number;
    totalMembers?: number;
    totalCwAttended?: number;
    cwPercentage?: number;
    totalWscAttended?: number;
    wscPercentage?: number;
  }>;
  statistics: {
    totalMembers?: number;
    totalMinistries?: number;
    totalInstances?: {
      corporateWorship: number;
      wordSharingCircles: number;
      wscByMinistry?: Record<string, number>;
    };
    averageAttendance?: number;
    averageCwPercentageByMinistry?: number;
    averageWscPercentageByMinistry?: number;
    communityCwPercentage?: number;
    communityWscPercentage?: number;
    totalCorporateWorshipAttended?: number;
    totalWordSharingCirclesAttended?: number;
    totalCwAttended?: number;
    totalWscAttended?: number;
  };
  summary: {
    reportType: ReportType;
    generatedAt: string;
    filters: Record<string, any>;
  };
}

export type ReportResult = AttendanceReport | RegistrationReport | MemberReport | EventReport | RecurringAttendanceReport;

/** Monthly attendance trend for ministry: CW % and WSC % per month */
export interface MonthlyAttendanceTrendPoint {
  month: string;
  monthLabel: string;
  cwPercentage: number;
  wscPercentage: number;
}

class ReportsService {
  async generateReport(params: ReportQueryParams): Promise<{ success: boolean; data: ReportResult }> {
    const response = await apiClient.get<ReportResult>('/reports', { params, timeout: 30000 });
    // Backend returns the report object directly: { data, statistics, summary }
    const report = response.data as ReportResult;
    return {
      success: true,
      data: report,
    };
  }

  async generateAttendanceReport(params: Omit<ReportQueryParams, 'reportType'>): Promise<{ success: boolean; data: AttendanceReport }> {
    const response = await apiClient.get<ApiResponse<AttendanceReport>>('/reports/attendance', { params });
    return {
      success: true,
      data: response.data.data!,
    };
  }

  async generateRegistrationReport(params: Omit<ReportQueryParams, 'reportType'>): Promise<{ success: boolean; data: RegistrationReport }> {
    const response = await apiClient.get<ApiResponse<RegistrationReport>>('/reports/registration', { params });
    return {
      success: true,
      data: response.data.data!,
    };
  }

  async generateMemberReport(params: Omit<ReportQueryParams, 'reportType'>): Promise<{ success: boolean; data: MemberReport }> {
    const response = await apiClient.get<ApiResponse<MemberReport>>('/reports/member', { params });
    return {
      success: true,
      data: response.data.data!,
    };
  }

  async generateEventReport(params: Omit<ReportQueryParams, 'reportType'>): Promise<{ success: boolean; data: EventReport }> {
    const response = await apiClient.get<ApiResponse<EventReport>>('/reports/event', { params });
    return {
      success: true,
      data: response.data.data!,
    };
  }

  /**
   * Monthly attendance trend (CW % & WSC %) for a ministry by year.
   * Used for the Ministry report chart.
   */
  async getMonthlyAttendanceTrend(
    ministry: string,
    year: number,
  ): Promise<MonthlyAttendanceTrendPoint[]> {
    const response = await apiClient.get<MonthlyAttendanceTrendPoint[]>('/reports/monthly-attendance-trend', {
      params: { ministry, year },
      timeout: 30000,
    });
    return Array.isArray(response.data) ? response.data : [];
  }

  /**
   * Export report data to CSV
   */
  exportToCSV(data: any[], filename: string): void {
    if (!data || data.length === 0) {
      return;
    }

    // Get headers from first object
    const headers = Object.keys(data[0]);
    
    // Create CSV content
    const csvContent = [
      headers.join(','),
      ...data.map(row => 
        headers.map(header => {
          const value = row[header];
          // Handle nested objects and arrays
          if (value === null || value === undefined) return '';
          if (typeof value === 'object') return JSON.stringify(value);
          // Escape commas and quotes
          const stringValue = String(value).replace(/"/g, '""');
          return `"${stringValue}"`;
        }).join(',')
      ),
    ].join('\n');

    // Create blob and download
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `${filename}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  /**
   * Export report data to Excel (.xlsx)
   */
  exportToExcel(data: any[], filename: string, sheetName = 'Report'): void {
    if (!data || data.length === 0) {
      return;
    }
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    const name = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
    XLSX.writeFile(wb, name);
  }

  async getAttendanceMonitoring(params: AttendanceMonitoringQueryParams): Promise<AttendanceMonitoringReport> {
    const response = await apiClient.get<AttendanceMonitoringReport>('/reports/attendance-monitoring', {
      params,
      timeout: 30000,
    });
    return response.data;
  }

  async downloadAttendanceMonitoringExport(params: AttendanceMonitoringExportParams): Promise<void> {
    const response = await apiClient.get<Blob>('/reports/attendance-monitoring/export', {
      params,
      responseType: 'blob',
      timeout: 60000,
    });
    const blob = response.data;
    const period = params.month
      ? `${params.year}-${String(params.month).padStart(2, '0')}`
      : String(params.year);
    const layoutSuffix = params.layout === 'grid' ? ' grid' : '';
    const filename = `BLD Attendance Monitoring ${period}${layoutSuffix}.${params.format}`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}

export const reportsService = new ReportsService();

export interface AttendanceMonitoringQueryParams {
  year: number;
  month?: number;
  ministry?: string;
  encounterType?: string;
  classNumber?: number;
  groupBy?: 'ministry' | 'encounterClass';
}

export interface AttendanceMonitoringExportParams extends AttendanceMonitoringQueryParams {
  format: 'xlsx' | 'csv';
  layout?: 'summary' | 'grid';
}

export function buildAttendanceMonitoringExportParams(
  query: AttendanceMonitoringQueryParams,
  format: 'xlsx' | 'csv',
  layout: 'summary' | 'grid' = 'summary',
): AttendanceMonitoringExportParams {
  return { ...query, format, layout };
}

export type WeekMark = 'attended' | 'absent' | 'cancelled' | 'n/a' | 'not_yet_member';
export type SessionStatus = 'held' | 'cancelled' | 'not_held';

export interface AttendanceWeekSlot {
  week: number;
  date: string;
  eventId: string;
  status: SessionStatus;
}

export interface AttendanceBlock {
  attended: number;
  held: number;
  pct: number | null;
  weeks: WeekMark[];
  weekMinistries?: Array<string | null>;
}

export interface YtdBlock {
  attended: number;
  held: number;
  pct: number | null;
}

export interface MemberMonthBreakdown {
  month: number;
  cw: AttendanceBlock;
  wsc: AttendanceBlock;
}

export interface AttendanceMonitoringMemberRow {
  id: string;
  name: string;
  firstName: string;
  lastName: string;
  ministry: string | null;
  encounterType?: string | null;
  classNumber?: number | null;
  attendanceStartDate?: string | null;
  effectiveCommunityStart?: string;
  joinedMinistryOn?: string | null;
  ministryNote?: string | null;
  cw: AttendanceBlock;
  wsc: AttendanceBlock;
  ytdCw: YtdBlock;
  ytdWsc: YtdBlock;
  needsFollowUp: boolean;
  months?: MemberMonthBreakdown[];
}

export interface AttendanceMonitoringGroup {
  ministry: string;
  avgCwPct: number | null;
  avgWscPct: number | null;
  avgYtdCwPct: number | null;
  avgYtdWscPct: number | null;
  members: AttendanceMonitoringMemberRow[];
}

export interface AttendanceMonitoringReport {
  year: number;
  month: number | null;
  ministry: string | null;
  encounterType?: string | null;
  classNumber?: number | null;
  groupBy?: 'ministry' | 'encounterClass';
  timezone: 'Asia/Manila';
  generatedAt: string;
  summary: {
    members: number;
    ministries: number;
    avgCwPct: number | null;
    avgWscPct: number | null;
    ytdAvgCwPct: number | null;
    ytdAvgWscPct: number | null;
    sessionsHeld: number;
    cwHeld: number;
    wscHeld: number;
    cancelled: number;
  };
  weeks: {
    cw: AttendanceWeekSlot[];
    wscByMinistry: Record<string, AttendanceWeekSlot[]>;
  };
  groups: AttendanceMonitoringGroup[];
}

