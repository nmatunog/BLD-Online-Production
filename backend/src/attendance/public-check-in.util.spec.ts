import { CheckInMethod } from '@prisma/client';
import { toPublicCheckInView } from './public-check-in.util';

describe('toPublicCheckInView', () => {
  it('strips email, phone, role, and user ids', () => {
    const view = toPublicCheckInView({
      id: 'att-1',
      checkInTime: new Date('2026-05-09T01:00:00.000Z'),
      method: CheckInMethod.QR_CODE,
      sessionSlot: '2026-05-09_AM',
      member: {
        id: 'member-secret',
        firstName: 'Ana',
        lastName: 'Cruz',
        nickname: 'Neneng',
        communityId: 'CEB-ME1801',
        user: { email: 'ana@example.com', phone: '0917', role: 'MEMBER', isActive: true },
      } as never,
      event: {
        id: 'evt-1',
        title: 'ME 18',
        paymentInstructions: 'secret',
      } as never,
    });

    expect(view).toEqual({
      attendanceId: 'att-1',
      checkInTime: new Date('2026-05-09T01:00:00.000Z'),
      method: CheckInMethod.QR_CODE,
      sessionSlot: '2026-05-09_AM',
      member: {
        firstName: 'Ana',
        lastName: 'Cruz',
        nickname: 'Neneng',
        communityId: 'CEB-ME1801',
      },
      event: { id: 'evt-1', title: 'ME 18' },
    });
    expect(JSON.stringify(view)).not.toMatch(/email|phone|role|member-secret|ana@/i);
  });
});
