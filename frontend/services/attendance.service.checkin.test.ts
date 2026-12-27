import { beforeEach, describe, expect, it, vi } from 'vitest';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock('./api-client', () => ({
  apiClient: { post, get: vi.fn(), delete: vi.fn() },
}));

import { attendanceService } from './attendance.service';

describe('attendanceService.checkIn', () => {
  beforeEach(() => {
    post.mockReset();
    post.mockResolvedValue({ data: { success: true, data: { id: 'att-1' } } });
  });

  it('sends method and sessionSlot on the QR endpoint when communityId is present', async () => {
    await attendanceService.checkIn({
      communityId: 'CEB-ME1801',
      eventId: 'evt-1',
      method: 'MANUAL',
      sessionSlot: '2026-05-09_AM',
    });
    expect(post).toHaveBeenCalledWith('/attendance/check-in/qr', {
      communityId: 'CEB-ME1801',
      eventId: 'evt-1',
      method: 'MANUAL',
      sessionSlot: '2026-05-09_AM',
    });
  });

  it('defaults QR method to QR_CODE', async () => {
    await attendanceService.checkIn({
      communityId: 'CEB-ME1801',
      eventId: 'evt-1',
    });
    expect(post.mock.calls[0][1].method).toBe('QR_CODE');
    expect(post.mock.calls[0][1].sessionSlot).toBeUndefined();
  });
});
