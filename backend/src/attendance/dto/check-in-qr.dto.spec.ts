import { validate } from 'class-validator';
import { CheckInMethod } from '@prisma/client';
import { CheckInQrDto } from './check-in-qr.dto';
import { PublicCheckInDto } from './public-check-in.dto';

describe('Check-in DTOs method and sessionSlot', () => {
  it('accepts optional method and sessionSlot on QR DTO', async () => {
    const dto = Object.assign(new CheckInQrDto(), {
      communityId: 'CEB-ME1801',
      eventId: 'evt-1',
      method: CheckInMethod.MANUAL,
      sessionSlot: '2026-05-09_AM',
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('defaults are valid when method and sessionSlot are omitted', async () => {
    const dto = Object.assign(new CheckInQrDto(), {
      communityId: 'CEB-ME1801',
      eventId: 'evt-1',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.method).toBeUndefined();
  });

  it('accepts the same optional fields on PublicCheckInDto', async () => {
    const dto = Object.assign(new PublicCheckInDto(), {
      communityId: 'CEB-ME1801',
      eventId: 'evt-1',
      method: CheckInMethod.QR_CODE,
      sessionSlot: '',
    });
    expect(await validate(dto)).toHaveLength(0);
  });
});
