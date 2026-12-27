import { UserRole } from '@prisma/client';
import { coordinatorCanMutateEvent, ministriesMatch } from './event-ministry-scope.util';

describe('ministriesMatch', () => {
  it('is case-insensitive and trims', () => {
    expect(ministriesMatch(' Youth Ministry ', 'youth ministry')).toBe(true);
    expect(ministriesMatch('Youth Ministry', 'Singles Ministry')).toBe(false);
  });
});

describe('coordinatorCanMutateEvent', () => {
  it('does not restrict admins', () => {
    expect(coordinatorCanMutateEvent(UserRole.SUPER_USER, null, 'Youth Ministry').allowed).toBe(true);
    expect(coordinatorCanMutateEvent(UserRole.ADMINISTRATOR, null, null).allowed).toBe(true);
    expect(coordinatorCanMutateEvent(UserRole.DCS, 'Other', 'Youth Ministry').allowed).toBe(true);
  });

  it('allows a coordinator on their own ministry (case-insensitive)', () => {
    expect(
      coordinatorCanMutateEvent(UserRole.MINISTRY_COORDINATOR, ' youth ministry', 'Youth Ministry')
        .allowed,
    ).toBe(true);
  });

  it('rejects a coordinator on another ministry', () => {
    const result = coordinatorCanMutateEvent(
      UserRole.MINISTRY_COORDINATOR,
      'Youth Ministry',
      'Singles Ministry',
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/own ministry/i);
  });

  it('rejects a coordinator on a general event', () => {
    const result = coordinatorCanMutateEvent(UserRole.MINISTRY_COORDINATOR, 'Youth Ministry', null);
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/general/i);
  });
});
