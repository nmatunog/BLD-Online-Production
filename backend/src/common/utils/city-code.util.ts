/**
 * City → 3-letter code used for NEW Community IDs (CITY-TYPE+class+seq, e.g. CEB-SPE1102)
 * and for the city stored on new members. Never used to rewrite an existing Community ID.
 *
 * Nilo's mapping (17 Dec 2026). Keep in sync with frontend/lib/member-constants.ts
 * (both test files carry the same table so the two cannot drift apart).
 */

export const KNOWN_CITY_CODES = ['CEB', 'BAL', 'DAN', 'DUM', 'ORM', 'MAN', 'DAA', 'CAM', 'BAR'] as const;
export type KnownCityCode = (typeof KNOWN_CITY_CODES)[number];

/**
 * Exact aliases, written in normalized form (see normalizeCityForMatch):
 * lowercase, punctuation → spaces, single spaces, trailing " city" removed.
 */
export const CITY_CODE_ALIASES: Readonly<Record<string, KnownCityCode>> = {
  cebu: 'CEB',
  talisay: 'CEB',
  mandaue: 'CEB', // never MAN — MAN is Manila only
  'lapu lapu': 'CEB',
  lapulapu: 'CEB',
  'don bosco': 'CEB',
  'holy family': 'CEB',
  schoenstatt: 'CEB',
  manila: 'MAN',
  balamban: 'BAL',
  balambam: 'BAL', // chatbot typo
  danao: 'DAN',
  compostela: 'DAN', // shares DAN (Danao-Compostela); there is no COM
  'danao compostela': 'DAN', // the dropdown / chatbot label
  daanbantayan: 'DAA',
  'daan bantayan': 'DAA',
  dumaguete: 'DUM',
  ormoc: 'ORM',
  camotes: 'CAM',
  barili: 'BAR',
};

/**
 * The only aliases still matched as substrings (today's behaviour, e.g. "Holy Family Parish").
 * Do NOT add new ones: short tokens like "man" or "lap" would make Manila and Mandaue collide.
 */
/**
 * Event "Location" dropdown (the area that goes into Community IDs of members created from an
 * event). The free-text "Venue" field holds the specific place. Keep in sync with the frontend.
 */
export const EVENT_LOCATION_OPTIONS: ReadonlyArray<{ label: string; code: KnownCityCode }> = [
  { label: 'Cebu', code: 'CEB' },
  { label: 'Manila', code: 'MAN' },
  { label: 'Danao-Compostela', code: 'DAN' },
  { label: 'Balamban', code: 'BAL' },
  { label: 'Daan Bantayan', code: 'DAA' },
  { label: 'Camotes', code: 'CAM' },
  { label: 'Barili', code: 'BAR' },
];

/** Defaults for events the app creates itself: Location is the area, Venue is the place. */
export const DEFAULT_EVENT_LOCATION = 'Cebu';
export const DEFAULT_EVENT_VENUE = 'BLD Covenant Community Center';
export const DEFAULT_EVENT_MAIN_HALL_VENUE = 'BLD Covenant Community Center, Main Hall';

const LEGACY_SUBSTRING_CEBU_ALIASES = ['talisay', 'don bosco', 'holy family', 'schoenstatt'];

/** Lowercase, punctuation → space, collapse spaces, drop a trailing " city". */
export function normalizeCityForMatch(input: string): string {
  let text = input
    .toLowerCase()
    .replace(/[\-‐-―.,_/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.endsWith(' city')) text = text.slice(0, -' city'.length).trim();
  return text;
}

export function normalizeCityToCode(input: unknown): string {
  if (!input || typeof input !== 'string') return '';
  const raw = input.trim();
  if (!raw) return '';

  const upper = raw.toUpperCase();
  if ((KNOWN_CITY_CODES as readonly string[]).includes(upper)) return upper;

  const key = normalizeCityForMatch(raw);
  const aliased = CITY_CODE_ALIASES[key];
  if (aliased) return aliased;

  const lower = raw.toLowerCase();
  if (LEGACY_SUBSTRING_CEBU_ALIASES.some((alias) => lower.includes(alias) || key.includes(alias))) {
    return 'CEB';
  }

  // Unknown ("Others"): first 3 characters of the trimmed input, exactly as before.
  return upper.substring(0, 3);
}

/** True when the input maps through the alias table or is a known code (not the 3-letter fallback). */
export function isKnownCityInput(input: unknown): boolean {
  if (!input || typeof input !== 'string' || !input.trim()) return false;
  const raw = input.trim();
  if ((KNOWN_CITY_CODES as readonly string[]).includes(raw.toUpperCase())) return true;
  const key = normalizeCityForMatch(raw);
  if (CITY_CODE_ALIASES[key]) return true;
  const lower = raw.toLowerCase();
  return LEGACY_SUBSTRING_CEBU_ALIASES.some((alias) => lower.includes(alias) || key.includes(alias));
}

/**
 * For free-text event locations / venues only (e.g. "Mandaue City Sports Complex"):
 * the code of the earliest known city NAME that appears as a whole word, or null.
 * Matches full alias names only (never codes or short tokens like "man"), so Manila
 * and Mandaue cannot collide.
 */
export function findCityCodeInText(text: unknown): KnownCityCode | null {
  if (!text || typeof text !== 'string') return null;
  const haystack = ` ${text
    .toLowerCase()
    .replace(/[\-‐-―.,_/\\()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
  let best: { index: number; length: number; code: KnownCityCode } | null = null;
  for (const [alias, code] of Object.entries(CITY_CODE_ALIASES)) {
    const index = haystack.indexOf(` ${alias} `);
    if (index === -1) continue;
    // Earliest match wins; on a tie prefer the longer alias ("daan bantayan" over a shorter one).
    if (!best || index < best.index || (index === best.index && alias.length > best.length)) {
      best = { index, length: alias.length, code };
    }
  }
  return best?.code ?? null;
}

// ---------------------------------------------------------------------------
// Community ID format
// ---------------------------------------------------------------------------

/** 3-letter city, hyphen, 2–4 letter encounter type, 2-digit class, 2-digit sequence. */
export const COMMUNITY_ID_PATTERN = /^[A-Z]{3}-[A-Z]{2,4}\d{2}\d{2}$/;

export const COMMUNITY_ID_FORMAT_MESSAGE =
  'Community ID must look like CEB-SPE1102 (3-letter city, hyphen, encounter type, class and sequence, with no spaces).';

export function isValidCommunityIdFormat(communityId: unknown): boolean {
  return typeof communityId === 'string' && COMMUNITY_ID_PATTERN.test(communityId);
}

/** Trim + uppercase only. Inner spaces are kept on purpose so validation can reject them. */
export function normalizeCommunityId(communityId: unknown): string {
  return typeof communityId === 'string' ? communityId.trim().toUpperCase() : '';
}

/** For duplicate checks only: uppercase with all whitespace removed ("CEB-SPE 1101" ≡ "CEB-SPE1101"). */
export function communityIdComparisonKey(communityId: unknown): string {
  return typeof communityId === 'string' ? communityId.replace(/\s+/g, '').toUpperCase() : '';
}
