import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { MembersService } from './members.service';
import * as whiteBg from '../common/utils/id-photo-white-bg';
import { ID_PHOTO_AS_IS_MAX_BYTES } from '../common/utils/id-photo-as-is';

/** Tiny synthetic portrait (5:6, like the edited ID photos) — never a real member photo. */
async function portraitJpeg(width = 10, height = 12): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 196, g: 150, b: 120 } } })
    .jpeg({ quality: 90 })
    .toBuffer();
}

async function portraitPng(width = 10, height = 12): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 196, g: 150, b: 120 } } })
    .png()
    .toBuffer();
}

/** Insert JPEG comment (COM) segments after SOI until the file is exactly `size` bytes; still a valid JPEG. */
function padJpegTo(jpeg: Buffer, size: number): Buffer {
  const parts: Buffer[] = [jpeg.subarray(0, 2)];
  let remaining = size - jpeg.length;
  while (remaining > 0) {
    // A segment is 2 marker bytes + 2 length bytes + payload (length field counts itself).
    const segment = Math.min(remaining, 65535 + 2);
    if (segment < 4) throw new Error('cannot pad by fewer than 4 bytes');
    let payload = segment - 4;
    // Avoid leaving a remainder too small to form another segment.
    if (remaining - segment > 0 && remaining - segment < 4) payload -= 4;
    parts.push(Buffer.from([0xff, 0xfe, (payload + 2) >> 8, (payload + 2) & 0xff]), Buffer.alloc(payload, 0x20));
    remaining -= payload + 4;
  }
  parts.push(jpeg.subarray(2));
  const out = Buffer.concat(parts);
  if (out.length !== size) throw new Error(`padded to ${out.length}, wanted ${size}`);
  return out;
}

describe('MembersService.savePhotoAsIs (replace photo as-is)', () => {
  const memberId = 'member-1';
  const liveCard = { id: 'card-1', tokenHash: 'hash-abc', tokenEncrypted: 'enc-xyz', status: 'ACTIVE' };
  let member: Record<string, unknown>;
  let prisma: {
    member: { update: jest.Mock };
    memberCard: { create: jest.Mock; update: jest.Mock; updateMany: jest.Mock; delete: jest.Mock };
    $transaction: jest.Mock;
  };
  let bunnyCDN: { isConfigured: jest.Mock; uploadMemberPhoto: jest.Mock; uploadQRCode: jest.Mock };
  let service: MembersService;
  let regenerateQRCode: jest.SpyInstance;

  beforeEach(() => {
    member = {
      id: memberId,
      communityId: 'CEB-ME1801',
      qrCodeUrl: 'https://cdn.example/qr/CEB-ME1801.png',
      photoUrl: 'https://cdn.example/member-photos/CEB-ME1801-1.jpg',
      cards: [liveCard],
    };
    prisma = {
      member: { update: jest.fn().mockResolvedValue({}) },
      memberCard: { create: jest.fn(), update: jest.fn(), updateMany: jest.fn(), delete: jest.fn() },
      $transaction: jest.fn(),
    };
    bunnyCDN = {
      isConfigured: jest.fn().mockReturnValue(true),
      uploadMemberPhoto: jest.fn().mockResolvedValue('https://cdn.example/member-photos/CEB-ME1801-2.jpg'),
      uploadQRCode: jest.fn(),
    };
    service = new MembersService(prisma as never, bunnyCDN as never);
    jest.spyOn(service, 'findOne').mockResolvedValue(member as never);
    regenerateQRCode = jest.spyOn(service, 'regenerateQRCode');
  });

  afterEach(() => jest.restoreAllMocks());

  it('writes only photoUrl; qrCodeUrl, communityId and the card token are untouched', async () => {
    const before = JSON.parse(JSON.stringify(member));
    const result = await service.savePhotoAsIs(memberId, { buffer: await portraitJpeg(), mimetype: 'image/jpeg' });

    expect(prisma.member.update).toHaveBeenCalledTimes(1);
    expect(prisma.member.update).toHaveBeenCalledWith({
      where: { id: memberId },
      data: { photoUrl: 'https://cdn.example/member-photos/CEB-ME1801-2.jpg' },
    });
    expect(Object.keys(prisma.member.update.mock.calls[0][0].data)).toEqual(['photoUrl']);
    expect(result.photoUrl).toBe('https://cdn.example/member-photos/CEB-ME1801-2.jpg');

    // No QR redraw, no card issue / reissue / revoke, no transaction.
    expect(regenerateQRCode).not.toHaveBeenCalled();
    expect(bunnyCDN.uploadQRCode).not.toHaveBeenCalled();
    for (const fn of Object.values(prisma.memberCard)) expect(fn).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();

    // The live card the printed verify QR points at is exactly as before.
    expect(member).toEqual(before);
    expect((member.cards as typeof liveCard[])[0]).toEqual({
      id: 'card-1',
      tokenHash: 'hash-abc',
      tokenEncrypted: 'enc-xyz',
      status: 'ACTIVE',
    });
  });

  it('uploads through the timestamped member-photo CDN key for the member', async () => {
    await service.savePhotoAsIs(memberId, { buffer: await portraitJpeg() });
    expect(bunnyCDN.uploadMemberPhoto).toHaveBeenCalledWith(expect.any(Buffer), 'CEB-ME1801', 'image/jpeg');
  });

  it('does not run the cropper / white-background pipeline', async () => {
    const pipeline = jest.spyOn(whiteBg, 'prepareStoredIdPhotoResult');
    await service.savePhotoAsIs(memberId, { buffer: await portraitJpeg() });
    expect(pipeline).not.toHaveBeenCalled();
  });

  it('keeps a clean JPEG byte-for-byte: same 5:6 size, no brightening, no 600×600 square', async () => {
    const input = await portraitJpeg(10, 12);
    const result = await service.savePhotoAsIs(memberId, { buffer: input });
    const stored: Buffer = bunnyCDN.uploadMemberPhoto.mock.calls[0][0];
    expect(stored.equals(input)).toBe(true);
    expect(result).toMatchObject({ width: 10, height: 12 });
  });

  it('keeps PNG as PNG with identical pixels and size', async () => {
    const input = await portraitPng(10, 12);
    await service.savePhotoAsIs(memberId, { buffer: input, mimetype: 'image/png' });
    const [stored, , type] = bunnyCDN.uploadMemberPhoto.mock.calls[0];
    expect(type).toBe('image/png');
    const meta = await sharp(stored).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['png', 10, 12]);
    const [a, b] = await Promise.all([sharp(input).raw().toBuffer(), sharp(stored).raw().toBuffer()]);
    expect(a.equals(b)).toBe(true);
  });

  it('applies EXIF orientation and strips metadata, without resizing', async () => {
    const rotated = await sharp(await portraitJpeg(12, 10)).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const result = await service.savePhotoAsIs(memberId, { buffer: rotated });
    const meta = await sharp(bunnyCDN.uploadMemberPhoto.mock.calls[0][0]).metadata();
    expect([meta.width, meta.height]).toEqual([10, 12]);
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(result).toMatchObject({ width: 10, height: 12 });
  });

  it('converts WebP to JPEG', async () => {
    const webp = await sharp(await portraitPng()).webp().toBuffer();
    await service.savePhotoAsIs(memberId, { buffer: webp, mimetype: 'image/webp' });
    const [stored, , type] = bunnyCDN.uploadMemberPhoto.mock.calls[0];
    expect(type).toBe('image/jpeg');
    expect((await sharp(stored).metadata()).format).toBe('jpeg');
  });

  it('falls back to a data URL when BunnyCDN is not configured, still photoUrl-only', async () => {
    bunnyCDN.isConfigured.mockReturnValue(false);
    const { photoUrl } = await service.savePhotoAsIs(memberId, { buffer: await portraitPng() });
    expect(photoUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(prisma.member.update.mock.calls[0][0].data).toEqual({ photoUrl });
  });

  it.each([
    ['random bytes', Buffer.from([0x13, 0x37, 0xde, 0xad, 0xbe, 0xef, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05])],
    ['a text file', Buffer.from('name,communityId\nJuan,CEB-ME1801\n')],
    ['a GIF', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'binary')],
  ])('rejects %s with 400', async (_label, buffer) => {
    await expect(service.savePhotoAsIs(memberId, { buffer, mimetype: 'image/jpeg' })).rejects.toThrow(
      new BadRequestException('Photo must be a JPEG, PNG, or WebP image.'),
    );
    expect(prisma.member.update).not.toHaveBeenCalled();
  });

  it('rejects a truncated JPEG and an empty file with 400', async () => {
    const jpeg = await portraitJpeg(40, 48);
    await expect(
      service.savePhotoAsIs(memberId, { buffer: jpeg.subarray(0, Math.floor(jpeg.length / 2)) }),
    ).rejects.toThrow(BadRequestException);
    await expect(service.savePhotoAsIs(memberId, { buffer: Buffer.alloc(0) })).rejects.toThrow(
      new BadRequestException('Photo file is empty'),
    );
    expect(prisma.member.update).not.toHaveBeenCalled();
  });

  it('accepts a valid JPEG just under 8 MB', async () => {
    const big = padJpegTo(await portraitJpeg(), ID_PHOTO_AS_IS_MAX_BYTES - 16);
    await expect(service.savePhotoAsIs(memberId, { buffer: big })).resolves.toMatchObject({ width: 10, height: 12 });
    expect(prisma.member.update).toHaveBeenCalledTimes(1);
  });

  it('rejects a file just over 8 MB with a clear 400', async () => {
    const tooBig = padJpegTo(await portraitJpeg(), ID_PHOTO_AS_IS_MAX_BYTES + 16);
    await expect(service.savePhotoAsIs(memberId, { buffer: tooBig })).rejects.toThrow(
      new BadRequestException('Photo is too large (max 8 MB).'),
    );
    expect(prisma.member.update).not.toHaveBeenCalled();
  });
});

describe('MembersService.savePhoto (default pipeline unchanged)', () => {
  let prisma: { member: { update: jest.Mock } };
  let bunnyCDN: { isConfigured: jest.Mock; uploadMemberPhoto: jest.Mock };
  let service: MembersService;

  beforeEach(() => {
    prisma = { member: { update: jest.fn().mockResolvedValue({}) } };
    bunnyCDN = {
      isConfigured: jest.fn().mockReturnValue(true),
      uploadMemberPhoto: jest.fn().mockResolvedValue('https://cdn.example/member-photos/CEB-ME1801-3.jpg'),
    };
    service = new MembersService(prisma as never, bunnyCDN as never);
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 'member-1', communityId: 'CEB-ME1801' } as never);
  });

  afterEach(() => jest.restoreAllMocks());

  it('still rejects files over 2.5 MB', async () => {
    const tooBig = padJpegTo(await portraitJpeg(), Math.ceil(2.5 * 1024 * 1024) + 16);
    await expect(service.savePhoto('member-1', { buffer: tooBig, mimetype: 'image/jpeg' })).rejects.toThrow(
      new BadRequestException('Photo is too large (max 2.5 MB after processing)'),
    );
  });

  it('still goes through prepareStoredIdPhotoResult and stores a JPEG, photoUrl only', async () => {
    const processed = Buffer.from('processed-jpeg');
    const pipeline = jest
      .spyOn(whiteBg, 'prepareStoredIdPhotoResult')
      .mockResolvedValue({ buffer: processed, whiteBgApplied: true } as never);
    const input = await portraitJpeg();
    await service.savePhoto('member-1', { buffer: input, mimetype: 'image/jpeg' });
    expect(pipeline).toHaveBeenCalledWith(input);
    expect(bunnyCDN.uploadMemberPhoto).toHaveBeenCalledWith(processed, 'CEB-ME1801', 'image/jpeg');
    expect(prisma.member.update).toHaveBeenCalledWith({
      where: { id: 'member-1' },
      data: { photoUrl: 'https://cdn.example/member-photos/CEB-ME1801-3.jpg' },
    });
  });
});
