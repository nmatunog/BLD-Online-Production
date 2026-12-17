import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { CreateMemberDto } from './dto/create-member.dto';
import { UpdateMemberDto } from './dto/update-member.dto';
import { MemberQueryDto } from './dto/member-query.dto';
import { Prisma, UserRole } from '@prisma/client';
import QRCode from 'qrcode';
import { normalizePhoneNumber, phoneToE164 } from '../common/utils/phone.util';
import { AdminCreateMemberDto } from './dto/admin-create-member.dto';
import { BunnyCDNService } from '../common/services/bunnycdn.service';
import {
  isValidMinistryForApostolate,
  isValidApostolate,
  normalizeApostolate,
  normalizeMinistry,
} from '../common/constants/organization.constants';
import {
  IdPhotoTooSmallError,
  ID_PHOTO_TOO_SMALL_MESSAGE,
} from '../common/utils/id-photo-normalize';
import { prepareStoredIdPhotoResult, warmupIdPhotoWhiteBg } from '../common/utils/id-photo-white-bg';
import {
  AsIsPhotoResult,
  IdPhotoAsIsError,
  ID_PHOTO_AS_IS_UNREADABLE_MESSAGE,
  prepareAsIsIdPhoto,
} from '../common/utils/id-photo-as-is';
import {
  manilaTodayDateString,
  parseManilaDateInput,
  toManilaDateString,
} from '../common/utils/manila-date.helper';
import { planMinistryHistorySync } from './member-ministry-history.helpers';
import { resolveCommunityStartDate } from '../reports/attendance-monitoring.helpers';
import { MAX_BULK_PERMANENT_DELETE } from './dto/bulk-permanent-delete.dto';
import {
  COMMUNITY_ID_FORMAT_MESSAGE,
  communityIdComparisonKey,
  isValidCommunityIdFormat,
  normalizeCityToCode,
  normalizeCommunityId,
} from '../common/utils/city-code.util';

export type BulkPermanentDeleteItemResult = {
  memberId: string;
  communityId: string;
  name: string;
  status: 'deleted';
};

export type BulkPermanentDeleteResult = {
  deletedCount: number;
  communityIds: string[];
  results: BulkPermanentDeleteItemResult[];
};

const BULK_PERMANENT_DELETE_ROLES: UserRole[] = [
  UserRole.SUPER_USER,
  UserRole.ADMINISTRATOR,
];

/** Roles allowed to add members and to activate admin-locked accounts. */
export const ADMIN_ACTIVATION_ROLES: UserRole[] = [
  UserRole.SUPER_USER,
  UserRole.ADMINISTRATOR,
];

export const BULK_PERMANENT_DELETE_TX_MAX_WAIT_MS = 10_000;
export const BULK_PERMANENT_DELETE_TX_TIMEOUT_MS = 30_000;

@Injectable()
export class MembersService implements OnModuleInit {
  private readonly logger = new Logger(MembersService.name);

  constructor(
    private prisma: PrismaService,
    private bunnyCDN: BunnyCDNService,
  ) {}

  onModuleInit() {
    void warmupIdPhotoWhiteBg();
  }

  async create(createMemberDto: CreateMemberDto, userId: string) {
    // Check if user already has a member profile
    const existingMember = await this.prisma.member.findUnique({
      where: { userId },
    });

    if (existingMember) {
      throw new ConflictException('User already has a member profile');
    }

    // Validate apostolate and ministry relationship
    if (createMemberDto.apostolate) {
      if (!isValidApostolate(createMemberDto.apostolate)) {
        throw new BadRequestException(
          `Invalid apostolate: ${createMemberDto.apostolate}. Must be one of the valid BLD Cebu apostolates.`,
        );
      }

      if (createMemberDto.ministry && !isValidMinistryForApostolate(createMemberDto.ministry, createMemberDto.apostolate)) {
        throw new BadRequestException(
          `Ministry "${createMemberDto.ministry}" does not belong to apostolate "${createMemberDto.apostolate}". Please select a valid ministry for this apostolate.`,
        );
      }
    }

    const cityCode = normalizeCityToCode(createMemberDto.city);
    if (!cityCode) {
      throw new BadRequestException('City or location is required.');
    }

    // Generate Community ID (uses 3-letter city code)
    const communityId = await this.generateCommunityId(
      cityCode,
      createMemberDto.encounterType,
      createMemberDto.classNumber,
    );

    // Parse class number
    const classNum = parseInt(createMemberDto.classNumber, 10);
    if (isNaN(classNum) || classNum < 1 || classNum > 999) {
      throw new BadRequestException(
        'Class number must be between 1 and 999',
      );
    }

    // Create member (store 3-letter city code)
    const member = await this.prisma.member.create({
      data: {
        userId,
        firstName: createMemberDto.firstName,
        lastName: createMemberDto.lastName,
        middleName: createMemberDto.middleName || null,
        suffix: createMemberDto.suffix || null,
        nickname: createMemberDto.nickname || null,
        communityId,
        city: cityCode,
        encounterType: createMemberDto.encounterType.toUpperCase(),
        classNumber: classNum,
        apostolate: createMemberDto.apostolate || null,
        ministry: createMemberDto.ministry || null,
        serviceArea: createMemberDto.serviceArea || null,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            phone: true,
            role: true,
            isActive: true,
          },
        },
      },
    });

    // Generate QR code
    const qrCodeUrl = await this.generateQRCode(member.id, communityId);
    await this.prisma.member.update({
      where: { id: member.id },
      data: { qrCodeUrl },
    });

    return {
      ...member,
      qrCodeUrl,
    };
  }

  /**
   * Admin "Add member": creates a NEW User + Member (not attached to the caller).
   * Without a mobile the account gets an ID + QR right away but is login-locked
   * (adminActivationRequired) until an SU/ADMIN adds a mobile in Edit.
   */
  async adminCreate(
    dto: AdminCreateMemberDto,
    actor: { id: string; role: UserRole | string },
  ) {
    const trimOrNull = (v?: string | null) => {
      const t = typeof v === 'string' ? v.trim() : '';
      return t ? t : null;
    };

    const firstName = dto.firstName.trim();
    const lastName = dto.lastName.trim();
    if (!firstName || !lastName) {
      throw new BadRequestException('First name and last name are required.');
    }
    const encounterType = dto.encounterType.trim().toUpperCase();
    const classNum = parseInt(String(dto.classNumber).trim(), 10);
    if (isNaN(classNum) || classNum < 1 || classNum > 999) {
      throw new BadRequestException('Class number must be between 1 and 999');
    }
    const city = normalizeCityToCode(trimOrNull(dto.city) || 'Cebu') || 'CEB';

    const rawApostolate = trimOrNull(dto.apostolate);
    const rawMinistry = trimOrNull(dto.ministry);
    const apostolate = rawApostolate ? normalizeApostolate(rawApostolate) ?? rawApostolate : null;
    const ministry =
      rawMinistry && apostolate ? normalizeMinistry(rawMinistry, apostolate) ?? rawMinistry : rawMinistry;
    if (ministry && !apostolate) {
      throw new BadRequestException('Select an apostolate before choosing a ministry.');
    }
    if (apostolate) {
      if (!isValidApostolate(apostolate)) {
        throw new BadRequestException(
          `Invalid apostolate: ${rawApostolate}. Must be one of the valid BLD Cebu apostolates.`,
        );
      }
      if (ministry && !isValidMinistryForApostolate(ministry, apostolate)) {
        throw new BadRequestException(
          `Ministry "${rawMinistry}" does not belong to apostolate "${apostolate}". Please select a valid ministry for this apostolate.`,
        );
      }
    }

    let phone: string | null = null;
    const rawPhone = trimOrNull(dto.phone);
    if (rawPhone) {
      phone = normalizePhoneNumber(rawPhone);
      if (!phone) {
        throw new BadRequestException('Invalid Philippine mobile number. Use format: 09XXXXXXXXX');
      }
      const variants = [phone];
      const e164 = phoneToE164(phone);
      if (e164) variants.push(e164);
      const phoneOwner = await this.prisma.user.findFirst({
        where: { phone: { in: variants } },
        select: { id: true },
      });
      if (phoneOwner) {
        throw new ConflictException('This mobile number is already registered');
      }
    }

    const rawEmail = trimOrNull(dto.email);
    const email = rawEmail ? rawEmail.toLowerCase() : null;
    if (email) {
      const emailOwner = await this.prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true },
      });
      if (emailOwner) {
        throw new ConflictException('This email is already in use by another account.');
      }
    }

    if (!dto.confirmNotDuplicate) {
      const match = await this.prisma.member.findFirst({
        where: {
          firstName: { equals: firstName, mode: 'insensitive' },
          lastName: { equals: lastName, mode: 'insensitive' },
        },
        select: {
          firstName: true,
          lastName: true,
          nickname: true,
          encounterType: true,
          classNumber: true,
          communityId: true,
        },
      });
      if (match) {
        throw new ConflictException({
          code: 'POSSIBLE_DUPLICATE',
          message: 'A member with this first and last name is already registered.',
          possibleDuplicate: {
            firstName: match.firstName,
            lastName: match.lastName,
            nickname: match.nickname,
            encounterType: match.encounterType,
            classNumber: match.classNumber,
            communityId: match.communityId,
          },
          sameClass:
            match.encounterType.toUpperCase() === encounterType && match.classNumber === classNum,
        });
      }
    }

    const ministryStart = ministry
      ? parseManilaDateInput(trimOrNull(dto.ministryStartDate) ?? '') ??
        parseManilaDateInput(manilaTodayDateString())
      : null;
    if (ministry && !ministryStart) {
      throw new BadRequestException('Ministry start date must be YYYY-MM-DD.');
    }
    const loginLocked = !phone;

    const MAX_ATTEMPTS = 3;
    let created: { memberId: string; communityId: string } | null = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS && !created; attempt++) {
      const communityId = await this.generateCommunityId(city, encounterType, String(classNum));
      try {
        created = await this.prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              email,
              phone,
              passwordHash: null,
              role: UserRole.MEMBER,
              isActive: true,
              adminActivationRequired: loginLocked,
            },
          });
          const member = await tx.member.create({
            data: {
              userId: user.id,
              firstName,
              lastName,
              middleName: trimOrNull(dto.middleName),
              suffix: trimOrNull(dto.suffix),
              nickname: trimOrNull(dto.nickname),
              communityId,
              city,
              encounterType,
              classNumber: classNum,
              gender: trimOrNull(dto.gender),
              civilStatus: trimOrNull(dto.civilStatus),
              apostolate,
              ministry,
            },
          });
          if (ministry && ministryStart) {
            await tx.memberMinistryHistory.create({
              data: { memberId: member.id, ministry, startDate: ministryStart, endDate: null },
            });
          }
          return { memberId: member.id, communityId: member.communityId };
        });
      } catch (e: unknown) {
        if (e instanceof HttpException) throw e;
        const prismaError = e as { code?: string; meta?: { target?: string[] | string } };
        if (prismaError?.code === 'P2002') {
          const target = prismaError.meta?.target ?? [];
          const has = (field: string) =>
            Array.isArray(target) ? target.includes(field) : String(target).includes(field);
          if (has('communityId')) {
            this.logger.warn(
              `admin-create communityId collision on ${communityId} (attempt ${attempt}/${MAX_ATTEMPTS})`,
            );
            continue;
          }
          if (has('email')) {
            throw new ConflictException('This email is already in use by another account.');
          }
          if (has('phone')) {
            throw new ConflictException('This mobile number is already registered');
          }
        }
        this.logger.warn(
          `admin-create failed: ${e instanceof Error ? e.message : String(e)}`,
        );
        throw new BadRequestException(
          'Could not add the member. Please check the entries and try again.',
        );
      }
    }
    if (!created) {
      throw new ConflictException(
        'Could not assign a unique Community ID. Please try again.',
      );
    }

    try {
      await this.regenerateQRCode(created.memberId);
    } catch (error) {
      this.logger.warn(
        `admin-create QR generation failed for ${created.communityId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    this.logger.log(
      `admin-create member=${created.memberId} communityId=${created.communityId} by=${actor.id} loginLocked=${loginLocked}`,
    );

    return this.prisma.member.findUniqueOrThrow({
      where: { id: created.memberId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            phone: true,
            role: true,
            isActive: true,
            adminActivationRequired: true,
          },
        },
        ministryHistory: { orderBy: { startDate: 'asc' } },
      },
    });
  }

  async findAll(
    query: MemberQueryDto,
    currentUser?: {
      role: string;
      ministry?: string;
      shepherdEncounterType?: string;
      shepherdClassNumber?: number;
    },
  ) {
    const {
      search,
      firstName,
      lastName,
      city,
      encounterType,
      ministry,
      apostolate,
      sortBy,
      sortOrder,
      page = 1,
      limit = 50,
    } = query;

    const skip = (page - 1) * limit;

    // Build where clause
    const where: Prisma.MemberWhereInput = {};

    if (firstName?.trim()) {
      where.firstName = { contains: firstName.trim(), mode: 'insensitive' };
    }

    if (lastName?.trim()) {
      where.lastName = { contains: lastName.trim(), mode: 'insensitive' };
    }

    if (search && !firstName?.trim() && !lastName?.trim()) {
      where.OR = [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { nickname: { contains: search, mode: 'insensitive' } },
        { communityId: { contains: search.toUpperCase(), mode: 'insensitive' } },
      ];
    }

    if (city) {
      where.city = { equals: city.toUpperCase(), mode: 'insensitive' };
    }

    if (encounterType) {
      where.encounterType = {
        equals: encounterType.toUpperCase(),
        mode: 'insensitive',
      };
    }

    // Filter by class number if provided (for CLASS_SHEPHERD)
    if (query.classNumber) {
      const classNum = parseInt(query.classNumber, 10);
      if (!isNaN(classNum)) {
        where.classNumber = classNum;
      }
    }

    if (ministry) {
      where.ministry = { contains: ministry, mode: 'insensitive' };
    }

    if (apostolate) {
      where.apostolate = { contains: apostolate, mode: 'insensitive' };
    }

    if (query.role || query.isActive !== undefined) {
      where.user = {};
      if (query.role) (where.user as Prisma.UserWhereInput).role = query.role as UserRole;
      if (query.isActive !== undefined) (where.user as Prisma.UserWhereInput).isActive = query.isActive;
    }

    // Auto-filter by encounter class for CLASS_SHEPHERD
    // Note: Class Shepherds shepherd a DIFFERENT class than their own
    // e.g., A person from ME Class 18 can be assigned to shepherd ME Class 101
    // The shepherdEncounterType and shepherdClassNumber store the class they shepherd, NOT their own class
    if (currentUser?.role === 'CLASS_SHEPHERD' && currentUser.shepherdEncounterType && currentUser.shepherdClassNumber) {
      where.encounterType = {
        equals: currentUser.shepherdEncounterType.toUpperCase(),
        mode: 'insensitive',
      };
      where.classNumber = currentUser.shepherdClassNumber;
    }

    // Build orderBy
    let orderBy: Prisma.MemberOrderByWithRelationInput | Prisma.MemberOrderByWithRelationInput[] = {};
    switch (sortBy) {
      case 'name':
        orderBy = [
          { lastName: sortOrder || 'asc' },
          { firstName: sortOrder || 'asc' },
        ];
        break;
      case 'communityId':
        orderBy = { communityId: sortOrder || 'asc' };
        break;
      case 'city':
        orderBy = { city: sortOrder || 'asc' };
        break;
      case 'encounterType':
        orderBy = { encounterType: sortOrder || 'asc' };
        break;
      case 'createdAt':
        orderBy = { createdAt: sortOrder || 'desc' };
        break;
      default:
        orderBy = [
          { lastName: 'asc' },
          { firstName: 'asc' },
        ];
    }

    // Execute query
    const [members, total] = await Promise.all([
      this.prisma.member.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              email: true,
              phone: true,
              role: true,
              isActive: true,
              adminActivationRequired: true,
              shepherdEncounterType: true,
              shepherdClassNumber: true,
              ministry: true,
            },
          },
          ministryHistory: {
            orderBy: { startDate: 'asc' },
          },
        },
        orderBy: orderBy,
        skip,
        take: limit,
      }),
      this.prisma.member.count({ where }),
    ]);

    return {
      data: members,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: string) {
    const member = await this.prisma.member.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            phone: true,
            role: true,
            isActive: true,
            adminActivationRequired: true,
          },
        },
        ministryHistory: {
          orderBy: { startDate: 'asc' },
        },
        attendances: {
          take: 10,
          orderBy: { checkInTime: 'desc' },
          include: {
            event: {
              select: {
                id: true,
                title: true,
                startDate: true,
                endDate: true,
              },
            },
          },
        },
        registrations: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          include: {
            event: {
              select: {
                id: true,
                title: true,
                startDate: true,
              },
            },
          },
        },
      },
    });

    if (!member) {
      throw new NotFoundException(`Member with ID "${id}" not found`);
    }

    return member;
  }

  async findByCommunityId(communityId: string) {
    const member = await this.prisma.member.findUnique({
      where: { communityId: communityId.toUpperCase() },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            phone: true,
            role: true,
            isActive: true,
            adminActivationRequired: true,
          },
        },
      },
    });

    if (!member) {
      throw new NotFoundException(
        `Member with Community ID "${communityId}" not found`,
      );
    }

    // Backfill missing QR code for existing members
    if (!member.qrCodeUrl) {
      try {
        const qrCodeUrl = await this.generateQRCode(member.id, member.communityId);
        await this.prisma.member.update({
          where: { id: member.id },
          data: { qrCodeUrl },
        });
        member.qrCodeUrl = qrCodeUrl;
      } catch (error) {
        console.warn(`Failed to generate QR code for ${member.communityId}:`, error);
      }
    }

    // Lazy backfill: migrate data:image/ qrCodeUrl to BunnyCDN when configured
    if (this.bunnyCDN.isConfigured() && member.qrCodeUrl?.startsWith('data:image/')) {
      try {
        const qrCodeUrl = await this.generateQRCode(member.id, member.communityId);
        await this.prisma.member.update({
          where: { id: member.id },
          data: { qrCodeUrl },
        });
        member.qrCodeUrl = qrCodeUrl;
        this.logger.log(`Migrated QR code to CDN for ${member.communityId}`);
      } catch (error) {
        this.logger.warn(
          `Failed to backfill QR code to CDN for ${member.communityId}:`,
          error,
        );
      }
    }

    // Lazy backfill: migrate data:image/ photoUrl to BunnyCDN when configured
    if (this.bunnyCDN.isConfigured() && member.photoUrl?.startsWith('data:image/')) {
      try {
        const cdnUrl = await this.bunnyCDN.uploadMemberPhoto(
          member.photoUrl,
          member.communityId,
          'image/jpeg',
        );
        await this.prisma.member.update({
          where: { id: member.id },
          data: { photoUrl: cdnUrl },
        });
        member.photoUrl = cdnUrl;
        this.logger.log(`Migrated photo to CDN for ${member.communityId}`);
      } catch (error) {
        this.logger.warn(
          `Failed to backfill photo to CDN for ${member.communityId}:`,
          error,
        );
      }
    }

    // Soft-fix: rewrite photoUrl/qrCodeUrl missing https:// scheme
    const updates: { photoUrl?: string; qrCodeUrl?: string } = {};
    if (member.photoUrl && !member.photoUrl.startsWith('data:') && !member.photoUrl.startsWith('http://') && !member.photoUrl.startsWith('https://')) {
      if (/^[\w.-]+\.[\w.-]+\//.test(member.photoUrl) || member.photoUrl.includes('.b-cdn.net/')) {
        updates.photoUrl = `https://${member.photoUrl}`;
        member.photoUrl = updates.photoUrl;
      }
    }
    if (member.qrCodeUrl && !member.qrCodeUrl.startsWith('data:') && !member.qrCodeUrl.startsWith('http://') && !member.qrCodeUrl.startsWith('https://')) {
      if (/^[\w.-]+\.[\w.-]+\//.test(member.qrCodeUrl) || member.qrCodeUrl.includes('.b-cdn.net/')) {
        updates.qrCodeUrl = `https://${member.qrCodeUrl}`;
        member.qrCodeUrl = updates.qrCodeUrl;
      }
    }
    if (Object.keys(updates).length > 0) {
      try {
        await this.prisma.member.update({
          where: { id: member.id },
          data: updates,
        });
        this.logger.log(`Fixed scheme-less URLs for ${member.communityId}`);
      } catch (error) {
        this.logger.warn(`Failed to fix URLs for ${member.communityId}:`, error);
      }
    }

    return member;
  }

  async findMe(userId: string) {
    const member = await this.prisma.member.findUnique({
      where: { userId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            phone: true,
            role: true,
            isActive: true,
            adminActivationRequired: true,
          },
        },
      },
    });

    if (!member) {
      throw new NotFoundException('Member profile not found');
    }

    return member;
  }

  async update(
    id: string,
    updateMemberDto: UpdateMemberDto,
    options?: {
      allowCommunityId?: boolean;
      allowAttendanceAdminFields?: boolean;
      /** Caller role; required to activate an admin-locked account by adding a mobile. */
      actorRole?: UserRole | string;
    },
  ) {
    const member = await this.findOne(id); // Verify member exists

    // Normalize apostolate/ministry to canonical form (case-insensitive, trim) so production always matches
    const rawApostolate = updateMemberDto.apostolate !== undefined ? updateMemberDto.apostolate : member.apostolate;
    const rawMinistry = updateMemberDto.ministry !== undefined ? updateMemberDto.ministry : member.ministry;
    const apostolate = rawApostolate ? normalizeApostolate(rawApostolate) ?? rawApostolate : null;
    const ministry = rawMinistry && apostolate ? normalizeMinistry(rawMinistry, apostolate) ?? rawMinistry : rawMinistry ?? null;

    if (apostolate) {
      if (!isValidApostolate(apostolate)) {
        throw new BadRequestException(
          `Invalid apostolate: ${rawApostolate}. Must be one of the valid BLD Cebu apostolates.`,
        );
      }

      if (ministry && !isValidMinistryForApostolate(ministry, apostolate)) {
        throw new BadRequestException(
          `Ministry "${rawMinistry}" does not belong to apostolate "${apostolate}". Please select a valid ministry for this apostolate.`,
        );
      }
    }

    const updateData: Prisma.MemberUpdateInput = {};
    const userUpdateData: Prisma.UserUpdateInput = {};

    // Update member fields
    if (updateMemberDto.firstName !== undefined) {
      updateData.firstName = updateMemberDto.firstName;
    }
    if (updateMemberDto.lastName !== undefined) {
      updateData.lastName = updateMemberDto.lastName;
    }
    if (updateMemberDto.middleName !== undefined) {
      updateData.middleName = updateMemberDto.middleName || null;
    }
    if (updateMemberDto.suffix !== undefined) {
      updateData.suffix = updateMemberDto.suffix || null;
    }
    if (updateMemberDto.nickname !== undefined) {
      updateData.nickname = updateMemberDto.nickname || null;
    }
    if (options?.allowCommunityId && updateMemberDto.communityId !== undefined) {
      const nextId =
        updateMemberDto.communityId != null ? normalizeCommunityId(String(updateMemberDto.communityId)) : '';
      // Edit Member re-sends the current ID on every Super User save. An unchanged ID (even a
      // legacy one that fails the format, e.g. BLD-ME4001) must not block saving other fields,
      // and is left exactly as stored.
      const unchanged = nextId !== '' && nextId === normalizeCommunityId(member.communityId);
      if (nextId && !unchanged) {
        if (!isValidCommunityIdFormat(nextId)) {
          throw new BadRequestException(COMMUNITY_ID_FORMAT_MESSAGE);
        }
        const nextKey = communityIdComparisonKey(nextId);
        // Exact (case-insensitive) match, plus legacy rows stored with spaces ("CEB-SPE 1101").
        const candidates = await this.prisma.member.findMany({
          where: {
            id: { not: id },
            OR: [
              { communityId: { equals: nextId, mode: 'insensitive' } },
              { communityId: { contains: ' ' } },
            ],
          },
          select: { id: true, communityId: true },
        });
        if (candidates.some((other) => communityIdComparisonKey(other.communityId) === nextKey)) {
          throw new BadRequestException(
            `Community ID "${nextId}" is already in use by another member.`,
          );
        }
        updateData.communityId = nextId;
      }
    }
    if (updateMemberDto.city !== undefined) {
      const cityVal = updateMemberDto.city != null ? String(updateMemberDto.city).trim() : '';
      updateData.city = cityVal ? normalizeCityToCode(cityVal) : member.city;
    }
    if (updateMemberDto.encounterType !== undefined) {
      const etVal = updateMemberDto.encounterType != null ? String(updateMemberDto.encounterType).trim() : '';
      updateData.encounterType = etVal ? etVal.toUpperCase() : member.encounterType;
    }
    if (updateMemberDto.classNumber !== undefined && updateMemberDto.classNumber !== '') {
      const raw = String(updateMemberDto.classNumber).trim();
      const classNum = raw ? parseInt(raw, 10) : NaN;
      if (isNaN(classNum) || classNum < 1 || classNum > 999) {
        throw new BadRequestException(
          'Class number must be between 1 and 999',
        );
      }
      updateData.classNumber = classNum;
    }
    if (updateMemberDto.apostolate !== undefined) {
      updateData.apostolate = apostolate ?? (updateMemberDto.apostolate || null);
    }
    if (updateMemberDto.ministry !== undefined) {
      updateData.ministry = ministry ?? (updateMemberDto.ministry || null);
    }
    if (updateMemberDto.serviceArea !== undefined) {
      updateData.serviceArea = updateMemberDto.serviceArea || null;
    }
    let pendingPhotoDataUrl: string | null = null;
    if (updateMemberDto.photoUrl !== undefined) {
      if (updateMemberDto.photoUrl && updateMemberDto.photoUrl.startsWith('data:image/')) {
        pendingPhotoDataUrl = updateMemberDto.photoUrl;
      } else {
        updateData.photoUrl = updateMemberDto.photoUrl || null;
      }
    }
    if (updateMemberDto.gender !== undefined) {
      updateData.gender = updateMemberDto.gender ? String(updateMemberDto.gender).trim() || null : null;
    }
    if (updateMemberDto.bloodType !== undefined) {
      updateData.bloodType = updateMemberDto.bloodType ? String(updateMemberDto.bloodType).trim() || null : null;
    }
    if (updateMemberDto.profession !== undefined) {
      updateData.profession = updateMemberDto.profession ? String(updateMemberDto.profession).trim() || null : null;
    }
    if (updateMemberDto.civilStatus !== undefined) {
      updateData.civilStatus = updateMemberDto.civilStatus ? String(updateMemberDto.civilStatus).trim() || null : null;
    }
    if (updateMemberDto.dateOfBirth !== undefined) {
      updateData.dateOfBirth = updateMemberDto.dateOfBirth ? String(updateMemberDto.dateOfBirth).trim() || null : null;
    }
    if (updateMemberDto.spouseName !== undefined) {
      updateData.spouseName = updateMemberDto.spouseName ? String(updateMemberDto.spouseName).trim() || null : null;
    }
    if (updateMemberDto.dateOfMarriage !== undefined) {
      updateData.dateOfMarriage = updateMemberDto.dateOfMarriage ? String(updateMemberDto.dateOfMarriage).trim() || null : null;
    }
    if (updateMemberDto.numberOfChildren !== undefined) {
      const n = Number(updateMemberDto.numberOfChildren);
      updateData.numberOfChildren = Number.isInteger(n) && n >= 0 ? n : null;
    }
    if (updateMemberDto.children !== undefined) {
      updateData.children = Array.isArray(updateMemberDto.children) ? updateMemberDto.children : Prisma.JsonNull;
    }
    if (updateMemberDto.dateOfEncounter !== undefined) {
      updateData.dateOfEncounter = updateMemberDto.dateOfEncounter ? String(updateMemberDto.dateOfEncounter).trim() || null : null;
    }
    if (options?.allowAttendanceAdminFields && updateMemberDto.attendanceStartDate !== undefined) {
      const raw = updateMemberDto.attendanceStartDate
        ? String(updateMemberDto.attendanceStartDate).trim()
        : '';
      if (!raw) {
        updateData.attendanceStartDate = null;
      } else {
        const parsed = parseManilaDateInput(raw);
        if (!parsed) {
          throw new BadRequestException('Attendance start date must be YYYY-MM-DD.');
        }
        updateData.attendanceStartDate = parsed;
      }
    }

    // Update user fields (email and phone); normalize email to lowercase for consistent uniqueness
    if (updateMemberDto.email !== undefined) {
      const raw = updateMemberDto.email ? String(updateMemberDto.email).trim() : '';
      userUpdateData.email = raw ? raw.toLowerCase() : null;
    }
    if (updateMemberDto.phone !== undefined) {
      // Normalize phone number if provided
      userUpdateData.phone = updateMemberDto.phone 
        ? normalizePhoneNumber(updateMemberDto.phone) 
        : null;
    }

    // Admin-locked account (added without a mobile): adding a mobile activates login,
    // and only an SU/ADMIN may do that.
    const targetUser = member.user as { adminActivationRequired?: boolean } | null;
    if (
      targetUser?.adminActivationRequired === true &&
      typeof updateMemberDto.phone === 'string' &&
      updateMemberDto.phone.trim() !== ''
    ) {
      if (!userUpdateData.phone) {
        throw new BadRequestException('Invalid Philippine mobile number. Use format: 09XXXXXXXXX');
      }
      if (!ADMIN_ACTIVATION_ROLES.includes(options?.actorRole as UserRole)) {
        throw new ForbiddenException(
          'Only an administrator can activate this account by adding a mobile number.',
        );
      }
      userUpdateData.adminActivationRequired = false;
    }

    // Update both member and user in a transaction
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        // If taking over email/phone from an inactive account, clear it from the inactive user first
        const newEmail = userUpdateData.email != null ? String(userUpdateData.email).trim() : '';
        if (newEmail) {
          // Match inactive users by email (case-insensitive) so we clear regardless of casing
          const inactiveWithEmail = await tx.user.findMany({
            where: {
              id: { not: member.userId },
              isActive: false,
              email: { not: null },
            },
            select: { id: true, email: true },
          });
          const toClear = inactiveWithEmail.filter(
            (u) => u.email && u.email.toLowerCase() === newEmail.toLowerCase(),
          );
          for (const u of toClear) {
            await tx.user.update({ where: { id: u.id }, data: { email: null } });
          }
        }
        const newPhone = userUpdateData.phone != null ? String(userUpdateData.phone).trim() : '';
        if (newPhone) {
          await tx.user.updateMany({
            where: {
              phone: newPhone,
              id: { not: member.userId },
              isActive: false,
            },
            data: { phone: null },
          });
        }

        // Update user if there are user fields to update
        if (Object.keys(userUpdateData).length > 0) {
          await tx.user.update({
            where: { id: member.userId },
            data: userUpdateData,
          });
        }

        const userInclude = {
          select: {
            id: true,
            email: true,
            phone: true,
            role: true,
            isActive: true,
            adminActivationRequired: true,
            shepherdEncounterType: true,
            shepherdClassNumber: true,
            ministry: true,
          },
        };

        const updated = await tx.member.update({
          where: { id },
          data: updateData,
          include: { user: userInclude },
        });

        const nextMinistry =
          updateMemberDto.ministry !== undefined
            ? (ministry ?? (updateMemberDto.ministry || null))
            : member.ministry;
        const adminStart =
          options?.allowAttendanceAdminFields && updateMemberDto.ministryStartDate
            ? String(updateMemberDto.ministryStartDate).trim()
            : '';
        const earliest = await tx.attendance.findFirst({
          where: { memberId: id },
          orderBy: { checkInTime: 'asc' },
          select: { checkInTime: true },
        });
        const communityStart = resolveCommunityStartDate({
          attendanceStartDate: updated.attendanceStartDate,
          earliestCheckIn: earliest?.checkInTime ?? null,
          createdAt: updated.createdAt,
        });
        const existingHistory = await tx.memberMinistryHistory.findMany({
          where: { memberId: id },
          orderBy: { startDate: 'asc' },
        });
        const plan = planMinistryHistorySync({
          existing: existingHistory.map((row) => ({
            id: row.id,
            ministry: row.ministry,
            startDate: toManilaDateString(row.startDate),
            endDate: row.endDate ? toManilaDateString(row.endDate) : null,
          })),
          previousMinistry: member.ministry,
          nextMinistry,
          requestedStart: adminStart || null,
          communityStart,
          today: manilaTodayDateString(),
        });
        for (const row of plan.update) {
          const data: { ministry?: string; startDate?: Date; endDate?: Date | null } = {};
          if (row.ministry) data.ministry = row.ministry;
          if (row.startDate) {
            const startDate = parseManilaDateInput(row.startDate);
            if (startDate) data.startDate = startDate;
          }
          if (row.endDate !== undefined) {
            data.endDate = row.endDate ? parseManilaDateInput(row.endDate) : null;
          }
          await tx.memberMinistryHistory.update({
            where: { id: row.id },
            data,
          });
        }
        for (const row of plan.create) {
          const startDate = parseManilaDateInput(row.startDate);
          if (!startDate) {
            throw new BadRequestException('Ministry start date must be YYYY-MM-DD.');
          }
          await tx.memberMinistryHistory.create({
            data: {
              memberId: id,
              ministry: row.ministry,
              startDate,
              endDate: row.endDate ? parseManilaDateInput(row.endDate) : null,
            },
          });
        }

        return tx.member.findUniqueOrThrow({
          where: { id },
          include: {
            user: userInclude,
            ministryHistory: { orderBy: { startDate: 'asc' } },
          },
        });
      });
      if (pendingPhotoDataUrl) {
        const saved = await this.savePhoto(id, pendingPhotoDataUrl);
        return { ...updated, photoUrl: saved.photoUrl };
      }
      return updated;
    } catch (e: unknown) {
      if (e instanceof BadRequestException || e instanceof ConflictException || e instanceof ForbiddenException) {
        throw e;
      }
      // Never leak 500: convert all errors to HTTP exceptions with a safe message
      const prismaError = e as { code?: string; meta?: { target?: string[] }; message?: string };
      if (prismaError?.code === 'P2002' && prismaError?.meta?.target) {
        const target = prismaError.meta.target as string[];
        if (target?.includes('email')) {
          throw new ConflictException('This email is already in use by another account.');
        }
        if (target?.includes('phone')) {
          throw new ConflictException('This phone number is already in use by another account.');
        }
        if (target?.includes('communityId')) {
          throw new BadRequestException('This Community ID is already in use by another member.');
        }
      }
      // Any other Prisma or runtime error → 400 with safe message (never 500)
      throw new BadRequestException(
        'Profile update failed. Please check your entries (apostolate, ministry, class number) and try again.',
      );
    }
  }

  async remove(id: string, currentUserId?: string) {
    const member = await this.findOne(id);

    if (currentUserId && member.userId === currentUserId) {
      throw new ForbiddenException('You cannot deactivate your own account.');
    }

    // Soft delete by deactivating the user
    await this.prisma.user.update({
      where: { id: member.userId },
      data: { isActive: false },
    });

    return { message: 'Member deactivated successfully' };
  }

  /**
   * Permanently delete a member and their user account. Only allowed when the account is already deactivated.
   */
  async permanentDelete(id: string, currentUserId?: string) {
    const member = await this.findOne(id);

    if (currentUserId && member.userId === currentUserId) {
      throw new ForbiddenException('You cannot permanently delete your own account.');
    }

    const user = member.user as { isActive?: boolean } | undefined;
    if (user?.isActive !== false) {
      throw new BadRequestException(
        'Account must be deactivated before it can be permanently removed. Deactivate the member first, then remove permanently.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await this.deleteMemberAndUserAccount(tx, id, member.userId);
    });

    return { message: 'Member and account permanently removed.' };
  }

  /**
   * Deactivate then permanently delete many members in one transaction.
   * Any failure (missing id, self, SUPER_USER) rolls the entire batch back.
   */
  async bulkPermanentDelete(
    memberIds: string[],
    currentUser: { id: string; role: UserRole | string },
  ): Promise<BulkPermanentDeleteResult> {
    if (
      !BULK_PERMANENT_DELETE_ROLES.includes(currentUser.role as UserRole)
    ) {
      throw new ForbiddenException(
        'Only Super Users and Administrators can permanently delete members in bulk.',
      );
    }

    const uniqueIds = [...new Set(memberIds.map((id) => id.trim()).filter(Boolean))];
    if (uniqueIds.length === 0) {
      throw new BadRequestException('At least one member id is required.');
    }
    if (uniqueIds.length > MAX_BULK_PERMANENT_DELETE) {
      throw new BadRequestException(
        `You can permanently delete at most ${MAX_BULK_PERMANENT_DELETE} members at a time.`,
      );
    }

    const results = await this.prisma.$transaction(
      async (tx) => {
        const batch: BulkPermanentDeleteItemResult[] = [];

        for (const id of uniqueIds) {
          const member = await tx.member.findUnique({
            where: { id },
            include: {
              user: {
                select: {
                  id: true,
                  role: true,
                  isActive: true,
                },
              },
            },
          });

          if (!member) {
            throw new NotFoundException(`Member with ID "${id}" not found`);
          }

          if (member.userId === currentUser.id) {
            throw new ForbiddenException('You cannot permanently delete your own account.');
          }

          if (member.user?.role === UserRole.SUPER_USER) {
            throw new ForbiddenException('SUPER_USER accounts cannot be permanently deleted.');
          }

          await tx.user.update({
            where: { id: member.userId },
            data: { isActive: false },
          });
          await this.deleteMemberAndUserAccount(tx, member.id, member.userId);

          const name = [member.firstName, member.lastName].filter(Boolean).join(' ').trim();
          batch.push({
            memberId: member.id,
            communityId: member.communityId,
            name,
            status: 'deleted',
          });
        }

        return batch;
      },
      {
        maxWait: BULK_PERMANENT_DELETE_TX_MAX_WAIT_MS,
        timeout: BULK_PERMANENT_DELETE_TX_TIMEOUT_MS,
      },
    );

    const communityIds = results.map((row) => row.communityId);
    this.logger.log(
      `AUDIT bulk-permanent-delete admin=${currentUser.id} deletedCommunityIds=${communityIds.join(',')}`,
    );

    return {
      deletedCount: results.length,
      communityIds,
      results,
    };
  }

  /**
   * Shared cascade: delete member first (Attendance / cards / ministry history cascade;
   * EventRegistration.memberId and EventCandidate.memberId set null), then user
   * (Session, EventClassShepherd cascade).
   */
  private async deleteMemberAndUserAccount(
    tx: Prisma.TransactionClient,
    memberId: string,
    userId: string,
  ): Promise<void> {
    await tx.member.delete({ where: { id: memberId } });
    await tx.user.delete({ where: { id: userId } });
  }

  async regenerateQRCode(id: string) {
    const member = await this.findOne(id);
    const qrCodeUrl = await this.generateQRCode(member.id, member.communityId);

    return this.prisma.member.update({
      where: { id },
      data: { qrCodeUrl },
      select: {
        id: true,
        communityId: true,
        qrCodeUrl: true,
      },
    });
  }

  private async generateCommunityId(
    city: string,
    encounterType: string,
    classNumber: string,
  ): Promise<string> {
    const cityCode = city.substring(0, 3).toUpperCase();
    const encounterCode = encounterType.toUpperCase();
    const parsedClassNumber = parseInt(classNumber, 10);

    if (isNaN(parsedClassNumber) || parsedClassNumber < 1 || parsedClassNumber > 999) {
      throw new BadRequestException(
        'Class number must be a numeric value between 1 and 999.',
      );
    }

    // Try to get existing counter
    let counter = await this.prisma.communityIdCounter.findUnique({
      where: {
        cityCode_encounterCode_classNumber: {
          cityCode,
          encounterCode,
          classNumber: parsedClassNumber,
        },
      },
    });
    
    if (!counter) {
      // First time for this class: seed from existing members' max sequence
      const existingMembers = await this.prisma.member.findMany({
        where: {
          city: cityCode,
          encounterType: encounterCode,
          classNumber: parsedClassNumber,
        },
        select: { communityId: true },
      });
      
      let maxSequence = 0;
      if (existingMembers.length > 0) {
        const sequences = existingMembers
          .map((m) => {
            const match = m.communityId.match(/\d{2}$/);
            return match ? parseInt(match[0], 10) : 0;
          })
          .filter((seq) => seq > 0);
        if (sequences.length > 0) {
          maxSequence = Math.max(...sequences);
        }
      }
      
      // Create counter seeded with max+1, or 1 if no members exist
      try {
        counter = await this.prisma.communityIdCounter.create({
          data: {
            cityCode,
            encounterCode,
            classNumber: parsedClassNumber,
            nextSequence: maxSequence + 1,
          },
        });
      } catch (error) {
        // Race: another request created it first, fetch and use it
        counter = await this.prisma.communityIdCounter.findUniqueOrThrow({
          where: {
            cityCode_encounterCode_classNumber: {
              cityCode,
              encounterCode,
              classNumber: parsedClassNumber,
            },
          },
        });
      }
    }
    
    // Atomically increment and get next sequence
    const updated = await this.prisma.communityIdCounter.update({
      where: {
        cityCode_encounterCode_classNumber: {
          cityCode,
          encounterCode,
          classNumber: parsedClassNumber,
        },
      },
      data: {
        nextSequence: { increment: 1 },
      },
    });
    
    const nextSequence = updated.nextSequence - 1;

    if (nextSequence > 99) {
      throw new ConflictException(
        `Maximum members (99) reached for class ${classNumber} in ${cityCode}-${encounterCode}.`,
      );
    }

    const formattedClassNumber = String(parsedClassNumber).padStart(2, '0');
    const formattedSequence = String(nextSequence).padStart(2, '0');

    return `${cityCode}-${encounterCode}${formattedClassNumber}${formattedSequence}`;
  }

  private async generateQRCode(
    memberId: string,
    communityId: string,
  ): Promise<string> {
    try {
      // Generate QR code with plain Community ID string (e.g., "CEB-ME1002")
      // This matches the format expected by the check-in scanner
      // The scanner calls qrUtils.extractMemberData() which accepts plain Community ID strings
      const qrCodeDataUrl = await QRCode.toDataURL(communityId, {
        errorCorrectionLevel: 'M',
        type: 'image/png',
        width: 300,
        margin: 1,
      });

      // Upload to BunnyCDN if configured, otherwise use data URL
      if (this.bunnyCDN.isConfigured()) {
        try {
          return await this.bunnyCDN.uploadQRCode(
            qrCodeDataUrl,
            'member',
            memberId,
          );
        } catch (error) {
          // Fallback to data URL if BunnyCDN upload fails
          console.warn('BunnyCDN upload failed, using data URL:', error);
          return qrCodeDataUrl;
        }
      }

      // Return data URL if BunnyCDN is not configured
      return qrCodeDataUrl;
    } catch (error) {
      throw new BadRequestException('Failed to generate QR code');
    }
  }

  /**
   * Store an ID photo. White-BG cleanup (fail-open), then 1:1 cover crop,
   * 600×600 JPEG ~q82, then BunnyCDN (or a data URL fallback).
   */
  async savePhoto(
    memberId: string,
    file: { buffer: Buffer; mimetype?: string } | string,
  ): Promise<{ photoUrl: string }> {
    const member = await this.findOne(memberId);

    let buffer: Buffer;
    let contentType = 'image/jpeg';

    if (typeof file === 'string') {
      if (!file.startsWith('data:image/')) {
        throw new BadRequestException('Photo must be an image data URL');
      }
      const match = file.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) {
        throw new BadRequestException('Invalid photo data URL');
      }
      contentType = match[1];
      buffer = Buffer.from(match[2], 'base64');
    } else {
      buffer = file.buffer;
      contentType = file.mimetype || 'image/jpeg';
    }

    if (!buffer?.length) {
      throw new BadRequestException('Photo file is empty');
    }
    if (buffer.length > 2.5 * 1024 * 1024) {
      throw new BadRequestException('Photo is too large (max 2.5 MB after processing)');
    }
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(contentType)) {
      throw new BadRequestException('Photo must be JPEG, PNG, or WebP');
    }

    let normalized: Buffer;
    try {
      const prepared = await prepareStoredIdPhotoResult(buffer);
      normalized = prepared.buffer;
      this.logger.log(
        `ID photo upload member=${memberId} whiteBgApplied=${prepared.whiteBgApplied} bytes=${normalized.length}`,
      );
    } catch (error) {
      if (error instanceof IdPhotoTooSmallError) {
        throw new BadRequestException(ID_PHOTO_TOO_SMALL_MESSAGE);
      }
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Could not process photo',
      );
    }

    return this.storeMemberPhoto(memberId, member.communityId, normalized, 'image/jpeg');
  }

  /**
   * Staff "replace photo as-is" for an already-edited ID photo: no crop, resize,
   * brightness/contrast or background removal (see prepareAsIsIdPhoto).
   * Like savePhoto it writes ONLY Member.photoUrl: the printed verify QR (MemberCard
   * token), qrCodeUrl and communityId are untouched, and no card is issued or revoked.
   */
  async savePhotoAsIs(
    memberId: string,
    file: { buffer: Buffer; mimetype?: string },
  ): Promise<{ photoUrl: string; width: number; height: number }> {
    const member = await this.findOne(memberId);

    let prepared: AsIsPhotoResult;
    try {
      prepared = await prepareAsIsIdPhoto(file?.buffer);
    } catch (error) {
      if (error instanceof IdPhotoAsIsError) {
        throw new BadRequestException(error.message);
      }
      throw new BadRequestException(ID_PHOTO_AS_IS_UNREADABLE_MESSAGE);
    }

    this.logger.log(
      `ID photo as-is upload member=${memberId} bytes=${prepared.buffer.length} type=${prepared.contentType} source=${prepared.sourceFormat} size=${prepared.width}x${prepared.height} reencoded=${prepared.reencoded}`,
    );

    const { photoUrl } = await this.storeMemberPhoto(
      memberId,
      member.communityId,
      prepared.buffer,
      prepared.contentType,
    );
    return { photoUrl, width: prepared.width, height: prepared.height };
  }

  /** Upload to BunnyCDN (timestamped key) or fall back to a data URL, then write photoUrl only. */
  private async storeMemberPhoto(
    memberId: string,
    communityId: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<{ photoUrl: string }> {
    let photoUrl: string;
    if (this.bunnyCDN.isConfigured()) {
      try {
        photoUrl = await this.bunnyCDN.uploadMemberPhoto(buffer, communityId, contentType);
      } catch (error) {
        console.warn('BunnyCDN photo upload failed, storing data URL:', error);
        photoUrl = `data:${contentType};base64,${buffer.toString('base64')}`;
      }
    } else {
      photoUrl = `data:${contentType};base64,${buffer.toString('base64')}`;
    }

    await this.prisma.member.update({
      where: { id: memberId },
      data: { photoUrl },
    });

    return { photoUrl };
  }
}
