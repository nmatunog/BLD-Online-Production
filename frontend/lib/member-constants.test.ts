import { describe, expect, it } from 'vitest';
import {
  COMMUNITY_ID_FORMAT_MESSAGE,
  communityIdEditError,
  communityIdToSend,
  ENCOUNTER_CITY_OPTIONS,
  getCityLabel,
  isValidCommunityIdFormat,
  normalizeCommunityId,
  normalizeEncounterCity,
  resolveCityCode,
} from './member-constants';
import { DEFAULT_EVENT_LOCATION, EVENT_LOCATION_OPTIONS, normalizeCityToCode } from './city-code';

/**
 * Nilo's final mapping (17 Dec 2026). The SAME table lives in
 * backend/src/common/utils/city-code.util.spec.ts so backend and frontend cannot drift apart.
 */
const CITY_CODE_TABLE: Record<string, string[]> = {
  CEB: [
    'Cebu', 'Cebu City', 'CEB', 'Talisay', 'Talisay City', 'Mandaue', 'Mandaue City', ' mandaue ', 'MANDAUE',
    'Lapu-Lapu', 'Lapulapu', 'Lapu Lapu', 'Lapu-Lapu City', 'Don Bosco', 'Holy Family', 'Schoenstatt',
  ],
  MAN: ['Manila', 'Manila City', 'MAN'],
  BAL: ['Balamban', 'BAL', 'Balambam'],
  DAN: ['Danao', 'Danao City', 'DAN', 'Compostela', 'Compostela City', 'Danao-Compostela'],
  DAA: ['Daanbantayan', 'Daan Bantayan', 'Daan-Bantayan', 'DAA'],
  DUM: ['Dumaguete', 'DUM'],
  ORM: ['Ormoc', 'ORM'],
  CAM: ['Camotes', 'CAM'],
  BAR: ['Barili', 'BAR'],
};

describe('city codes (same table as the backend)', () => {
  for (const [code, inputs] of Object.entries(CITY_CODE_TABLE)) {
    it.each(inputs)(`resolveCityCode('OTHERS', %j) → ${code}`, (input) => {
      expect(resolveCityCode('OTHERS', input)).toBe(code);
      expect(normalizeCityToCode(input)).toBe(code);
      expect(normalizeEncounterCity(input)).toBe(code);
    });
  }

  it('Cebu-area inputs never become MAN or LAP; Manila never CEB; Daanbantayan never DAN', () => {
    for (const input of CITY_CODE_TABLE.CEB) expect(['MAN', 'LAP']).not.toContain(resolveCityCode('OTHERS', input));
    for (const input of CITY_CODE_TABLE.MAN) expect(resolveCityCode('OTHERS', input)).not.toBe('CEB');
    for (const input of CITY_CODE_TABLE.DAA) expect(resolveCityCode('OTHERS', input)).not.toBe('DAN');
  });

  it('matches the brief examples', () => {
    expect(resolveCityCode('OTHERS', 'Mandaue City')).toBe('CEB');
    expect(resolveCityCode('OTHERS', 'Lapu Lapu')).toBe('CEB');
    expect(resolveCityCode('OTHERS', 'Talisay')).toBe('CEB');
    expect(resolveCityCode('OTHERS', 'Manila')).toBe('MAN');
    expect(resolveCityCode('OTHERS', 'Balamban')).toBe('BAL');
    expect(resolveCityCode('OTHERS', 'Compostela')).toBe('DAN');
    expect(resolveCityCode('OTHERS', 'Daanbantayan')).toBe('DAA');
  });

  it('falls back to the first 3 letters for other cities, and blank stays blank', () => {
    expect(resolveCityCode('OTHERS', 'Iloilo')).toBe('ILO');
    expect(resolveCityCode('OTHERS', '  ')).toBe('');
    expect(normalizeEncounterCity('Iloilo')).toBe('ILOILO'); // unchanged non-alias behaviour
  });

  it('passes every dropdown value through unchanged, including DAA', () => {
    for (const opt of ENCOUNTER_CITY_OPTIONS.filter((o) => o.value !== 'OTHERS')) {
      expect(resolveCityCode(opt.value, 'Mandaue')).toBe(opt.value);
    }
    // "Others" uses the typed city instead.
    expect(resolveCityCode('OTHERS', 'Mandaue')).toBe('CEB');
  });

  it('offers Daanbantayan before Others, keeps Danao-Compostela, and has no COM', () => {
    const values = ENCOUNTER_CITY_OPTIONS.map((o) => o.value as string);
    expect(values).toContain('DAA');
    expect(values).not.toContain('COM');
    expect(values.indexOf('DAA')).toBeLessThan(values.indexOf('OTHERS'));
    expect(values.at(-1)).toBe('OTHERS');
    expect(getCityLabel('DAA')).toBe('Daanbantayan');
    expect(getCityLabel('DAN')).toBe('Danao-Compostela');
    expect(getCityLabel('MAN')).toBe('Manila');
    expect(getCityLabel('CAM')).toBe('Camotes');
    expect(getCityLabel('BAR')).toBe('Barili');
  });

  it('event Location dropdown: Nilo\'s list, default Cebu, each maps to its code', () => {
    expect(EVENT_LOCATION_OPTIONS.map((o) => o.label)).toEqual([
      'Cebu', 'Manila', 'Danao-Compostela', 'Balamban', 'Daan Bantayan', 'Camotes', 'Barili',
    ]);
    expect(DEFAULT_EVENT_LOCATION).toBe('Cebu');
    for (const { label, code } of EVENT_LOCATION_OPTIONS) {
      expect(normalizeCityToCode(label)).toBe(code);
    }
  });
});

describe('Community ID format (same cases as the backend)', () => {
  it.each(['CEB-SPE1102', 'CEB-ME1801', 'MAN-SPE0102', 'CEB-YE2301', 'DAA-ME0101'])('accepts %s', (id) => {
    expect(isValidCommunityIdFormat(id)).toBe(true);
  });

  it.each(['MAN-SPE 1101', 'CEB_SPE1102', 'CE-SPE1102', 'CEB-S1102', 'CEB-SPE11', ''])('rejects %j', (id) => {
    expect(isValidCommunityIdFormat(id)).toBe(false);
  });

  it('keeps the existing pattern, which accepts a 2-letter type (CEB-SP1102)', () => {
    expect(isValidCommunityIdFormat('CEB-SP1102')).toBe(true);
  });

  it('normalizes by trim + uppercase only', () => {
    expect(normalizeCommunityId('  ceb-spe1102 ')).toBe('CEB-SPE1102');
    expect(normalizeCommunityId('MAN-SPE 1101')).toBe('MAN-SPE 1101');
  });

  it('pre-save check: blocks a changed invalid ID, allows valid, blank or unchanged legacy IDs', () => {
    expect(communityIdEditError('MAN-SPE 1101', 'MAN-SPE1101')).toBe(COMMUNITY_ID_FORMAT_MESSAGE);
    expect(communityIdEditError('ceb-spe1102', 'CEB-SPE1101')).toBeNull();
    expect(communityIdEditError('', 'CEB-SPE1101')).toBeNull();
    expect(communityIdEditError('BLD-ME4001', 'BLD-ME4001')).toBeNull();
    expect(communityIdEditError('CEB-SPE 1101 ', 'ceb-spe 1101')).toBeNull();
  });

  it('sends a changed ID normalized and an unchanged one as before', () => {
    expect(communityIdToSend(' ceb-spe1102 ', 'CEB-SPE1101')).toBe('CEB-SPE1102');
    expect(communityIdToSend('BLD-ME4001 ', 'BLD-ME4001')).toBe('BLD-ME4001');
  });
});
