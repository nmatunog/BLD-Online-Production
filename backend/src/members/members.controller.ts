import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  HttpCode,
  HttpStatus,
  ForbiddenException,
  BadRequestException,
  HttpException,
  Logger,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { MembersService } from './members.service';
import { CreateMemberDto } from './dto/create-member.dto';
import { UpdateMemberDto } from './dto/update-member.dto';
import { MemberQueryDto } from './dto/member-query.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiResponse as ApiResponseDto } from '../common/interfaces/api-response.interface';
import { UserRole } from '@prisma/client';
import { AllowExtraFieldsPipe } from './pipes/allow-extra-fields.pipe';
import { FileInterceptor } from '@nestjs/platform-express';
import { UploadPhotoDto } from './dto/upload-photo.dto';
import { ID_PHOTO_AS_IS_MAX_BYTES } from '../common/utils/id-photo-as-is';
import { BulkPermanentDeleteDto } from './dto/bulk-permanent-delete.dto';
import { AdminCreateMemberDto } from './dto/admin-create-member.dto';

/** Staff caller fields used by the ID-photo routes' ministry/class checks. */
type StaffPhotoActor = {
  role: UserRole;
  ministry?: string;
  shepherdEncounterType?: string;
  shepherdClassNumber?: number;
};

@ApiTags('Members')
@Controller('members')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class MembersController {
  constructor(
    private readonly membersService: MembersService,
    private readonly allowExtraFieldsPipe: AllowExtraFieldsPipe,
  ) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SUPER_USER, 
    UserRole.ADMINISTRATOR, 
    UserRole.DCS, 
    UserRole.MINISTRY_COORDINATOR,
    UserRole.CLASS_SHEPHERD,
  )
  @ApiOperation({ summary: 'Create a new member profile' })
  @ApiResponse({ status: 201, description: 'Member created successfully' })
  @ApiResponse({ status: 409, description: 'User already has a member profile' })
  async create(
    @Body() createMemberDto: CreateMemberDto,
    @CurrentUser() user: { 
      id: string;
      role: UserRole;
      shepherdEncounterType?: string;
      shepherdClassNumber?: number;
    },
  ): Promise<ApiResponseDto<unknown>> {
    // Check if CLASS_SHEPHERD can create members (only for their assigned class)
    if (user.role === UserRole.CLASS_SHEPHERD) {
      if (user.shepherdEncounterType && user.shepherdClassNumber) {
        const createEncounterType = createMemberDto.encounterType.toUpperCase();
        const createClassNumber = parseInt(createMemberDto.classNumber, 10);
        if (
          createEncounterType !== user.shepherdEncounterType.toUpperCase() ||
          createClassNumber !== user.shepherdClassNumber
        ) {
          throw new ForbiddenException('You can only create members for your assigned encounter class');
        }
      } else {
        throw new BadRequestException('Class Shepherd assignment not configured');
      }
    }
    
    const member = await this.membersService.create(createMemberDto, user.id);
    return {
      success: true,
      data: member,
      message: 'Member created successfully',
    };
  }

  @Post('admin-create')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_USER, UserRole.ADMINISTRATOR)
  @ApiOperation({
    summary:
      'Admin: add a new member account. Without a mobile the member gets an ID + QR but cannot log in until an admin adds one.',
  })
  @ApiResponse({ status: 201, description: 'Member added' })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 403, description: 'Only SUPER_USER and ADMINISTRATOR' })
  @ApiResponse({ status: 409, description: 'Duplicate mobile/email, or POSSIBLE_DUPLICATE name' })
  async adminCreate(
    @Body() dto: AdminCreateMemberDto,
    @CurrentUser() user: { id: string; role: UserRole },
  ): Promise<ApiResponseDto<unknown>> {
    const member = await this.membersService.adminCreate(dto, { id: user.id, role: user.role });
    return {
      success: true,
      data: member,
      message: 'Member added',
    };
  }

  @Post('bulk-permanent-delete')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_USER, UserRole.ADMINISTRATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Permanently remove selected members in one transaction (auto-deactivates first)',
  })
  @ApiResponse({ status: 200, description: 'Selected members permanently removed' })
  @ApiResponse({ status: 400, description: 'Invalid member list or one id failed (rolled back)' })
  @ApiResponse({ status: 403, description: 'Forbidden role, self-delete, or SUPER_USER target' })
  @ApiResponse({ status: 404, description: 'One or more members were not found (rolled back)' })
  async bulkPermanentDelete(
    @Body() body: BulkPermanentDeleteDto,
    @CurrentUser() user: { id: string; role: UserRole },
  ): Promise<ApiResponseDto<unknown>> {
    const result = await this.membersService.bulkPermanentDelete(body.memberIds, user);
    return {
      success: true,
      data: result,
      message: `Permanently removed ${result.deletedCount} member account(s).`,
    };
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SUPER_USER,
    UserRole.ADMINISTRATOR,
    UserRole.DCS,
    UserRole.MINISTRY_COORDINATOR,
    UserRole.CLASS_SHEPHERD,
  )
  @ApiOperation({ summary: 'Get all members with filters and pagination' })
  @ApiResponse({ status: 200, description: 'Members retrieved successfully' })
  async findAll(
    @Query() query: MemberQueryDto,
    @CurrentUser() user: { 
      id: string; 
      role: UserRole; 
      ministry?: string;
      shepherdEncounterType?: string;
      shepherdClassNumber?: number;
    },
  ): Promise<ApiResponseDto<unknown>> {
    // Filter by ministry if user is MINISTRY_COORDINATOR
    if (user.role === UserRole.MINISTRY_COORDINATOR && user.ministry) {
      query.ministry = user.ministry;
    }

    // Filter by encounter class if user is CLASS_SHEPHERD
    // Note: Class Shepherds shepherd a DIFFERENT class than their own
    // e.g., A person from ME Class 18 can be assigned to shepherd ME Class 101
    // The shepherdEncounterType and shepherdClassNumber store the class they shepherd, NOT their own class
    if (user.role === UserRole.CLASS_SHEPHERD && user.shepherdEncounterType && user.shepherdClassNumber) {
      query.encounterType = user.shepherdEncounterType;
      // Note: classNumber filtering will be handled in the service
      query.classNumber = user.shepherdClassNumber.toString();
    }

    const result = await this.membersService.findAll(query, user);
    return {
      success: true,
      data: result, // Return the full MembersResponse object (includes data and pagination)
      message: 'Members retrieved successfully',
    };
  }

  @Get('me')
  @ApiOperation({ summary: 'Get current user member profile' })
  @ApiResponse({ status: 200, description: 'Member profile retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Member profile not found' })
  async findMe(
    @CurrentUser() user: { id: string },
  ): Promise<ApiResponseDto<unknown>> {
    const member = await this.membersService.findMe(user.id);
    return {
      success: true,
      data: member,
      message: 'Member profile retrieved successfully',
    };
  }

  private readonly logger = new Logger(MembersController.name);

  @Post('me/photo')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 6 * 1024 * 1024 },
    }),
  )
  @ApiOperation({ summary: 'Upload current member ID photo' })
  @ApiResponse({ status: 200, description: 'Photo uploaded' })
  async uploadMePhoto(
    @CurrentUser() user: { id: string },
    @UploadedFile() file: { buffer: Buffer; mimetype?: string } | undefined,
    @Body() body: UploadPhotoDto,
  ): Promise<ApiResponseDto<{ photoUrl: string }>> {
    const member = await this.membersService.findMe(user.id);
    const source = file ?? body.photoDataUrl;
    if (!source) {
      throw new BadRequestException('Photo file or photoDataUrl is required');
    }
    const data = await this.membersService.savePhoto(member.id, source);
    return { success: true, data, message: 'Photo uploaded' };
  }

  @Post(':id/photo')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SUPER_USER,
    UserRole.ADMINISTRATOR,
    UserRole.DCS,
    UserRole.MINISTRY_COORDINATOR,
    UserRole.CLASS_SHEPHERD,
  )
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 6 * 1024 * 1024 },
    }),
  )
  @ApiOperation({ summary: 'Upload ID photo for a member (staff)' })
  async uploadMemberPhoto(
    @Param('id') id: string,
    @CurrentUser() user: StaffPhotoActor,
    @UploadedFile() file: { buffer: Buffer; mimetype?: string } | undefined,
    @Body() body: UploadPhotoDto,
  ): Promise<ApiResponseDto<{ photoUrl: string }>> {
    await this.assertCanEditMemberPhoto(id, user);

    const source = file ?? body.photoDataUrl;
    if (!source) {
      throw new BadRequestException('Photo file or photoDataUrl is required');
    }
    const data = await this.membersService.savePhoto(id, source);
    return { success: true, data, message: 'Photo uploaded' };
  }

  /**
   * Replace an ID photo with an already-edited file exactly as-is (no recrop, rembg,
   * resize or lighting change). Same roles and ministry/class checks as POST :id/photo.
   * Writes only Member.photoUrl: the printed verify QR and card are unchanged.
   */
  @Post(':id/photo-as-is')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SUPER_USER,
    UserRole.ADMINISTRATOR,
    UserRole.DCS,
    UserRole.MINISTRY_COORDINATOR,
    UserRole.CLASS_SHEPHERD,
  )
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: ID_PHOTO_AS_IS_MAX_BYTES },
    }),
  )
  @ApiOperation({
    summary: 'Replace a member ID photo as-is (staff; already-edited file, multipart field "file", max 8 MB)',
  })
  @ApiResponse({ status: 200, description: 'Photo replaced; verify QR and card unchanged' })
  @ApiResponse({ status: 400, description: 'Missing, empty, unreadable or non-JPEG/PNG/WebP file' })
  @ApiResponse({ status: 413, description: 'File larger than 8 MB' })
  async uploadMemberPhotoAsIs(
    @Param('id') id: string,
    @CurrentUser() user: StaffPhotoActor,
    @UploadedFile() file: { buffer: Buffer; mimetype?: string } | undefined,
  ): Promise<ApiResponseDto<{ photoUrl: string; width: number; height: number }>> {
    await this.assertCanEditMemberPhoto(id, user);
    if (!file) {
      throw new BadRequestException('Photo file is required');
    }
    const data = await this.membersService.savePhotoAsIs(id, file);
    return { success: true, data, message: 'Photo replaced' };
  }

  /** Ministry Coordinators: own ministry only. Class Shepherds: assigned class only. */
  private async assertCanEditMemberPhoto(id: string, user: StaffPhotoActor): Promise<void> {
    const member = await this.membersService.findOne(id);

    if (user.role === UserRole.MINISTRY_COORDINATOR) {
      if (member.ministry !== user.ministry) {
        throw new ForbiddenException('You can only edit members from your own ministry');
      }
    }
    if (user.role === UserRole.CLASS_SHEPHERD) {
      if (user.shepherdEncounterType && user.shepherdClassNumber) {
        if (
          member.encounterType.toUpperCase() !== user.shepherdEncounterType.toUpperCase() ||
          member.classNumber !== user.shepherdClassNumber
        ) {
          throw new ForbiddenException('You can only edit members from your assigned encounter class');
        }
      } else {
        throw new BadRequestException('Class Shepherd assignment not configured');
      }
    }
  }

  @Put('me')
  @ApiOperation({ summary: 'Update current user member profile' })
  @ApiResponse({ status: 200, description: 'Member profile updated successfully' })
  @ApiResponse({ status: 400, description: 'Invalid data or update failed' })
  @ApiResponse({ status: 404, description: 'Member profile not found' })
  async updateMe(
    @CurrentUser() user: { id: string; role: string },
    @Body() body: object,
  ): Promise<ApiResponseDto<unknown>> {
    try {
      const updateMemberDto = await this.allowExtraFieldsPipe.transform(body, {
        type: 'body',
        metatype: UpdateMemberDto,
        data: undefined,
      });
      const member = await this.membersService.findMe(user.id);
      const allowCommunityId = user.role === UserRole.SUPER_USER;
      delete updateMemberDto.attendanceStartDate;
      delete updateMemberDto.ministryStartDate;
      const updatedMember = await this.membersService.update(member.id, updateMemberDto, { allowCommunityId });
      return {
        success: true,
        data: updatedMember,
        message: 'Member profile updated successfully',
      };
    } catch (err) {
      // Re-throw known HTTP exceptions (400, 404, 409) so client gets correct status
      if (err instanceof HttpException) {
        throw err;
      }
      // Log unexpected errors; never return 500 to client for profile update
      this.logger.warn('PUT /members/me unexpected error', err instanceof Error ? err.stack : String(err));
      throw new BadRequestException(
        'Profile update failed. Please check your entries (apostolate, ministry, class number) and try again.',
      );
    }
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SUPER_USER,
    UserRole.ADMINISTRATOR,
    UserRole.DCS,
    UserRole.MINISTRY_COORDINATOR,
    UserRole.CLASS_SHEPHERD,
  )
  @ApiOperation({ summary: 'Get a member by ID' })
  @ApiResponse({ status: 200, description: 'Member retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  async findOne(
    @Param('id') id: string,
    @CurrentUser() user: { 
      id: string; 
      role: UserRole;
      shepherdEncounterType?: string;
      shepherdClassNumber?: number;
    },
  ): Promise<ApiResponseDto<unknown>> {
    const member = await this.membersService.findOne(id);
    
    // Check if CLASS_SHEPHERD can access this member (must be from their class)
    if (user.role === UserRole.CLASS_SHEPHERD) {
      if (user.shepherdEncounterType && user.shepherdClassNumber) {
        if (
          member.encounterType.toUpperCase() !== user.shepherdEncounterType.toUpperCase() ||
          member.classNumber !== user.shepherdClassNumber
        ) {
          throw new ForbiddenException('You can only access members from your assigned encounter class');
        }
      } else {
        throw new BadRequestException('Class Shepherd assignment not configured');
      }
    }
    
    return {
      success: true,
      data: member,
      message: 'Member retrieved successfully',
    };
  }

  @Get('community/:communityId')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SUPER_USER,
    UserRole.ADMINISTRATOR,
    UserRole.DCS,
    UserRole.MINISTRY_COORDINATOR,
    UserRole.CLASS_SHEPHERD,
  )
  @ApiOperation({ summary: 'Get a member by Community ID' })
  @ApiResponse({ status: 200, description: 'Member retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  async findByCommunityId(
    @Param('communityId') communityId: string,
    @CurrentUser() user: { 
      id: string; 
      role: UserRole;
      shepherdEncounterType?: string;
      shepherdClassNumber?: number;
    },
  ): Promise<ApiResponseDto<unknown>> {
    const member = await this.membersService.findByCommunityId(communityId);
    
    // Check if CLASS_SHEPHERD can access this member (must be from their class)
    if (user.role === UserRole.CLASS_SHEPHERD) {
      if (user.shepherdEncounterType && user.shepherdClassNumber) {
        if (
          member.encounterType.toUpperCase() !== user.shepherdEncounterType.toUpperCase() ||
          member.classNumber !== user.shepherdClassNumber
        ) {
          throw new ForbiddenException('You can only access members from your assigned encounter class');
        }
      } else {
        throw new BadRequestException('Class Shepherd assignment not configured');
      }
    }
    
    return {
      success: true,
      data: member,
      message: 'Member retrieved successfully',
    };
  }

  @Public()
  @Get('public/community/:communityId')
  @ApiOperation({ summary: 'Public member lookup by Community ID (no authentication required)' })
  @ApiResponse({ status: 200, description: 'Member retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  async publicFindByCommunityId(
    @Param('communityId') communityId: string,
  ): Promise<ApiResponseDto<unknown>> {
    const member = await this.membersService.findByCommunityId(communityId);
    return {
      success: true,
      data: member,
      message: 'Member retrieved successfully',
    };
  }

  @Put(':id')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SUPER_USER, 
    UserRole.ADMINISTRATOR, 
    UserRole.DCS, 
    UserRole.MINISTRY_COORDINATOR,
    UserRole.CLASS_SHEPHERD,
  )
  @ApiOperation({ summary: 'Update a member profile' })
  @ApiResponse({ status: 200, description: 'Member updated successfully' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  async update(
    @Param('id') id: string,
    @Body() body: object,
    @CurrentUser() user: { 
      id: string; 
      role: UserRole; 
      ministry?: string;
      shepherdEncounterType?: string;
      shepherdClassNumber?: number;
    },
  ): Promise<ApiResponseDto<unknown>> {
    const member = await this.membersService.findOne(id);
    
    // Check permissions for MINISTRY_COORDINATOR
    if (user.role === UserRole.MINISTRY_COORDINATOR) {
      if (member.ministry !== user.ministry) {
        throw new ForbiddenException('You can only edit members from your own ministry');
      }
    }
    
    // Check permissions for CLASS_SHEPHERD (must be from their assigned class)
    if (user.role === UserRole.CLASS_SHEPHERD) {
      if (user.shepherdEncounterType && user.shepherdClassNumber) {
        if (
          member.encounterType.toUpperCase() !== user.shepherdEncounterType.toUpperCase() ||
          member.classNumber !== user.shepherdClassNumber
        ) {
          throw new ForbiddenException('You can only edit members from your assigned encounter class');
        }
      } else {
        throw new BadRequestException('Class Shepherd assignment not configured');
      }
    }

    const updateMemberDto = await this.allowExtraFieldsPipe.transform(body, {
      type: 'body',
      metatype: UpdateMemberDto,
      data: undefined,
    });
    const allowCommunityId = user.role === UserRole.SUPER_USER;
    const updatedMember = await this.membersService.update(id, updateMemberDto, {
      allowCommunityId,
      allowAttendanceAdminFields: true,
      actorRole: user.role,
    });
    return {
      success: true,
      data: updatedMember,
      message: 'Member updated successfully',
    };
  }

  @Delete(':id/permanent')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_USER, UserRole.ADMINISTRATOR, UserRole.DCS)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Permanently remove a deactivated member and account' })
  @ApiResponse({ status: 200, description: 'Member and account permanently removed' })
  @ApiResponse({ status: 400, description: 'Account must be deactivated first' })
  @ApiResponse({ status: 403, description: 'Cannot permanently delete your own account' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  async permanentDelete(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ): Promise<ApiResponseDto<unknown>> {
    const result = await this.membersService.permanentDelete(id, user.id);
    return {
      success: true,
      data: result,
      message: 'Member and account permanently removed.',
    };
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_USER, UserRole.ADMINISTRATOR, UserRole.DCS)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate a member (soft delete)' })
  @ApiResponse({ status: 200, description: 'Member deactivated successfully' })
  @ApiResponse({ status: 403, description: 'Cannot deactivate your own account' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  async remove(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ): Promise<ApiResponseDto<unknown>> {
    const result = await this.membersService.remove(id, user.id);
    return {
      success: true,
      data: result,
      message: 'Member deactivated successfully',
    };
  }

  @Post(':id/qr-code/regenerate')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SUPER_USER, 
    UserRole.ADMINISTRATOR, 
    UserRole.DCS,
    UserRole.CLASS_SHEPHERD,
  )
  @ApiOperation({ summary: 'Regenerate QR code for a member' })
  @ApiResponse({ status: 200, description: 'QR code regenerated successfully' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  async regenerateQRCode(
    @Param('id') id: string,
    @CurrentUser() user: { 
      id: string; 
      role: UserRole;
      shepherdEncounterType?: string;
      shepherdClassNumber?: number;
    },
  ): Promise<ApiResponseDto<unknown>> {
    // Check if CLASS_SHEPHERD can regenerate QR for this member
    if (user.role === UserRole.CLASS_SHEPHERD) {
      const member = await this.membersService.findOne(id);
      if (user.shepherdEncounterType && user.shepherdClassNumber) {
        if (
          member.encounterType.toUpperCase() !== user.shepherdEncounterType.toUpperCase() ||
          member.classNumber !== user.shepherdClassNumber
        ) {
          throw new ForbiddenException('You can only regenerate QR codes for members from your assigned encounter class');
        }
      } else {
        throw new BadRequestException('Class Shepherd assignment not configured');
      }
    }
    
    const result = await this.membersService.regenerateQRCode(id);
    return {
      success: true,
      data: result,
      message: 'QR code regenerated successfully',
    };
  }
}

