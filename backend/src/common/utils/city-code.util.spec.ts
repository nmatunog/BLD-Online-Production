import {
  communityIdComparisonKey,
  COMMUNITY_ID_FORMAT_MESSAGE,
  findCityCodeInText,
  isValidCommunityIdFormat,
  DEFAULT_EVENT_LOCATION,
  EVENT_LOCATION_OPTIONS,
  KNOWN_CITY_CODES,
  normalizeCityToCode,
  normalizeCommunityId,
} from './city-code.util';

/**
 * Nilo's final mapping (17 Dec 2026). The SAME table lives in
 * frontend/lib/member-constants.test.ts so backend and frontend cannot drift apart.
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

describe('normalizeCityToCode', () => {
  for (const [code, inputs] of Object.entries(CITY_CODE_TABLE)) {
    it.each(inputs)(`%j → ${code}`, (input) => {
      expect(normalizeCityToCode(input)).toBe(code);
    });
  }

  it.each(CITY_CODE_TABLE.CEB)('Cebu-area %j never becomes MAN or LAP', (input) => {
    expect(['MAN', 'LAP']).not.toContain(normalizeCityToCode(input));
  });

  it.each(CITY_CODE_TABLE.MAN)('Manila %j is never CEB', (input) => {
    expect(normalizeCityToCode(input)).not.toBe('CEB');
  });

  it.each(CITY_CODE_TABLE.DAA)('Daanbantayan %j is never DAN', (input) => {
    expect(normalizeCityToCode(input)).not.toBe('DAN');
  });

  it('has no COM code: Compostela shares DAN', () => {
    expect(KNOWN_CITY_CODES).not.toContain('COM');
    expect(KNOWN_CITY_CODES).toEqual(
      expect.arrayContaining(['CEB', 'BAL', 'DAN', 'DUM', 'ORM', 'MAN', 'DAA', 'CAM', 'BAR']),
    );
  });

  it('event Location dropdown: exactly Nilo\'s list, each label maps to its code', () => {
    expect(EVENT_LOCATION_OPTIONS.map((o) => o.label)).toEqual([
      'Cebu', 'Manila', 'Danao-Compostela', 'Balamban', 'Daan Bantayan', 'Camotes', 'Barili',
    ]);
    for (const { label, code } of EVENT_LOCATION_OPTIONS) {
      expect(normalizeCityToCode(label)).toBe(code);
    }
  });

  it('auto-created events (Community Worship, LSS, programs) default to the Cebu area', () => {
    expect(DEFAULT_EVENT_LOCATION).toBe('Cebu');
    expect(normalizeCityToCode(DEFAULT_EVENT_LOCATION)).toBe('CEB');
  });

  it('keeps the legacy substring aliases (e.g. a parish name)', () => {
    expect(normalizeCityToCode('Holy Family Parish')).toBe('CEB');
    expect(normalizeCityToCode('Talisay, Cebu')).toBe('CEB');
  });

  it('falls back to the first 3 letters for other cities, as before', () => {
    expect(normalizeCityToCode('Iloilo')).toBe('ILO');
    expect(normalizeCityToCode(' bacolod ')).toBe('BAC');
    expect(normalizeCityToCode('San Carlos')).toBe('SAN');
  });

  it('does not treat lookalike names as aliases (they use the plain 3-letter fallback)', () => {
    expect(normalizeCityToCode('Lapaz')).toBe('LAP'); // not Lapu-Lapu
    expect(normalizeCityToCode('Danaoville')).toBe('DAN'); // fallback letters, not the Danao alias
    expect(normalizeCityToCode('Cebuano Heights')).toBe('CEB'); // fallback letters
  });

  it.each([['', ''], ['   ', ''], [null, ''], [undefined, ''], [42, ''], [{}, '']])(
    'blank / non-string %j → ""',
    (input, expected) => {
      expect(normalizeCityToCode(input as never)).toBe(expected);
    },
  );
});

describe('findCityCodeInText (event venues)', () => {
  it.each([
    ['Mandaue City Sports Complex', 'CEB'],
    ['Lapu-Lapu City Hall', 'CEB'],
    ['SM City Cebu', 'CEB'],
    ['Daanbantayan Parish Hall', 'DAA'],
    ['Danao City Gym', 'DAN'],
    ['Manila Cathedral', 'MAN'],
    ['Camotes Islands Parish', 'CAM'],
  ])('%j → %s', (venue, code) => {
    expect(findCityCodeInText(venue)).toBe(code);
  });

  it.each(['Mandaluyong Gym', 'Waterfront Hotel', '', null])('%j → null', (venue) => {
    expect(findCityCodeInText(venue)).toBeNull();
  });
});

describe('Community ID format', () => {
  it.each(['CEB-SPE1102', 'CEB-ME1801', 'MAN-SPE0102', 'CEB-YE2301', 'DAA-ME0101'])('accepts %s', (id) => {
    expect(isValidCommunityIdFormat(id)).toBe(true);
  });

  it.each(['MAN-SPE 1101', 'CEB_SPE1102', 'CE-SPE1102', 'CEB-S1102', 'CEB-SPE11', '', 'ceb-spe1102'])(
    'rejects %j',
    (id) => {
      expect(isValidCommunityIdFormat(id)).toBe(false);
    },
  );

  it('keeps the existing pattern: a 2-letter type such as "SP" is accepted (CEB-SP1102)', () => {
    // The brief listed CEB-SP1102 as a reject, but it also said to keep the existing
    // /^[A-Z]{3}-[A-Z]{2,4}\d{2}\d{2}$/ pattern, which accepts it (ME/SE/YE/FE are 2 letters too).
    expect(isValidCommunityIdFormat('CEB-SP1102')).toBe(true);
  });

  it('normalizes by trim + uppercase only, keeping inner spaces', () => {
    expect(normalizeCommunityId('  ceb-spe1102 ')).toBe('CEB-SPE1102');
    expect(normalizeCommunityId('MAN-SPE 1101')).toBe('MAN-SPE 1101');
    expect(isValidCommunityIdFormat(normalizeCommunityId('MAN-SPE 1101'))).toBe(false);
  });

  it('compares IDs ignoring spaces and case for duplicates', () => {
    expect(communityIdComparisonKey('CEB-SPE 1101')).toBe(communityIdComparisonKey('ceb-spe1101'));
  });

  it('has a clear message', () => {
    expect(COMMUNITY_ID_FORMAT_MESSAGE).toBe(
      'Community ID must look like CEB-SPE1102 (3-letter city, hyphen, encounter type, class and sequence, with no spaces).',
    );
  });
});
