import { UserRole } from '@prisma/client';

function normalize(value: string | null | undefined): string {
  return (value ?? '').trim();
}

export function ministriesMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  return normalize(a).toLowerCase() === normalize(b).toLowerCase();
}

export type CoordinatorMutateResult = {
  allowed: boolean;
  reason?: string;
};

/**
 * Ministry Coordinators may cancel/edit only events whose `ministry` matches
 * their own ministry (case-insensitive, trimmed). General events (no ministry)
 * cannot be mutated by a coordinator. Other roles are not restricted here.
 */
export function coordinatorCanMutateEvent(
  role: string | undefined,
  userMinistry: string | null | undefined,
  eventMinistry: string | null | undefined,
): CoordinatorMutateResult {
  if (role !== UserRole.MINISTRY_COORDINATOR) {
    return { allowed: true };
  }

  const eventMin = normalize(eventMinistry);
  if (!eventMin) {
    return {
      allowed: false,
      reason: 'Ministry Coordinators cannot modify general community events.',
    };
  }

  if (!ministriesMatch(userMinistry, eventMin)) {
    return {
      allowed: false,
      reason: 'You can only modify events for your own ministry.',
    };
  }

  return { allowed: true };
}
