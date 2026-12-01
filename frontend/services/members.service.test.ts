import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_EXPIRED_MESSAGE } from './api-client-token';

const { ensureFreshToken, post } = vi.hoisted(() => ({
  ensureFreshToken: vi.fn(),
  post: vi.fn(),
}));

vi.mock('./api-client', () => ({
  apiClient: {
    ensureFreshToken,
    post,
  },
}));

import {
  AdminCreateDuplicateError,
  AS_IS_PHOTO_MAX_BYTES,
  validateAsIsPhotoFile,
  buildMemberPhotoUploadBody,
  canAdminCreateMember,
  canBulkPermanentDelete,
  getMemberApiErrorMessage,
  membersService,
  PHOTO_UPLOAD_TIMEOUT_MS,
} from './members.service';

const PHOTO_DATA_URL = 'data:image/jpeg;base64,YQ==';

function postedForm(callIndex = 0): FormData {
  const body = post.mock.calls[callIndex]?.[1];
  expect(body).toBeInstanceOf(FormData);
  return body as FormData;
}

describe('PHOTO_UPLOAD_TIMEOUT_MS', () => {
  it('is at least 60s so rembg/normalize is not aborted by the 10s axios default', () => {
    expect(PHOTO_UPLOAD_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
    expect(PHOTO_UPLOAD_TIMEOUT_MS).toBe(60_000);
  });
});

describe('buildMemberPhotoUploadBody', () => {
  it('prefers multipart field name file for a JPEG data URL', () => {
    const body = buildMemberPhotoUploadBody(PHOTO_DATA_URL);
    expect(body).toBeInstanceOf(FormData);
    const file = (body as FormData).get('file');
    expect(file).toBeInstanceOf(Blob);
    expect((file as Blob).type).toBe('image/jpeg');
  });

  it('falls back to JSON photoDataUrl when the payload is not a data URL', () => {
    expect(buildMemberPhotoUploadBody('not-a-data-url')).toEqual({
      photoDataUrl: 'not-a-data-url',
    });
  });
});

describe('getMemberApiErrorMessage', () => {
  it('prefers the server message when present', () => {
    expect(
      getMemberApiErrorMessage(
        {
          response: {
            status: 400,
            data: { message: 'Photo is too large (max 2.5 MB after processing)' },
          },
          message: 'Request failed with status code 400',
        },
        'Failed to upload photo',
      ),
    ).toBe('Photo is too large (max 2.5 MB after processing)');
  });

  it('prefers the server message even on 401', () => {
    expect(
      getMemberApiErrorMessage(
        {
          response: { status: 401, data: { message: 'Invalid token' } },
          message: 'Request failed with status code 401',
        },
        'Failed to upload photo',
      ),
    ).toBe('Invalid token');
  });

  it('uses the session-expired copy for a bare Axios 401', () => {
    expect(
      getMemberApiErrorMessage(
        { response: { status: 401, data: {} }, message: 'Request failed with status code 401' },
        'Failed to upload photo',
      ),
    ).toBe(SESSION_EXPIRED_MESSAGE);
  });

  it('stringifies a nested object message instead of [object Object]', () => {
    expect(
      getMemberApiErrorMessage(
        {
          response: {
            status: 400,
            data: { message: { message: 'Could not process photo', statusCode: 400 } },
          },
          message: 'Request failed with status code 400',
        },
        'Failed to upload photo',
      ),
    ).toBe('Could not process photo');
  });
});

describe('membersService photo upload', () => {
  beforeEach(() => {
    ensureFreshToken.mockReset();
    post.mockReset();
    ensureFreshToken.mockResolvedValue('fresh-token');
    post.mockResolvedValue({
      data: { success: true, data: { photoUrl: 'https://cdn.example/photo.jpg' } },
    });
  });

  it('refreshes the access token before admin multipart photo POST', async () => {
    const order: string[] = [];
    ensureFreshToken.mockImplementation(async () => {
      order.push('fresh');
      return 'fresh-token';
    });
    post.mockImplementation(async () => {
      order.push('post');
      return { data: { success: true, data: { photoUrl: 'https://cdn.example/photo.jpg' } } };
    });

    await expect(membersService.uploadMemberPhoto('member-1', PHOTO_DATA_URL)).resolves.toBe(
      'https://cdn.example/photo.jpg',
    );
    expect(order).toEqual(['fresh', 'post']);
    expect(post).toHaveBeenCalledWith(
      '/members/member-1/photo',
      expect.any(FormData),
      { timeout: PHOTO_UPLOAD_TIMEOUT_MS },
    );
    expect(postedForm().get('file')).toBeInstanceOf(Blob);
  });

  it('refreshes the access token before self multipart photo POST', async () => {
    await membersService.uploadMyPhoto(PHOTO_DATA_URL);
    expect(ensureFreshToken).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      '/members/me/photo',
      expect.any(FormData),
      { timeout: PHOTO_UPLOAD_TIMEOUT_MS },
    );
    expect(postedForm().get('file')).toBeInstanceOf(Blob);
  });

  it('surfaces a clear session-expired error and does not POST when refresh fails', async () => {
    ensureFreshToken.mockRejectedValue(new Error(SESSION_EXPIRED_MESSAGE));

    await expect(membersService.uploadMemberPhoto('member-1', PHOTO_DATA_URL)).rejects.toThrow(
      SESSION_EXPIRED_MESSAGE,
    );
    expect(post).not.toHaveBeenCalled();
  });

  it('maps a leftover Axios 401 to the session-expired message', async () => {
    const axios401 = Object.assign(new Error('Request failed with status code 401'), {
      response: { status: 401, data: {} },
    });
    post.mockRejectedValue(axios401);

    await expect(membersService.uploadMyPhoto(PHOTO_DATA_URL)).rejects.toThrow(
      SESSION_EXPIRED_MESSAGE,
    );
  });

  it('surfaces the server message on a failed photo save', async () => {
    post.mockRejectedValue({
      response: { status: 400, data: { message: 'Photo file or photoDataUrl is required' } },
      message: 'Request failed with status code 400',
    });

    await expect(membersService.uploadMemberPhoto('member-1', PHOTO_DATA_URL)).rejects.toThrow(
      'Photo file or photoDataUrl is required',
    );
  });

  it('does not throw Error: [object Object] when the API error field is an object', async () => {
    post.mockResolvedValue({
      data: { success: false, error: { statusCode: 400, message: 'Could not process photo' } },
    });

    await expect(membersService.uploadMemberPhoto('member-1', PHOTO_DATA_URL)).rejects.toThrow(
      'Could not process photo',
    );
  });
});

describe('canBulkPermanentDelete', () => {
  it('is limited to Super User and Administrator', () => {
    expect(canBulkPermanentDelete('SUPER_USER')).toBe(true);
    expect(canBulkPermanentDelete('ADMINISTRATOR')).toBe(true);
    expect(canBulkPermanentDelete('DCS')).toBe(false);
    expect(canBulkPermanentDelete('MEMBER')).toBe(false);
  });
});

describe('membersService.bulkPermanentDelete', () => {
  const memberId = '11111111-1111-4111-8111-111111111111';

  beforeEach(() => {
    post.mockReset();
  });

  it('posts memberIds to /members/bulk-permanent-delete', async () => {
    post.mockResolvedValue({
      data: {
        success: true,
        data: {
          deletedCount: 1,
          communityIds: ['CEB-ME9902'],
          results: [
            { memberId, communityId: 'CEB-ME9902', name: 'Ada Reyes', status: 'deleted' },
          ],
        },
      },
    });

    await expect(membersService.bulkPermanentDelete([memberId])).resolves.toMatchObject({
      deletedCount: 1,
      communityIds: ['CEB-ME9902'],
    });
    expect(post).toHaveBeenCalledWith('/members/bulk-permanent-delete', { memberIds: [memberId] });
  });

  it('surfaces the server message via getMemberApiErrorMessage', async () => {
    post.mockRejectedValue({
      response: {
        status: 400,
        data: { message: 'memberIds must be a UUID' },
      },
      message: 'Request failed with status code 400',
    });

    await expect(membersService.bulkPermanentDelete(['not-a-uuid'])).rejects.toThrow(
      'memberIds must be a UUID',
    );
  });
});

describe('membersService.adminCreate', () => {
  beforeEach(() => {
    post.mockReset();
  });

  const request = { firstName: 'Test', lastName: 'Nomobile', encounterType: 'ME', classNumber: '99' };

  it('POSTs to /members/admin-create and returns the member', async () => {
    post.mockResolvedValueOnce({ data: { success: true, data: { id: 'm1', communityId: 'CEB-ME9901' } } });
    const member = await membersService.adminCreate(request);
    expect(post).toHaveBeenCalledWith('/members/admin-create', request, expect.objectContaining({ timeout: expect.any(Number) }));
    expect(member).toMatchObject({ id: 'm1', communityId: 'CEB-ME9901' });
  });

  it('turns a 409 POSSIBLE_DUPLICATE into AdminCreateDuplicateError with the match', async () => {
    post.mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          code: 'POSSIBLE_DUPLICATE',
          message: 'A member with this first and last name is already registered.',
          possibleDuplicate: {
            firstName: 'Test',
            lastName: 'Nomobile',
            nickname: 'Tess',
            encounterType: 'ME',
            classNumber: 99,
            communityId: 'CEB-ME9905',
          },
          sameClass: true,
        },
      },
    });
    const error = await membersService.adminCreate(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AdminCreateDuplicateError);
    expect((error as AdminCreateDuplicateError).sameClass).toBe(true);
    expect((error as AdminCreateDuplicateError).possibleDuplicate).toMatchObject({
      communityId: 'CEB-ME9905',
      nickname: 'Tess',
    });
  });

  it('surfaces other errors with the server message', async () => {
    post.mockRejectedValueOnce({
      response: { status: 409, data: { statusCode: 409, message: 'This mobile number is already registered' } },
    });
    await expect(membersService.adminCreate({ ...request, phone: '09171234567' })).rejects.toThrow(
      'This mobile number is already registered',
    );
  });

  it('surfaces a 403 for non-admin roles', async () => {
    post.mockRejectedValueOnce({
      response: { status: 403, data: { statusCode: 403, message: 'Forbidden resource' } },
    });
    await expect(membersService.adminCreate(request)).rejects.toThrow('Forbidden resource');
  });
});

describe('canAdminCreateMember', () => {
  it('is true only for SUPER_USER and ADMINISTRATOR', () => {
    expect(canAdminCreateMember('SUPER_USER')).toBe(true);
    expect(canAdminCreateMember('ADMINISTRATOR')).toBe(true);
    for (const role of ['DCS', 'MINISTRY_COORDINATOR', 'CLASS_SHEPHERD', 'MEMBER', '', null, undefined]) {
      expect(canAdminCreateMember(role)).toBe(false);
    }
  });
});

describe('membersService.uploadMemberPhotoAsIs', () => {
  beforeEach(() => {
    ensureFreshToken.mockReset();
    ensureFreshToken.mockResolvedValue(undefined);
    post.mockReset();
    post.mockResolvedValue({
      data: { success: true, data: { photoUrl: 'https://cdn.example/as-is.jpg', width: 501, height: 600 } },
    });
  });

  it('refreshes the token, then POSTs the untouched file as multipart to the as-is route', async () => {
    const order: string[] = [];
    ensureFreshToken.mockImplementation(async () => {
      order.push('fresh');
    });
    post.mockImplementation(async () => {
      order.push('post');
      return { data: { success: true, data: { photoUrl: 'https://cdn.example/as-is.jpg', width: 501, height: 600 } } };
    });
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const file = new File([bytes], 'CEB-ME1801.jpg', { type: 'image/jpeg' });

    await expect(membersService.uploadMemberPhotoAsIs('member-1', file)).resolves.toEqual({
      photoUrl: 'https://cdn.example/as-is.jpg',
      width: 501,
      height: 600,
    });
    expect(order).toEqual(['fresh', 'post']);
    expect(post).toHaveBeenCalledWith('/members/member-1/photo-as-is', expect.any(FormData), {
      timeout: PHOTO_UPLOAD_TIMEOUT_MS,
    });
    const sent = postedForm().get('file') as File;
    expect(sent.name).toBe('CEB-ME1801.jpg');
    expect(new Uint8Array(await sent.arrayBuffer())).toEqual(bytes);
  });

  it('does not POST when the session refresh fails', async () => {
    ensureFreshToken.mockRejectedValue(new Error(SESSION_EXPIRED_MESSAGE));
    await expect(
      membersService.uploadMemberPhotoAsIs('member-1', new Blob([new Uint8Array([1])], { type: 'image/png' })),
    ).rejects.toThrow(SESSION_EXPIRED_MESSAGE);
    expect(post).not.toHaveBeenCalled();
  });

  it('maps a leftover 401 to the session-expired message', async () => {
    post.mockRejectedValue(Object.assign(new Error('Request failed with status code 401'), { response: { status: 401, data: {} } }));
    await expect(
      membersService.uploadMemberPhotoAsIs('member-1', new Blob([new Uint8Array([1])])),
    ).rejects.toThrow(SESSION_EXPIRED_MESSAGE);
  });

  it('maps a 413 to the 8 MB message and surfaces server 400 messages', async () => {
    post.mockRejectedValueOnce({ response: { status: 413, data: { message: 'File too large' } } });
    await expect(membersService.uploadMemberPhotoAsIs('m', new Blob([new Uint8Array([1])]))).rejects.toThrow(
      'Photo is too large (max 8 MB).',
    );
    post.mockRejectedValueOnce({
      response: { status: 400, data: { message: 'Photo must be a JPEG, PNG, or WebP image.' } },
    });
    await expect(membersService.uploadMemberPhotoAsIs('m', new Blob([new Uint8Array([1])]))).rejects.toThrow(
      'Photo must be a JPEG, PNG, or WebP image.',
    );
  });
});

describe('validateAsIsPhotoFile', () => {
  it('accepts JPEG/PNG/WebP up to 8 MB', () => {
    expect(validateAsIsPhotoFile({ size: AS_IS_PHOTO_MAX_BYTES, type: 'image/png' })).toBeNull();
    expect(validateAsIsPhotoFile({ size: 1000, type: 'image/jpeg' })).toBeNull();
    expect(validateAsIsPhotoFile({ size: 1000, type: 'image/webp' })).toBeNull();
  });

  it('rejects empty, over 8 MB, and other types', () => {
    expect(validateAsIsPhotoFile({ size: 0, type: 'image/jpeg' })).toBe('Photo file is empty');
    expect(validateAsIsPhotoFile({ size: AS_IS_PHOTO_MAX_BYTES + 1, type: 'image/jpeg' })).toBe(
      'Photo is too large (max 8 MB).',
    );
    expect(validateAsIsPhotoFile({ size: 1000, type: 'image/gif' })).toBe('Photo must be a JPEG, PNG, or WebP image.');
  });
});
