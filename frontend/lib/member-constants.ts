import { knownCityCodeFor, normalizeCityToCode } from './city-code';

export {
  COMMUNITY_ID_FORMAT_MESSAGE,
  communityIdEditError,
  communityIdToSend,
  isValidCommunityIdFormat,
  normalizeCommunityId,
} from './city-code';

// BLD Cebu Organization Structure
// Leadership: District Council of Stewards (DCS) — lead apostolates; not "in" an apostolate.
// Apostolates: Pastoral, Evangelization, Formation, Management, Mission (each led by DCS).
// Ministries: belong to an apostolate (or, for DCS, ministry = "District Council of Stewards" under the leadership group).

/** Leadership group above apostolates (DCS). Displayed first in lists/reports. */
export const LEADERSHIP_GROUP_APOSTOLATE = 'District Council of Stewards';

/** All apostolates: leadership first, then the five apostolates. */
export const APOSTOLATES = [
  LEADERSHIP_GROUP_APOSTOLATE,
  'Pastoral Apostolate',
  'Evangelization Apostolate',
  'Formation Apostolate',
  'Management Apostolate',
  'Mission Apostolate',
] as const;

export const MINISTRIES_BY_APOSTOLATE: Record<string, string[]> = {
  'Pastoral Apostolate': [
    'Pastoral Services',
    'Youth Ministry',
    'Singles Ministry',
    'Solo Parent Ministry',
    'Mark 10 Ministry',
    'Prayer Counseling and Healing Services (PCHS)',
  ],
  'Evangelization Apostolate': [
    'Marriage Encounter Program',
    'Family Encounter Program',
    'Life in the Spirit Ministry',
    'Praise Ministry',
    'Liturgy Ministry',
    'Post-LSS Group (PLSG)',
  ],
  'Formation Apostolate': [
    'Teaching Ministry',
    'Intercessory Ministry',
    'Discipling Ministry',
    'Word Ministry',
    'Witness Development Ministry',
    'Coach Development Ministry',
  ],
  'Management Apostolate': [
    'Service Ministry',
    'Treasury Ministry',
    'Secretariat Office',
    'Management Services',
    'Technical Group',
  ],
  'District Council of Stewards': [
    'District Council of Stewards',
  ],
  'Mission Apostolate': [
    'Parish Services Ministry',
    'Institutional Services Ministry',
    'Scholarship of Hope Ministry',
    'Nazareth Housing Program',
    'Mission Homesteads',
    'Shepherds of Districts-in-Process',
  ],
};

// Homesteads are under Mission Homesteads (Mission Apostolate)
// This can be expanded as needed
export const HOMESTEADS: string[] = [
  // Add specific homesteads here as they are identified
  // Example: 'Homestead 1', 'Homestead 2', etc.
];

export const ENCOUNTER_TYPES = [
  { value: 'ME', label: 'Marriage Encounter (ME)' },
  { value: 'SE', label: 'Singles Encounter (SE)' },
  { value: 'SPE', label: 'Single Parents Encounter (SPE)' },
  { value: 'YE', label: 'Youth Encounter (YE)' },
  { value: 'FE', label: 'Family Encounter (FE)' },
] as const;

/** Entry/program encounters shown on the simple /signup form */
export const SIGNUP_ENCOUNTER_TYPES = ENCOUNTER_TYPES;

export const USER_ROLES = [
  { value: 'MEMBER', label: 'Member' },
  { value: 'STAFF', label: 'Staff' },
  { value: 'CLASS_SHEPHERD', label: 'Class Shepherd' },
  { value: 'MINISTRY_COORDINATOR', label: 'Ministry Coordinator' },
  { value: 'DCS', label: 'DCS' },
  { value: 'ADMINISTRATOR', label: 'Administrator' },
  { value: 'SUPER_USER', label: 'Super User' },
] as const;

export const MEMBER_STATUSES = [
  { value: 'Active', label: 'Active' },
  { value: 'Inactive', label: 'Inactive' },
] as const;

export const CIVIL_STATUSES = [
  { value: 'Single', label: 'Single' },
  { value: 'Married', label: 'Married' },
  { value: 'Widowed', label: 'Widowed' },
  { value: 'Solo Parent', label: 'Solo Parent' },
] as const;

export const GENDERS = [
  { value: 'Male', label: 'Male' },
  { value: 'Female', label: 'Female' },
] as const;

// Helper function to get ministries for an apostolate
export function getMinistriesForApostolate(apostolate: string): string[] {
  return MINISTRIES_BY_APOSTOLATE[apostolate] || [];
}

// Helper function to get encounter type display name
export function getEncounterTypeDisplay(shortType: string): string {
  const type = ENCOUNTER_TYPES.find(t => t.value === shortType);
  return type ? type.label : shortType;
}

// Helper function to get encounter type short value
export function getEncounterTypeShort(displayType: string): string {
  const type = ENCOUNTER_TYPES.find(t => t.label === displayType);
  return type ? type.value : displayType;
}

// Helper function to get role display name
export function getRoleDisplayName(role: string): string {
  const roleObj = USER_ROLES.find(r => r.value === role);
  return roleObj ? roleObj.label : role;
}

// Helper function to capitalize name
export function capitalizeName(name: string): string {
  if (!name) return '';
  return name
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

// Encounter city/location options (after Encounter weekend capture)
export const ENCOUNTER_CITY_OPTIONS = [
  { value: 'CEB', label: 'Cebu' },
  { value: 'BAL', label: 'Balamban' },
  { value: 'DAN', label: 'Danao-Compostela' },
  { value: 'DAA', label: 'Daanbantayan' },
  { value: 'DUM', label: 'Dumaguete' },
  { value: 'ORM', label: 'Ormoc' },
  { value: 'MAN', label: 'Manila' },
  { value: 'CAM', label: 'Camotes' },
  { value: 'BAR', label: 'Barili' },
  { value: 'OTHERS', label: 'Others' },
] as const;

/** Placeholder for the "Others" city box. */
export const CITY_OTHERS_PLACEHOLDER = 'Type the city (Talisay, Mandaue and Lapu-Lapu are saved as Cebu)';

/**
 * Normalize an encounter city: known cities and aliases (Mandaue, Lapu-Lapu, Talisay → CEB;
 * Compostela → DAN; Daanbantayan → DAA; Manila → MAN; Balamban → BAL) become their code.
 * Anything else is returned trimmed and uppercased, as before.
 */
export function normalizeEncounterCity(raw: string): string {
  if (!raw || !raw.trim()) return '';
  return knownCityCodeFor(raw) ?? raw.trim().toUpperCase();
}

/**
 * Resolve the city code to send to the API: the dropdown value as-is, or for "Others" the
 * typed city mapped through the shared alias table (first 3 letters when it is not a known city).
 */
export function resolveCityCode(selectedValue: string, othersManualInput: string): string {
  if (selectedValue === 'OTHERS') {
    return normalizeCityToCode(othersManualInput || '');
  }
  return selectedValue;
}

/** Get display label for a stored city code (e.g. CEB → Cebu). Unknown codes returned as-is. */
export function getCityLabel(code: string): string {
  if (!code) return '';
  const opt = ENCOUNTER_CITY_OPTIONS.find((o) => o.value === code);
  return opt ? opt.label : code;
}

// Helper function to capitalize location
export function capitalizeLocation(location: string): string {
  if (!location) return '';
  return location
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

// Helper function to get middle initial
export function getMiddleInitial(middleName: string | null | undefined): string {
  if (!middleName || !middleName.trim()) return '';
  return middleName.trim().charAt(0).toUpperCase() + '.';
}

