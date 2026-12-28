import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class AttendanceMonitoringQueryDto {
  @ApiProperty({ example: 2026, description: 'Calendar year in Asia/Manila' })
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year!: number;

  @ApiProperty({
    required: false,
    example: 10,
    description: 'Month 1–12 in Asia/Manila. Omit for the full year.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @ApiProperty({ required: false, example: 'Intercessory Ministry' })
  @IsOptional()
  @IsString()
  ministry?: string;

  @ApiProperty({ required: false, example: 'ME', description: 'Encounter type filter (ME, SE, SPE, YE, FE)' })
  @IsOptional()
  @IsString()
  encounterType?: string;

  @ApiProperty({ required: false, example: 18, description: 'Encounter class number filter' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  classNumber?: number;

  @ApiProperty({
    required: false,
    enum: ['ministry', 'encounterClass'],
    default: 'ministry',
    description: 'Group member rows by ministry (default) or encounter class (e.g. ME 18).',
  })
  @IsOptional()
  @IsIn(['ministry', 'encounterClass'])
  groupBy?: 'ministry' | 'encounterClass';
}

export class AttendanceMonitoringExportQueryDto extends AttendanceMonitoringQueryDto {
  @ApiProperty({ enum: ['xlsx', 'csv'], required: false, default: 'xlsx' })
  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';

  @ApiProperty({
    enum: ['summary', 'grid'],
    required: false,
    default: 'summary',
    description: 'summary = current att/held table. grid = month-by-week CW/WSC sheet.',
  })
  @IsOptional()
  @IsIn(['summary', 'grid'])
  layout?: 'summary' | 'grid';
}
