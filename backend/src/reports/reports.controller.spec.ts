import 'reflect-metadata';
import { ExecutionContext, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ReportsController } from './reports.controller';

function handlerContext(
  handler: (...args: never[]) => unknown,
  role: UserRole,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => ReportsController,
    switchToHttp: () => ({
      getRequest: () => ({ user: { id: 'user-1', role } }),
    }),
  } as unknown as ExecutionContext;
}

describe('ReportsController legacy endpoint roles', () => {
  const guard = new RolesGuard(new Reflector());

  const staff = [
    UserRole.SUPER_USER,
    UserRole.ADMINISTRATOR,
    UserRole.DCS,
    UserRole.MINISTRY_COORDINATOR,
  ];
  const blocked = [UserRole.MEMBER, UserRole.CLASS_SHEPHERD];
  const handlers = [
    ReportsController.prototype.generate,
    ReportsController.prototype.attendance,
    ReportsController.prototype.registration,
    ReportsController.prototype.member,
    ReportsController.prototype.event,
    ReportsController.prototype.monthlyAttendanceTrend,
  ];

  function statusFor(handler: (...args: never[]) => unknown, role: UserRole): number {
    return guard.canActivate(handlerContext(handler, role))
      ? HttpStatus.OK
      : HttpStatus.FORBIDDEN;
  }

  it('returns 200 for the four staff roles on all six legacy endpoints', () => {
    for (const handler of handlers) {
      for (const role of staff) {
        expect(statusFor(handler, role)).toBe(HttpStatus.OK);
      }
    }
  });

  it('returns 403 for MEMBER and CLASS_SHEPHERD on all six legacy endpoints', () => {
    for (const handler of handlers) {
      for (const role of blocked) {
        expect(statusFor(handler, role)).toBe(HttpStatus.FORBIDDEN);
      }
    }
  });
});
