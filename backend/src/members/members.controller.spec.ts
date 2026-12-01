import 'reflect-metadata';
import { BadRequestException, ExecutionContext, ForbiddenException, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MembersController } from './members.controller';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { PATH_METADATA } from '@nestjs/common/constants';

function bulkDeleteContext(role: UserRole): ExecutionContext {
  return {
    getHandler: () => MembersController.prototype.bulkPermanentDelete,
    getClass: () => MembersController,
    switchToHttp: () => ({
      getRequest: () => ({ user: { id: 'admin-1', role } }),
    }),
  } as unknown as ExecutionContext;
}

describe('MembersController bulkPermanentDelete auth', () => {
  const guard = new RolesGuard(new Reflector());

  function statusFor(role: UserRole): number {
    return guard.canActivate(bulkDeleteContext(role))
      ? HttpStatus.OK
      : HttpStatus.FORBIDDEN;
  }

  it('allows SUPER_USER and ADMINISTRATOR only', () => {
    expect(statusFor(UserRole.SUPER_USER)).toBe(HttpStatus.OK);
    expect(statusFor(UserRole.ADMINISTRATOR)).toBe(HttpStatus.OK);
  });

  it('rejects DCS, coordinators, shepherds, and members', () => {
    expect(statusFor(UserRole.DCS)).toBe(HttpStatus.FORBIDDEN);
    expect(statusFor(UserRole.MINISTRY_COORDINATOR)).toBe(HttpStatus.FORBIDDEN);
    expect(statusFor(UserRole.CLASS_SHEPHERD)).toBe(HttpStatus.FORBIDDEN);
    expect(statusFor(UserRole.MEMBER)).toBe(HttpStatus.FORBIDDEN);
  });
});

function adminCreateContext(role: UserRole): ExecutionContext {
  return {
    getHandler: () => MembersController.prototype.adminCreate,
    getClass: () => MembersController,
    switchToHttp: () => ({
      getRequest: () => ({ user: { id: 'caller-1', role } }),
    }),
  } as unknown as ExecutionContext;
}

describe('MembersController adminCreate auth', () => {
  const guard = new RolesGuard(new Reflector());

  function statusFor(role: UserRole): number {
    return guard.canActivate(adminCreateContext(role)) ? HttpStatus.OK : HttpStatus.FORBIDDEN;
  }

  it('allows SUPER_USER and ADMINISTRATOR only', () => {
    expect(statusFor(UserRole.SUPER_USER)).toBe(HttpStatus.OK);
    expect(statusFor(UserRole.ADMINISTRATOR)).toBe(HttpStatus.OK);
  });

  it('rejects DCS, coordinators, shepherds, and members', () => {
    expect(statusFor(UserRole.DCS)).toBe(HttpStatus.FORBIDDEN);
    expect(statusFor(UserRole.MINISTRY_COORDINATOR)).toBe(HttpStatus.FORBIDDEN);
    expect(statusFor(UserRole.CLASS_SHEPHERD)).toBe(HttpStatus.FORBIDDEN);
    expect(statusFor(UserRole.MEMBER)).toBe(HttpStatus.FORBIDDEN);
  });

  it('is not public (no @Public), so the global JwtAuthGuard rejects anonymous callers', () => {
    const reflector = new Reflector();
    expect(reflector.get(IS_PUBLIC_KEY, MembersController.prototype.adminCreate)).toBeUndefined();
  });
});

describe('MembersController uploadMemberPhotoAsIs', () => {
  const reflector = new Reflector();

  it('uses exactly the same roles as POST :id/photo', () => {
    const asIs = reflector.get<UserRole[]>(ROLES_KEY, MembersController.prototype.uploadMemberPhotoAsIs);
    const existing = reflector.get<UserRole[]>(ROLES_KEY, MembersController.prototype.uploadMemberPhoto);
    expect(asIs).toEqual(existing);
    expect(asIs).toEqual([
      UserRole.SUPER_USER,
      UserRole.ADMINISTRATOR,
      UserRole.DCS,
      UserRole.MINISTRY_COORDINATOR,
      UserRole.CLASS_SHEPHERD,
    ]);
    expect(reflector.get<UserRole[]>(ROLES_KEY, MembersController.prototype.uploadMePhoto)).toBeUndefined();
  });

  it('is not public and has no self-service (me) variant', () => {
    expect(reflector.get(IS_PUBLIC_KEY, MembersController.prototype.uploadMemberPhotoAsIs)).toBeUndefined();
    const paths = Object.getOwnPropertyNames(MembersController.prototype)
      .map((name) => Reflect.getMetadata(PATH_METADATA, MembersController.prototype[name as keyof MembersController]))
      .filter((path): path is string => typeof path === 'string');
    expect(paths).toContain(':id/photo-as-is');
    expect(paths.filter((path) => path.startsWith('me/') && path.includes('as-is'))).toEqual([]);
  });

  function controllerWith(member: Record<string, unknown>) {
    const membersService = {
      findOne: jest.fn().mockResolvedValue(member),
      savePhotoAsIs: jest.fn().mockResolvedValue({ photoUrl: 'https://cdn.example/p.jpg', width: 501, height: 600 }),
      savePhoto: jest.fn(),
    };
    const controller = new MembersController(membersService as never, {} as never);
    return { controller, membersService };
  }

  const file = { buffer: Buffer.from([0xff, 0xd8, 0xff]), mimetype: 'image/jpeg' };
  const member = { id: 'm1', ministry: 'Praise Ministry', encounterType: 'ME', classNumber: 18 };

  it('applies the ministry check for coordinators', async () => {
    const { controller, membersService } = controllerWith(member);
    await expect(
      controller.uploadMemberPhotoAsIs('m1', { role: UserRole.MINISTRY_COORDINATOR, ministry: 'Other Ministry' }, file),
    ).rejects.toThrow(ForbiddenException);
    expect(membersService.savePhotoAsIs).not.toHaveBeenCalled();
  });

  it('applies the class check for shepherds', async () => {
    const { controller, membersService } = controllerWith(member);
    await expect(
      controller.uploadMemberPhotoAsIs(
        'm1',
        { role: UserRole.CLASS_SHEPHERD, shepherdEncounterType: 'SE', shepherdClassNumber: 18 },
        file,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(membersService.savePhotoAsIs).not.toHaveBeenCalled();
  });

  it('requires a multipart file', async () => {
    const { controller } = controllerWith(member);
    await expect(
      controller.uploadMemberPhotoAsIs('m1', { role: UserRole.ADMINISTRATOR }, undefined),
    ).rejects.toThrow(new BadRequestException('Photo file is required'));
  });

  it('calls savePhotoAsIs (not savePhoto) for an allowed caller', async () => {
    const { controller, membersService } = controllerWith(member);
    const res = await controller.uploadMemberPhotoAsIs(
      'm1',
      { role: UserRole.MINISTRY_COORDINATOR, ministry: 'Praise Ministry' },
      file,
    );
    expect(membersService.savePhotoAsIs).toHaveBeenCalledWith('m1', file);
    expect(membersService.savePhoto).not.toHaveBeenCalled();
    expect(res).toMatchObject({ success: true, data: { width: 501, height: 600 } });
  });
});
