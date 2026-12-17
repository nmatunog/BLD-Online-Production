import { describe, expect, it } from 'vitest';
import { validateLocation } from '@/utils/chatbot-validators';

describe('validateLocation city names', () => {
  it.each([
    ['Mandaue', 'Cebu'],
    ['Mandaue City', 'Cebu'],
    ['Lapu-Lapu', 'Cebu'],
    ['lapulapu', 'Cebu'],
    ['Talisay', 'Cebu'],
    ['Holy Family Parish', 'Cebu'],
    ['Manila', 'Manila'],
    ['Compostela', 'Danao-Compostela'],
    ['Danao', 'Danao-Compostela'],
    ['Daan Bantayan', 'Daanbantayan'],
    ['Balambam', 'Balamban'],
    ['balamban', 'Balamban'],
  ])('%j → %j', (input, expected) => {
    expect(validateLocation(input)).toEqual({ valid: true, normalized: expected });
  });

  it('title-cases unknown places as before, and rejects blank', () => {
    expect(validateLocation('san carlos')).toEqual({ valid: true, normalized: 'San Carlos' });
    expect(validateLocation('  ').valid).toBe(false);
  });
});
