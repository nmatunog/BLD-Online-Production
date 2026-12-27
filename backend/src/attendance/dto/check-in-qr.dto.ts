import { IsString, IsNotEmpty, IsOptional, IsEnum } from 'class-validator';
import { CheckInMethod } from '@prisma/client';

export class CheckInQrDto {
  @IsString()
  @IsNotEmpty({ message: 'Community ID is required' })
  communityId!: string;

  @IsString()
  @IsNotEmpty({ message: 'Event ID is required' })
  eventId!: string;

  /** Defaults to QR_CODE when omitted so older clients keep previous behaviour. */
  @IsEnum(CheckInMethod)
  @IsOptional()
  method?: CheckInMethod;

  /** Manila session slot for multi-day AM/PM events (e.g. 2026-05-09_AM). Omit or "" for legacy single check-in. */
  @IsString()
  @IsOptional()
  sessionSlot?: string;
}
