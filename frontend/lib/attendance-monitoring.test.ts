import { describe, expect, it } from 'vitest';
import {
  buildAttendanceMonitoringUrlQuery,
  formatAttendedHeld,
  formatPct,
  isInManilaYearMonth,
  isLowPct,
  manilaPeriodDates,
  ministryDropdownOptions,
  periodLabel,
} from './attendance-monitoring';
import { buildAttendanceMonitoringExportParams } from '@/services/reports.service';

describe('attendance monitoring display helpers', () => {
  it('shows an em dash when no eligible sessions were held', () => {
    expect(formatPct(null)).toBe('—');
    expect(formatAttendedHeld(0, 0)).toBe('—');
    expect(formatAttendedHeld(3, 4)).toBe('3/4');
  });

  it('labels the period and flags follow-up under 50%', () => {
    expect(periodLabel(2026, 10)).toBe('October 2026');
    expect(periodLabel(2026, null)).toBe('2026');
    expect(isLowPct(33)).toBe(true);
    expect(isLowPct(50)).toBe(false);
    expect(isLowPct(null)).toBe(false);
  });
});

describe('Manila report period dates', () => {
  it('uses Manila calendar bounds, not toISOString UTC dates', () => {
    const monthly = manilaPeriodDates('monthly', { year: '2026', month: '10' });
    expect(monthly).toEqual({ startDate: '2026-10-01', endDate: '2026-10-31' });
    const annual = manilaPeriodDates('annual', { year: '2026' });
    expect(annual).toEqual({ startDate: '2026-01-01', endDate: '2026-12-31' });
  });

  it('classifies events by Manila year/month, not browser-local getters', () => {
    const jan1Manila = '2026-01-01T00:00:00+08:00';
    expect(isInManilaYearMonth(jan1Manila, 2026, 1)).toBe(true);
    expect(isInManilaYearMonth(jan1Manila, 2025, 12)).toBe(false);
  });
});

describe('ministry dropdown options', () => {
  it('does not put encounter-class labels in the Ministry dropdown when grouping by encounter class', () => {
    const official = ['Music Ministry', 'Praise Ministry'];
    const grouped = ministryDropdownOptions(official, ['ME 18', 'SE 12', 'Music Ministry'], 'encounterClass');
    expect(grouped).not.toContain('ME 18');
    expect(grouped).not.toContain('SE 12');
    expect(grouped).toEqual([...official].sort((a, b) => a.localeCompare(b)));

    const byMinistry = ministryDropdownOptions(official, ['Music Ministry', 'Unassigned'], 'ministry');
    expect(byMinistry).toContain('Unassigned');
    expect(byMinistry).toContain('Music Ministry');
  });
});

describe('attendance monitoring query and export params', () => {
  it('persists encounter filters in the URL', () => {
    const qs = buildAttendanceMonitoringUrlQuery({
      year: 2026,
      month: 10,
      ministry: 'Music Ministry',
      encounterType: 'ME',
      classNumber: '18',
      groupBy: 'encounterClass',
    });
    expect(qs).toContain('year=2026');
    expect(qs).toContain('month=10');
    expect(qs).toContain('ministry=Music+Ministry');
    expect(qs).toContain('encounterType=ME');
    expect(qs).toContain('classNumber=18');
    expect(qs).toContain('groupBy=encounterClass');
  });

  it('builds summary CSV and grid export params', () => {
    const query = { year: 2026, month: 10, ministry: 'Music Ministry' };
    expect(buildAttendanceMonitoringExportParams(query, 'csv', 'summary')).toEqual({
      ...query,
      format: 'csv',
      layout: 'summary',
    });
    expect(buildAttendanceMonitoringExportParams(query, 'xlsx', 'grid')).toEqual({
      ...query,
      format: 'xlsx',
      layout: 'grid',
    });
  });
});
