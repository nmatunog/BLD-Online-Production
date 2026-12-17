import { RegistrationsService } from './registrations.service';

describe('RegistrationsService city codes for NEW members', () => {
  const tx = {
    user: { create: jest.fn() },
    member: { create: jest.fn() },
    eventRegistration: { update: jest.fn() },
  };
  const prisma = {
    event: { findUnique: jest.fn() },
    eventRegistration: { count: jest.fn(), create: jest.fn(), update: jest.fn() },
    user: { findUnique: jest.fn(), findFirst: jest.fn() },
    member: { create: jest.fn() },
    communityIdCounter: { upsert: jest.fn() },
    $transaction: jest.fn(),
  };
  let service: RegistrationsService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new RegistrationsService(prisma as never);
    prisma.event.findUnique.mockResolvedValue({ id: 'e1', hasRegistration: true, maxParticipants: null, registrationFee: null });
    prisma.eventRegistration.create.mockResolvedValue({ id: 'reg-1', notes: null });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.communityIdCounter.upsert.mockResolvedValue({ nextSequence: 2 });
    prisma.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
    tx.user.create.mockResolvedValue({ id: 'user-new' });
    tx.member.create.mockResolvedValue({ id: 'member-new' });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  const dto = (city: string) =>
    ({
      firstName: 'Ana',
      lastName: 'Cruz',
      email: 'ana@example.com',
      city,
      encounterType: 'SPE',
      classNumber: '11',
    }) as never;

  it.each([
    ['MANDAUE', 'CEB'],
    ['Lapu-Lapu City', 'CEB'],
    ['Manila', 'MAN'],
    ['Daan Bantayan', 'DAA'],
    ['Iloilo', 'ILO'],
  ])('registerNonMember city %j → %s ID and stored city', async (city, code) => {
    await service.registerNonMember('e1', dto(city));
    expect(prisma.communityIdCounter.upsert.mock.calls[0][0].where.cityCode_encounterCode_classNumber).toEqual({
      cityCode: code,
      encounterCode: 'SPE',
      classNumber: 11,
    });
    expect(tx.member.create.mock.calls[0][0].data).toMatchObject({ communityId: `${code}-SPE1101`, city: code });
  });

  describe('deriveCityCode (candidate promotion from the event location)', () => {
    const derive = (location: string | null | undefined) =>
      (service as unknown as { deriveCityCode: (l?: string | null) => string }).deriveCityCode(location);

    it.each([
      ['Mandaue', 'CEB'],
      ['Lapu-Lapu City', 'CEB'],
      ['Compostela', 'DAN'],
      ['DAA', 'DAA'],
      ['Mandaue City Sports Complex', 'CEB'],
      ['SM City Cebu', 'CEB'],
      ['Holy Family Parish', 'CEB'],
      ['Manila', 'MAN'],
      ['Danao-Compostela', 'DAN'],
      ['Daan Bantayan', 'DAA'],
      ['Camotes', 'CAM'],
      ['Barili', 'BAR'],
      ['Talisay', 'CEB'],
    ])('%j → %s', (location, code) => {
      expect(derive(location)).toBe(code);
    });

    it('defaults any other location (a Cebu City venue) and empty to CEB', () => {
      expect(derive('BLD Covenant Community Center')).toBe('CEB');
      expect(derive('Waterfront Hotel')).toBe('CEB');
      expect(derive('Ba')).toBe('CEB');
      expect(derive('')).toBe('CEB');
      expect(derive(null)).toBe('CEB');
      expect(derive('123 !!')).toBe('CEB');
    });
  });
});
