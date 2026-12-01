import { apiClient } from './api-client';
import { SESSION_EXPIRED_MESSAGE } from './api-client-token';
import { asHumanErrorMessage, getErrorMessage } from '@/lib/get-error-message';
import { ApiResponse } from '@/types/api.types';

/** rembg/normalize often takes 8–15s; keep well above the 10s axios default. */
export const PHOTO_UPLOAD_TIMEOUT_MS = 60_000;
/** Profile saves run a DB transaction (ministry history, etc.) — allow more than the 10s default. */
export const MEMBER_SAVE_TIMEOUT_MS = 30_000;

/** A save that still carries an ID photo data URL runs photo processing on the server (8–15s+). */
export function memberSaveTimeoutMs(data: { photoUrl?: string | null }): number {
  return typeof data.photoUrl === 'string' && data.photoUrl.startsWith('data:image/')
    ? PHOTO_UPLOAD_TIMEOUT_MS
    : MEMBER_SAVE_TIMEOUT_MS;
}

const PHOTO_DATA_URL_RE = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/;

function base64ToUint8Array(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function extensionForImageMime(mime: string): string {
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  return 'jpg';
}

/**
 * Prefer multipart `file` (Nest FileInterceptor). Fall back to JSON `{ photoDataUrl }`
 * when FormData is unavailable or the data URL cannot be decoded.
 */
export function buildMemberPhotoUploadBody(
  photoDataUrl: string,
): FormData | { photoDataUrl: string } {
  if (typeof FormData === 'undefined' || typeof Blob === 'undefined') {
    return { photoDataUrl };
  }
  try {
    const match = photoDataUrl.match(PHOTO_DATA_URL_RE);
    if (!match) return { photoDataUrl };
    const mime = match[1];
    const bytes = base64ToUint8Array(match[2]);
    if (!bytes.byteLength) return { photoDataUrl };
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const form = new FormData();
    form.append('file', new Blob([copy], { type: mime }), `id-photo.${extensionForImageMime(mime)}`);
    return form;
  } catch {
    return { photoDataUrl };
  }
}

/** Staff "Replace photo as-is (already edited)": server cap and accepted types. */
export const AS_IS_PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const AS_IS_PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';
export const AS_IS_PHOTO_TOO_LARGE_MESSAGE = 'Photo is too large (max 8 MB).';
export const AS_IS_PHOTO_TYPE_MESSAGE = 'Photo must be a JPEG, PNG, or WebP image.';

/** Quick client-side check before upload; the server re-checks the actual bytes. */
export function validateAsIsPhotoFile(file: { size: number; type: string }): string | null {
  if (!file.size) return 'Photo file is empty';
  if (file.size > AS_IS_PHOTO_MAX_BYTES) return AS_IS_PHOTO_TOO_LARGE_MESSAGE;
  if (file.type && !AS_IS_PHOTO_ACCEPT.split(',').includes(file.type)) return AS_IS_PHOTO_TYPE_MESSAGE;
  return null;
}

export type AsIsPhotoUploadResult = { photoUrl: string; width?: number; height?: number };

export function getMemberApiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message === SESSION_EXPIRED_MESSAGE) {
    return SESSION_EXPIRED_MESSAGE;
  }
  const axiosErr = error as { response?: { status?: number } };
  if (axiosErr?.response?.status === 401) {
    const fromServer = getErrorMessage(error, '');
    if (fromServer && fromServer !== fallback && !/^Request failed/i.test(fromServer)) {
      return fromServer;
    }
    return SESSION_EXPIRED_MESSAGE;
  }
  return getErrorMessage(error, fallback);
}

export interface Member {
  id: string;
  userId: string;
  firstName: string;
  lastName: string;
  middleName?: string | null;
  suffix?: string | null;
  nickname?: string | null;
  communityId: string;
  city: string;
  encounterType: string;
  classNumber: number;
  apostolate?: string | null;
  ministry?: string | null;
  serviceArea?: string | null;
  photoUrl?: string | null;
  qrCodeUrl?: string | null;
  gender?: string | null;
  bloodType?: string | null;
  profession?: string | null;
  civilStatus?: string | null;
  dateOfBirth?: string | null;
  spouseName?: string | null;
  dateOfMarriage?: string | null;
  numberOfChildren?: number | null;
  children?: Array<{ name?: string; gender?: string; dateOfBirth?: string }> | null;
  dateOfEncounter?: string | null;
  attendanceStartDate?: string | null;
  ministryHistory?: Array<{
    id: string;
    ministry: string;
    startDate: string;
    endDate: string | null;
  }>;
  createdAt: string;
  updatedAt: string;
  user: {
    id: string;
    email: string | null;
    phone: string | null;
    role: string;
    isActive: boolean;
    /** Admin-added without a mobile: has an ID + QR but cannot log in until an admin adds a mobile. */
    adminActivationRequired?: boolean;
    shepherdEncounterType?: string | null;
    shepherdClassNumber?: number | null;
    ministry?: string | null;
  };
}

export interface MemberQueryParams {
  search?: string;
  firstName?: string;
  lastName?: string;
  city?: string;
  encounterType?: string;
  ministry?: string;
  apostolate?: string;
  role?: string;
  isActive?: boolean;
  sortBy?: 'name' | 'communityId' | 'city' | 'encounterType' | 'createdAt';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface MembersResponse {
  data: Member[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export const MAX_BULK_PERMANENT_DELETE = 50;

export const BULK_PERMANENT_DELETE_ROLES = ['SUPER_USER', 'ADMINISTRATOR'] as const;

export function canBulkPermanentDelete(role: string | null | undefined): boolean {
  return !!role && (BULK_PERMANENT_DELETE_ROLES as readonly string[]).includes(role);
}

export interface BulkPermanentDeleteItemResult {
  memberId: string;
  communityId: string;
  name: string;
  status: 'deleted' | 'failed';
  error?: string;
}

export interface BulkPermanentDeleteResponse {
  deletedCount: number;
  communityIds: string[];
  results: BulkPermanentDeleteItemResult[];
}

export interface CreateMemberRequest {
  firstName: string;
  lastName: string;
  middleName?: string;
  suffix?: string;
  nickname?: string;
  city: string;
  encounterType: string;
  classNumber: string;
  email?: string;
  phone?: string;
  apostolate?: string;
  ministry?: string;
  serviceArea?: string;
}

/** POST /members/admin-create (SUPER_USER / ADMINISTRATOR). Blank optional fields are omitted. */
export interface AdminCreateMemberRequest {
  firstName: string;
  lastName: string;
  encounterType: string;
  classNumber: string;
  middleName?: string;
  suffix?: string;
  nickname?: string;
  gender?: string;
  civilStatus?: string;
  apostolate?: string;
  ministry?: string;
  email?: string;
  phone?: string;
  city?: string;
  ministryStartDate?: string;
  confirmNotDuplicate?: boolean;
}

/** The same-name member reported by a 409 POSSIBLE_DUPLICATE from admin-create. */
export interface AdminCreatePossibleDuplicate {
  firstName: string;
  lastName: string;
  nickname?: string | null;
  encounterType?: string;
  classNumber?: number;
  communityId?: string;
}

/** Thrown by adminCreate on a same-name warning; resend with confirmNotDuplicate to add anyway. */
export class AdminCreateDuplicateError extends Error {
  constructor(
    public readonly possibleDuplicate: AdminCreatePossibleDuplicate,
    public readonly sameClass: boolean,
  ) {
    super('A member with this first and last name is already registered.');
    this.name = 'AdminCreateDuplicateError';
  }
}

/** Read the POSSIBLE_DUPLICATE payload from an admin-create error (see lib/signup-duplicate.ts). */
export function extractAdminCreateDuplicate(error: unknown): AdminCreateDuplicateError | null {
  const response = (error as { response?: { status?: number; data?: unknown } })?.response;
  if (response?.status !== 409) return null;
  const data = response.data as
    | {
        code?: string;
        possibleDuplicate?: Partial<AdminCreatePossibleDuplicate>;
        sameClass?: boolean;
        message?: { code?: string; possibleDuplicate?: Partial<AdminCreatePossibleDuplicate>; sameClass?: boolean };
      }
    | undefined;
  // Nest puts the object body at the top level; tolerate a wrapped { message: {...} } shape too.
  const body = data?.code === 'POSSIBLE_DUPLICATE' ? data : data?.message;
  if (!body || body.code !== 'POSSIBLE_DUPLICATE') return null;
  const match = body.possibleDuplicate;
  if (!match?.firstName || !match?.lastName) return null;
  return new AdminCreateDuplicateError(
    {
      firstName: match.firstName,
      lastName: match.lastName,
      nickname: match.nickname ?? null,
      encounterType: match.encounterType,
      classNumber: match.classNumber,
      communityId: match.communityId,
    },
    body.sameClass === true,
  );
}

export const ADMIN_CREATE_MEMBER_ROLES = ['SUPER_USER', 'ADMINISTRATOR'] as const;

export function canAdminCreateMember(role: string | null | undefined): boolean {
  return !!role && (ADMIN_CREATE_MEMBER_ROLES as readonly string[]).includes(role);
}

export interface UpdateMemberRequest {
  firstName?: string;
  lastName?: string;
  middleName?: string;
  suffix?: string;
  nickname?: string;
  communityId?: string;
  city?: string;
  encounterType?: string;
  classNumber?: string;
  apostolate?: string;
  ministry?: string;
  serviceArea?: string;
  photoUrl?: string;
  gender?: string;
  bloodType?: string | null;
  profession?: string;
  civilStatus?: string;
  dateOfBirth?: string;
  spouseName?: string;
  dateOfMarriage?: string;
  numberOfChildren?: number;
  children?: Array<{ name?: string; gender?: string; dateOfBirth?: string }>;
  dateOfEncounter?: string;
  attendanceStartDate?: string | null;
  ministryStartDate?: string | null;
}

class MembersService {
  async getAll(params?: MemberQueryParams): Promise<MembersResponse> {
    const response = await apiClient.get<ApiResponse<MembersResponse>>('/members', {
      params,
    });
    if (!response.data.success || !response.data.data) {
      throw new Error(response.data.error || 'Failed to fetch members');
    }
    return response.data.data;
  }

  async getById(id: string): Promise<Member> {
    const response = await apiClient.get<ApiResponse<Member>>(`/members/${id}`);
    if (!response.data.success || !response.data.data) {
      throw new Error(response.data.error || 'Failed to fetch member');
    }
    return response.data.data;
  }

  async getByCommunityId(communityId: string): Promise<Member> {
    const response = await apiClient.get<ApiResponse<Member>>(
      `/members/community/${communityId}`,
    );
    if (!response.data.success || !response.data.data) {
      throw new Error(response.data.error || 'Failed to fetch member');
    }
    return response.data.data;
  }

  async getMe(): Promise<Member> {
    const response = await apiClient.get<ApiResponse<Member>>('/members/me');
    if (!response.data.success || !response.data.data) {
      throw new Error(response.data.error || 'Failed to fetch member profile');
    }
    return response.data.data;
  }

  async create(data: CreateMemberRequest): Promise<Member> {
    const response = await apiClient.post<ApiResponse<Member>>('/members', data);
    if (!response.data.success || !response.data.data) {
      throw new Error(response.data.error || 'Failed to create member');
    }
    return response.data.data;
  }

  /**
   * Admin "Add member". Throws AdminCreateDuplicateError on a same-name warning,
   * otherwise an Error with the server's message.
   */
  async adminCreate(data: AdminCreateMemberRequest): Promise<Member> {
    try {
      const response = await apiClient.post<ApiResponse<Member>>('/members/admin-create', data, {
        timeout: MEMBER_SAVE_TIMEOUT_MS,
      });
      if (!response.data.success || !response.data.data) {
        throw new Error(asHumanErrorMessage(response.data.error, 'Failed to add member'));
      }
      return response.data.data;
    } catch (error) {
      const duplicate = extractAdminCreateDuplicate(error);
      if (duplicate) throw duplicate;
      throw new Error(getMemberApiErrorMessage(error, 'Failed to add member'));
    }
  }

  async update(id: string, data: UpdateMemberRequest): Promise<Member> {
    const response = await apiClient.put<ApiResponse<Member>>(`/members/${id}`, data, {
      timeout: memberSaveTimeoutMs(data),
    });
    if (!response.data.success || !response.data.data) {
      throw new Error(response.data.error || 'Failed to update member');
    }
    return response.data.data;
  }

  async updateMe(data: UpdateMemberRequest): Promise<Member> {
    const response = await apiClient.put<ApiResponse<Member>>('/members/me', data, {
      timeout: memberSaveTimeoutMs(data),
    });
    if (!response.data.success || !response.data.data) {
      throw new Error(response.data.error || 'Failed to update member profile');
    }
    return response.data.data;
  }

  async uploadMyPhoto(photoDataUrl: string): Promise<string> {
    try {
      await apiClient.ensureFreshToken();
      const response = await apiClient.post<ApiResponse<{ photoUrl: string }>>(
        '/members/me/photo',
        buildMemberPhotoUploadBody(photoDataUrl),
        { timeout: PHOTO_UPLOAD_TIMEOUT_MS },
      );
      if (!response.data.success || !response.data.data?.photoUrl) {
        throw new Error(asHumanErrorMessage(response.data.error, 'Failed to upload photo'));
      }
      return response.data.data.photoUrl;
    } catch (error) {
      throw new Error(getMemberApiErrorMessage(error, 'Failed to upload photo'));
    }
  }

  async uploadMemberPhoto(memberId: string, photoDataUrl: string): Promise<string> {
    try {
      await apiClient.ensureFreshToken();
      const response = await apiClient.post<ApiResponse<{ photoUrl: string }>>(
        `/members/${memberId}/photo`,
        buildMemberPhotoUploadBody(photoDataUrl),
        { timeout: PHOTO_UPLOAD_TIMEOUT_MS },
      );
      if (!response.data.success || !response.data.data?.photoUrl) {
        throw new Error(asHumanErrorMessage(response.data.error, 'Failed to upload photo'));
      }
      return response.data.data.photoUrl;
    } catch (error) {
      throw new Error(getMemberApiErrorMessage(error, 'Failed to upload photo'));
    }
  }

  /**
   * Staff "Replace photo as-is (already edited)": sends the file untouched (no cropper,
   * no brightness/contrast) as multipart to POST /members/:id/photo-as-is. The server
   * only rotates by EXIF and strips metadata, then updates photoUrl; the verify QR is unchanged.
   */
  async uploadMemberPhotoAsIs(memberId: string, file: Blob, fileName?: string): Promise<AsIsPhotoUploadResult> {
    try {
      await apiClient.ensureFreshToken();
      const form = new FormData();
      const name = fileName || (file instanceof File ? file.name : '') || 'id-photo-as-is';
      form.append('file', file, name);
      const response = await apiClient.post<ApiResponse<AsIsPhotoUploadResult>>(
        `/members/${memberId}/photo-as-is`,
        form,
        { timeout: PHOTO_UPLOAD_TIMEOUT_MS },
      );
      if (!response.data.success || !response.data.data?.photoUrl) {
        throw new Error(asHumanErrorMessage(response.data.error, 'Failed to upload photo'));
      }
      return response.data.data;
    } catch (error) {
      // Multer rejects files over the route limit with 413 before the service runs.
      if ((error as { response?: { status?: number } })?.response?.status === 413) {
        throw new Error(AS_IS_PHOTO_TOO_LARGE_MESSAGE);
      }
      throw new Error(getMemberApiErrorMessage(error, 'Failed to upload photo'));
    }
  }

  async delete(id: string): Promise<void> {
    const response = await apiClient.delete<ApiResponse<unknown>>(`/members/${id}`);
    if (!response.data.success) {
      throw new Error(response.data.error || 'Failed to delete member');
    }
  }

  /** Permanently remove a deactivated member and account. Account must be deactivated first. */
  async deletePermanent(id: string): Promise<void> {
    const response = await apiClient.delete<ApiResponse<unknown>>(`/members/${id}/permanent`);
    if (!response.data.success) {
      throw new Error(response.data.error || 'Failed to permanently remove member');
    }
  }

  /** Deactivate then permanently remove up to 50 members in one transaction. */
  async bulkPermanentDelete(memberIds: string[]): Promise<BulkPermanentDeleteResponse> {
    try {
      const response = await apiClient.post<ApiResponse<BulkPermanentDeleteResponse>>(
        '/members/bulk-permanent-delete',
        { memberIds },
      );
      if (!response.data.success || !response.data.data) {
        throw new Error(
          asHumanErrorMessage(response.data.error, 'Failed to permanently remove selected members'),
        );
      }
      return response.data.data;
    } catch (error) {
      throw new Error(
        getMemberApiErrorMessage(error, 'Failed to permanently remove selected members'),
      );
    }
  }

  async regenerateQRCode(id: string): Promise<{ id: string; communityId: string; qrCodeUrl: string }> {
    const response = await apiClient.post<ApiResponse<{ id: string; communityId: string; qrCodeUrl: string }>>(
      `/members/${id}/qr-code/regenerate`,
    );
    if (!response.data.success || !response.data.data) {
      throw new Error(response.data.error || 'Failed to regenerate QR code');
    }
    return response.data.data;
  }
}

export const membersService = new MembersService();

