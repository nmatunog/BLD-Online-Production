import 'reflect-metadata';
import { ExecutionContext, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AttendanceController } from './attendance.controller';

function handlerContext(
  handler: (...args: never[]) => unknown,
  role: UserRole,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => AttendanceController,
    switchToHttp: () => ({
      getRequest: () => ({ user: { id: 'user-1', role } }),
    }),
  } as unknown as ExecutionContext;
}

describe('AttendanceController role guards', () => {
  const guard = new RolesGuard(new Reflector());

  function statusFor(
    handler: (...args: never[]) => unknown,
    role: UserRole,
  ): number {
    return guard.canActivate(handlerContext(handler, role))
      ? HttpStatus.OK
      : HttpStatus.FORBIDDEN;
  }

  it('allows CLASS_SHEPHERD and ministry staff roles on GET event attendance', () => {
    expect(statusFor(AttendanceController.prototype.findByEvent, UserRole.CLASS_SHEPHERD)).toBe(
      HttpStatus.OK,
    );
    expect(statusFor(AttendanceController.prototype.findByEvent, UserRole.MEMBER)).toBe(
      HttpStatus.OK,
    );
    expect(statusFor(AttendanceController.prototype.findByEvent, UserRole.ADMINISTRATOR)).toBe(
      HttpStatus.OK,
    );
  });

  it('guards event stats with the same staff set', () => {
    expect(statusFor(AttendanceController.prototype.getEventStats, UserRole.CLASS_SHEPHERD)).toBe(
      HttpStatus.OK,
    );
    expect(statusFor(AttendanceController.prototype.getEventStats, UserRole.MEMBER)).toBe(
      HttpStatus.OK,
    );
  });
});
