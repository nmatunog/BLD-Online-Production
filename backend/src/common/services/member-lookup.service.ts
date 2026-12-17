import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Member } from '@prisma/client';
import {
  isValidCommunityIdFormat as isValidCommunityIdFormatUtil,
  normalizeCommunityId as normalizeCommunityIdUtil,
} from '../utils/city-code.util';

@Injectable()
export class MemberLookupService {
  constructor(private prisma: PrismaService) {}

  /**
   * Find member by communityId (e.g., "CEB-ME1801")
   * Used for check-ins and member lookups
   */
  async findByCommunityId(communityId: string): Promise<Member> {
    const member = await this.prisma.member.findUnique({
      where: { communityId },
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

    if (!member) {
      throw new NotFoundException(
        `Member with Community ID "${communityId}" not found`,
      );
    }

    if (!member.user.isActive) {
      throw new NotFoundException(
        `Member with Community ID "${communityId}" is inactive`,
      );
    }

    return member;
  }

  /**
   * Validate communityId format
   * Format: CITY-ENCOUNTERTYPECLASSNUMBER+SEQUENCE
   * Example: CEB-ME1801 (Cebu, ME, Class 18, Sequence 01)
   *          CEB-ME1802 (Cebu, ME, Class 18, Sequence 02)
   * Pattern: 3-letter city code, hyphen, 2-4 letter encounter type, 2-digit class, 2-digit sequence
   */
  isValidCommunityIdFormat(communityId: string): boolean {
    return isValidCommunityIdFormatUtil(communityId);
  }

  /**
   * Normalize communityId (uppercase, trim)
   */
  normalizeCommunityId(communityId: string): string {
    return normalizeCommunityIdUtil(communityId);
  }
}

