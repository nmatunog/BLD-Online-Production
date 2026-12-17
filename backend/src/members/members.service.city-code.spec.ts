import { BadRequestException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { MembersService } from './members.service';
import { COMMUNITY_ID_FORMAT_MESSAGE } from '../common/utils/city-code.util';

describe('MembersService.adminCreate city codes (new members only)', () => {
  const tx = {
    user: { create: jest.fn() },
    member: { create: jest.fn() },
    memberMinistryHistory: { create: jest.fn() },
  };
  const prisma = {
    user: { findFirst: jest.fn() },
    member: { findFirst: jest.fn(), findUniqueOrThrow: jest.fn() },
    $transaction: jest.fn(),
  };
  let service: MembersService;
  let generateCommunityId: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new MembersService(prisma as never, { isConfigured: () => false } as never);
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.member.findFirst.mockResolvedValue(null);
    prisma.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
    tx.user.create.mockResolvedValue({ id: 'user-new' });
    tx.member.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'member-new',
      ...data,
    }));
    prisma.member.findUniqueOrThrow.mockImplementation(async () => tx.member.create.mock.calls.at(-1)?.[0].data);
    // Same shape as the real generator: city code (3), encounter, class (2), sequence (2).
    generateCommunityId = jest
      .spyOn(service as unknown as { generateCommunityId: () => Promise<string> }, 'generateCommunityId')
      .mockImplementation(async (...args: unknown[]) => {
        const [city, type, cls] = args as [string, string, string];
        return `${city.substring(0, 3).toUpperCase()}-${type}${cls.padStart(2, '0')}01`;
      });
    jest.spyOn(service, 'regenerateQRCode').mockResolvedValue({} as never);
  });

  it.each([
    ['Mandaue City', 'CEB'],
    ['Lapu-Lapu', 'CEB'],
    ['Daanbantayan', 'DAA'],
    ['Compostela', 'DAN'],
    ['Manila', 'MAN'],
  ])('city %j → %s Community ID and stored city', async (city, code) => {
    const result = await service.adminCreate(
      { firstName: 'Ana', lastName: 'Cruz', encounterType: 'SPE', classNumber: '11', city } as never,
      { id: 'admin', role: UserRole.ADMINISTRATOR },
    );
    expect(generateCommunityId).toHaveBeenCalledWith(code, 'SPE', '11');
    expect(tx.member.create.mock.calls[0][0].data).toMatchObject({ city: code, communityId: `${code}-SPE1101` });
    expect(result.communityId).toBe(`${code}-SPE1101`);
  });
});

describe('MembersService.update city and Community ID', () => {
  const memberId = '88888888-8888-4888-8888-888888888888';
  const userId = '88888888-8888-4888-8888-888888888880';
  let tx: {
    user: { findMany: jest.Mock; updateMany: jest.Mock; update: jest.Mock };
    member: { update: jest.Mock; findUniqueOrThrow: jest.Mock };
    memberCard: { create: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
    attendance: { findFirst: jest.Mock };
    memberMinistryHistory: { findMany: jest.Mock; update: jest.Mock; create: jest.Mock };
  };
  let prisma: { $transaction: jest.Mock; member: { findMany: jest.Mock }; memberCard: { updateMany: jest.Mock } };
  let service: MembersService;
  let regenerateQRCode: jest.SpyInstance;

  function existing(communityId: string) {
    return {
      id: memberId,
      userId,
      communityId,
      qrCodeUrl: 'https://cdn.example/qr.png',
      city: 'CEB',
      firstName: 'Ana',
      lastName: 'Cruz',
      encounterType: 'SPE',
      classNumber: 11,
      apostolate: null,
      ministry: null,
      user: { id: userId, email: null, phone: '09171234567', role: UserRole.MEMBER, isActive: true },
    };
  }

  beforeEach(() => {
    tx = {
      user: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn(), update: jest.fn() },
      member: {
        update: jest.fn().mockResolvedValue({ attendanceStartDate: null, createdAt: new Date('2026-12-01') }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: memberId }),
      },
      memberCard: { create: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
      attendance: { findFirst: jest.fn().mockResolvedValue(null) },
      memberMinistryHistory: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn(), create: jest.fn() },
    };
    prisma = {
      $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
      member: { findMany: jest.fn().mockResolvedValue([]) },
      memberCard: { updateMany: jest.fn() },
    };
    service = new MembersService(prisma as never, { isConfigured: () => false } as never);
    regenerateQRCode = jest.spyOn(service, 'regenerateQRCode');
  });

  afterEach(() => jest.restoreAllMocks());

  function withMember(communityId: string) {
    jest.spyOn(service, 'findOne').mockResolvedValue(existing(communityId) as never);
  }

  function writtenMemberData(): Record<string, unknown> | undefined {
    return tx.member.update.mock.calls[0]?.[0].data;
  }

  it('changing city to Mandaue stores CEB but never touches communityId, qrCodeUrl or cards', async () => {
    withMember('MAN-SPE1101');
    await service.update(memberId, { city: 'Mandaue' }, { actorRole: UserRole.SUPER_USER, allowCommunityId: true });
    expect(writtenMemberData()).toEqual({ city: 'CEB' });
    expect(writtenMemberData()).not.toHaveProperty('communityId');
    expect(writtenMemberData()).not.toHaveProperty('qrCodeUrl');
    expect(regenerateQRCode).not.toHaveBeenCalled();
    for (const fn of Object.values(tx.memberCard)) expect(fn).not.toHaveBeenCalled();
    expect(prisma.memberCard.updateMany).not.toHaveBeenCalled();
  });

  it('stores a valid lowercase / padded ID uppercased and trimmed', async () => {
    withMember('CEB-SPE1101');
    await service.update(memberId, { communityId: '  ceb-spe1102 ' }, { allowCommunityId: true });
    expect(writtenMemberData()).toEqual({ communityId: 'CEB-SPE1102' });
  });

  it.each(['MAN-SPE 1101', 'CEB_SPE1102', 'CE-SPE1102', 'CEB-SPE11'])(
    'rejects a changed invalid ID %j with the format message and writes nothing',
    async (bad) => {
      withMember('CEB-SPE1101');
      await expect(service.update(memberId, { communityId: bad }, { allowCommunityId: true })).rejects.toThrow(
        new BadRequestException(COMMUNITY_ID_FORMAT_MESSAGE),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.member.update).not.toHaveBeenCalled();
    },
  );

  it.each(['BLD-ME4001', 'CEB-SPE 1101', 'ceb-spe 1101 '])(
    'an unchanged legacy stored ID (%j re-sent) does not block saving other fields and is left as stored',
    async (stored) => {
      withMember(stored === 'ceb-spe 1101 ' ? 'CEB-SPE 1101' : stored);
      await service.update(memberId, { communityId: stored, nickname: 'Annie' }, { allowCommunityId: true });
      expect(writtenMemberData()).toEqual({ nickname: 'Annie' });
      expect(prisma.member.findMany).not.toHaveBeenCalled();
    },
  );

  it('rejects an exact duplicate', async () => {
    withMember('CEB-SPE1101');
    prisma.member.findMany.mockResolvedValue([{ id: 'other', communityId: 'CEB-SPE1102' }]);
    await expect(
      service.update(memberId, { communityId: 'CEB-SPE1102' }, { allowCommunityId: true }),
    ).rejects.toThrow('Community ID "CEB-SPE1102" is already in use by another member.');
    expect(tx.member.update).not.toHaveBeenCalled();
  });

  it('rejects a duplicate that differs only by spaces, without changing the other row', async () => {
    withMember('CEB-SPE1105');
    prisma.member.findMany.mockResolvedValue([{ id: 'other', communityId: 'CEB-SPE 1101' }]);
    await expect(
      service.update(memberId, { communityId: 'CEB-SPE1101' }, { allowCommunityId: true }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.member.findMany.mock.calls[0][0].where).toEqual({
      id: { not: memberId },
      OR: [{ communityId: { equals: 'CEB-SPE1101', mode: 'insensitive' } }, { communityId: { contains: ' ' } }],
    });
    expect(tx.member.update).not.toHaveBeenCalled();
  });

  it('ignores an unrelated spaced row that is a different ID', async () => {
    withMember('CEB-SPE1105');
    prisma.member.findMany.mockResolvedValue([{ id: 'other', communityId: 'CEB-SPE 1199' }]);
    await service.update(memberId, { communityId: 'CEB-SPE1101' }, { allowCommunityId: true });
    expect(writtenMemberData()).toEqual({ communityId: 'CEB-SPE1101' });
  });

  it('ignores a sent communityId when allowCommunityId is false, as today', async () => {
    withMember('CEB-SPE1101');
    await service.update(memberId, { communityId: 'not valid at all', nickname: 'Annie' }, { allowCommunityId: false });
    expect(writtenMemberData()).toEqual({ nickname: 'Annie' });
    expect(prisma.member.findMany).not.toHaveBeenCalled();
  });
});
