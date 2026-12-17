/**
 * City → 3-letter code for NEW Community IDs and the city stored on members.
 * Mirrors backend/src/common/utils/city-code.util.ts — same table, same matching rules.
 * Both test files carry the same mapping table so the two cannot drift apart.
 */

export const KNOWN_CITY_CODES = ['CEB', 'BAL', 'DAN', 'DUM', 'ORM', 'MAN', 'DAA', 'CAM', 'BAR'] as const;
export type KnownCityCode = (typeof KNOWN_CITY_CODES)[number];

/** Exact aliases in normalized form: lowercase, punctuation → spaces, single spaces, no trailing " city". */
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
 * Event "Location" dropdown: the area used for Community IDs of members created from the event.
 * The free-text "Venue" field holds the specific place. Same list as the backend.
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

export const DEFAULT_EVENT_LOCATION = 'Cebu';
export const DEFAULT_EVENT_VENUE = 'BLD Covenant Community Center';

/** Only these legacy aliases still match as substrings. Never add short tokens like "man" or "lap". */
const LEGACY_SUBSTRING_CEBU_ALIASES = ['talisay', 'don bosco', 'holy family', 'schoenstatt'];

export function normalizeCityForMatch(input: string): string {
  let text = input
    .toLowerCase()
    .replace(/[\-‐-―.,_/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.endsWith(' city')) text = text.slice(0, -' city'.length).trim();
  return text;
}

/** The known code for an input (code, alias or legacy Cebu alias), or null for "Others". */
export function knownCityCodeFor(input: unknown): KnownCityCode | null {
  if (!input || typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if ((KNOWN_CITY_CODES as readonly string[]).includes(upper)) return upper as KnownCityCode;
  const key = normalizeCityForMatch(raw);
  if (CITY_CODE_ALIASES[key]) return CITY_CODE_ALIASES[key];
  const lower = raw.toLowerCase();
  if (LEGACY_SUBSTRING_CEBU_ALIASES.some((alias) => lower.includes(alias) || key.includes(alias))) return 'CEB';
  return null;
}

export function normalizeCityToCode(input: unknown): string {
  if (!input || typeof input !== 'string' || !input.trim()) return '';
  return knownCityCodeFor(input) ?? input.trim().toUpperCase().substring(0, 3);
}

// Community ID format (same rules and message as the backend)
export const COMMUNITY_ID_PATTERN = /^[A-Z]{3}-[A-Z]{2,4}\d{2}\d{2}$/;

export const COMMUNITY_ID_FORMAT_MESSAGE =
  'Community ID must look like CEB-SPE1102 (3-letter city, hyphen, encounter type, class and sequence, with no spaces).';

export function isValidCommunityIdFormat(communityId: unknown): boolean {
  return typeof communityId === 'string' && COMMUNITY_ID_PATTERN.test(communityId);
}

/** Trim + uppercase only; inner spaces are kept so validation rejects them. */
export function normalizeCommunityId(communityId: unknown): string {
  return typeof communityId === 'string' ? communityId.trim().toUpperCase() : '';
}

/**
 * Pre-save check for a Super User editing a Community ID. Returns the format message when the
 * ID was CHANGED to something invalid; null when it is valid, blank, or unchanged (an unchanged
 * legacy ID must not block saving other fields — the backend applies the same exception).
 */
export function communityIdEditError(edited: string | null | undefined, stored: string | null | undefined): string | null {
  const next = normalizeCommunityId(edited ?? '');
  if (!next || next === normalizeCommunityId(stored ?? '')) return null;
  return isValidCommunityIdFormat(next) ? null : COMMUNITY_ID_FORMAT_MESSAGE;
}

/** The value to send for a Super User Community ID edit: normalized when changed, as before when unchanged. */
export function communityIdToSend(edited: string, stored: string | null | undefined): string {
  const next = normalizeCommunityId(edited);
  return next === normalizeCommunityId(stored ?? '') ? edited.trim() : next;
}
