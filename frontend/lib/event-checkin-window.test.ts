import { describe, expect, it } from 'vitest';
import { parseTimeManila } from './event-checkin-window';

describe('parseTimeManila', () => {
  it('uses the Manila calendar date for a 06:00 Manila event stored on the previous UTC day', () => {
    const start = parseTimeManila('2026-09-14T22:00:00.000Z', '06:00');
    expect(start.toISOString()).toBe('2026-09-14T22:00:00.000Z');
  });

  it('keeps CW 19:00 Manila as 11:00 UTC', () => {
    const start = parseTimeManila('2026-09-15T11:00:00.000Z', '19:00');
    expect(start.toISOString()).toBe('2026-09-15T11:00:00.000Z');
  });
});
