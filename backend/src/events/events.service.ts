import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { CreateEventDto } from './dto/create-event.dto';
import { UpdateEventScopeDto, OverwriteScope } from './dto/update-event-scope.dto';
import { EventQueryDto } from './dto/event-query.dto';
import { AssignClassShepherdDto } from './dto/assign-class-shepherd.dto';
import { CancelEventDto } from './dto/cancel-event.dto';
import { Prisma, EventStatus, UserRole, EventAuditAction, EventKind, EventSeriesCode } from '@prisma/client';
import QRCode from 'qrcode';
import { BunnyCDNService } from '../common/services/bunnycdn.service';
import { MINISTRIES_BY_APOSTOLATE } from '../common/constants/organization.constants';
import {
  toManilaDateString,
  getManilaDayOfWeek,
  buildManilaDateTime,
  getNextWeekdayManila,
  isInBlackoutPeriod,
  isHolyMassTuesday,
} from '../common/utils/manila-date.helper';
import { inferSeriesCode } from '../common/utils/event-series-code.helper';
import { coordinatorCanMutateEvent } from '../common/utils/event-ministry-scope.util';
import {
  DEFAULT_EVENT_LOCATION,
  DEFAULT_EVENT_MAIN_HALL_VENUE,
  DEFAULT_EVENT_VENUE,
} from '../common/utils/city-code.util';

/** Number of weeks ahead to auto-create recurring occurrence rows */
const RECURRING_OCCURRENCE_WEEKS_AHEAD = 24;
const RECURRING_BACKFILL_DAYS = 7;

/** Monday 00:00:00 UTC for the week containing d (kept for visibility clause logic) */
function getStartOfWeekUTC(d: Date): Date {
  const date = new Date(d);
  const day = date.getUTCDay();
  const diff = date.getUTCDate() - day + (day === 0 ? -6 : 1); // Monday = 1
  date.setUTCDate(diff);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

/** Serialize event to JSON for audit snapshot (dates to ISO string, Decimal to number) */
function eventToSnapshot(event: {
  id: string;
  title: string;
  eventType: string;
  category: string;
  description?: string | null;
  startDate: Date;
  endDate: Date;
  startTime?: string | null;
  endTime?: string | null;
  location: string;
  venue?: string | null;
  status: string;
  paymentInstructions?: string | null;
  gcashQrCodeUrl?: string | null;
  [key: string]: unknown;
}): Record<string, unknown> {
  const snap: Record<string, unknown> = {
    id: event.id,
    title: event.title,
    eventType: event.eventType,
    category: event.category,
    description: event.description ?? null,
    startDate: event.startDate instanceof Date ? event.startDate.toISOString() : event.startDate,
    endDate: event.endDate instanceof Date ? event.endDate.toISOString() : event.endDate,
    startTime: event.startTime ?? null,
    endTime: event.endTime ?? null,
    location: event.location,
    venue: event.venue ?? null,
    status: event.status,
    hasRegistration: event.hasRegistration ?? false,
    registrationFee: event.registrationFee != null ? Number(event.registrationFee) : null,
    paymentInstructions: event.paymentInstructions ?? null,
    gcashQrCodeUrl: event.gcashQrCodeUrl ?? null,
    maxParticipants: event.maxParticipants ?? null,
    encounterType: event.encounterType ?? null,
    classNumber: event.classNumber ?? null,
    ministry: event.ministry ?? null,
    isRecurring: event.isRecurring ?? false,
    recurrencePattern: event.recurrencePattern ?? null,
    recurrenceDays: event.recurrenceDays ?? [],
    recurrenceInterval: event.recurrenceInterval ?? null,
    monthlyType: event.monthlyType ?? null,
    monthlyDayOfMonth: event.monthlyDayOfMonth ?? null,
    monthlyWeekOfMonth: event.monthlyWeekOfMonth ?? null,
    monthlyDayOfWeek: event.monthlyDayOfWeek ?? null,
    recurrenceTemplateId: event.recurrenceTemplateId ?? null,
    cancellationReason: event.cancellationReason ?? null,
  };
  return snap;
}

@Injectable()
export class EventsService implements OnModuleInit {
  private lastStatusUpdateAt = 0;
  private static readonly STATUS_UPDATE_DEBOUNCE_MS = 60_000;
  /** Coalesces concurrent generation for the same template (create + startup ensure can overlap). */
  private readonly recurringGenerationInFlight = new Map<string, Promise<number>>();

  constructor(
    private prisma: PrismaService,
    private bunnyCDN: BunnyCDNService,
  ) {}

  private eventDisplayDayKey(isoLike: Date | string): string {
    try {
      const dt = new Date(isoLike);
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(dt);
    } catch {
      return String(isoLike);
    }
  }

  private normalizeDisplayToken(value?: string | null): string {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  private normalizeDisplayTime(value?: string | null): string {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const parts = raw.split(':');
    const hour = String(parts[0] || '').padStart(2, '0');
    const minute = String(parts[1] || '0').padStart(2, '0');
    return `${hour}:${minute}`;
  }

  private collapseDisplayDuplicateEvents<T extends {
    id: string;
    title: string;
    startDate: Date | string;
    startTime?: string | null;
    location?: string | null;
    updatedAt?: Date | string;
    createdAt?: Date | string;
    _count?: { attendances?: number; registrations?: number };
  }>(events: T[]): T[] {
    const byKey = new Map<string, T>();
    for (const event of events) {
      const key = [
        this.normalizeDisplayToken(event.title),
        this.eventDisplayDayKey(event.startDate),
        this.normalizeDisplayTime(event.startTime),
        this.normalizeDisplayToken(event.location),
      ].join('|');

      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, event);
        continue;
      }

      const score = (e: T) => Number(e._count?.attendances || 0) + Number(e._count?.registrations || 0);
      const existingScore = score(existing);
      const nextScore = score(event);
      if (nextScore > existingScore) {
        byKey.set(key, event);
        continue;
      }
      if (nextScore === existingScore) {
        const existingUpdated = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
        const nextUpdated = new Date(event.updatedAt || event.createdAt || 0).getTime();
        if (nextUpdated > existingUpdated || (nextUpdated === existingUpdated && event.id > existing.id)) {
          byKey.set(key, event);
        }
      }
    }
    return Array.from(byKey.values());
  }

  onModuleInit() {
    // Auto-generate future recurring occurrences ONLY for eventKind=SERIES (BLD Event Standards v1).
    // No longer spam-creates for legacy isRecurring rows without proper series designation.
    setTimeout(() => {
      void this.ensureRecurringOccurrencesForAllTemplates(RECURRING_OCCURRENCE_WEEKS_AHEAD).then((r) => {
        if (r.occurrencesCreated > 0) {
          console.log(`[EventsService] Auto-generated ${r.occurrencesCreated} recurring occurrence(s) for ${r.templatesProcessed} SERIES template(s)`);
        }
      }).catch((err) => {
        console.error('[EventsService] Auto ensureRecurringOccurrences failed:', err);
      });
    }, 5000);
  }

  async create(createEventDto: CreateEventDto, createdById?: string) {
    // Validate dates and times
    const startDate = new Date(createEventDto.startDate);
    const endDate = new Date(createEventDto.endDate);

    // Combine date with time if time is provided
    let actualStartDateTime = new Date(startDate);
    let actualEndDateTime = new Date(endDate);

    if (createEventDto.startTime) {
      // Parse time string (handles both "HH:MM" and "HH:MM:SS" formats)
      const timeParts = createEventDto.startTime.split(':');
      const hours = parseInt(timeParts[0], 10);
      const minutes = parseInt(timeParts[1] || '0', 10);
      actualStartDateTime = new Date(startDate);
      actualStartDateTime.setHours(hours, minutes, 0, 0);
    }

    if (createEventDto.endTime) {
      // Parse time string (handles both "HH:MM" and "HH:MM:SS" formats)
      const timeParts = createEventDto.endTime.split(':');
      const hours = parseInt(timeParts[0], 10);
      const minutes = parseInt(timeParts[1] || '0', 10);
      actualEndDateTime = new Date(endDate);
      actualEndDateTime.setHours(hours, minutes, 0, 0);
    }

    // Validate that end datetime is after start datetime
    if (actualStartDateTime >= actualEndDateTime) {
      throw new BadRequestException('End date/time must be after start date/time');
    }

    // Validate ministry if provided (must be a known ministry)
    if (createEventDto.ministry?.trim()) {
      const allMinistries = Object.values(MINISTRIES_BY_APOSTOLATE).flat();
      if (!allMinistries.some((m) => m === createEventDto.ministry?.trim())) {
        throw new BadRequestException(
          `Ministry must be one of: ${allMinistries.slice(0, 5).join(', ')}...`,
        );
      }
    }

    // Validate recurring event configuration
    if (createEventDto.isRecurring) {
      if (!createEventDto.recurrencePattern) {
        throw new BadRequestException('Recurrence pattern is required for recurring events');
      }

      if (createEventDto.recurrencePattern === 'weekly' && (!createEventDto.recurrenceDays || createEventDto.recurrenceDays.length === 0)) {
        throw new BadRequestException('Recurrence days are required for weekly recurring events');
      }

      if (createEventDto.recurrencePattern === 'monthly' && !createEventDto.monthlyType) {
        throw new BadRequestException('Monthly type is required for monthly recurring events');
      }
    }

    // Duplicate recurring template rule:
    // prevent creating the same recurring template definition twice.
    // We include title/category so different recurring programs can share
    // the same day/time/ministry/venue slot (e.g. Community Worship vs WSC).
    const newWeekday = startDate.getUTCDay();
    const newMinistry = (createEventDto.ministry || '').trim().toLowerCase();
    const newVenue = (createEventDto.venue || '').trim().toLowerCase();
    const newTitle = (createEventDto.title || '').trim().toLowerCase();
    const newCategory = (createEventDto.category || '').trim().toLowerCase();
    const slotCandidates = await this.prisma.event.findMany({
      where: {
        isRecurring: true,
        recurrenceTemplateId: null,
        title: createEventDto.title,
        category: createEventDto.category,
        startTime: createEventDto.startTime || null,
        venue: createEventDto.venue || null,
        status: { in: [EventStatus.UPCOMING, EventStatus.ONGOING, EventStatus.COMPLETED] },
      },
      select: {
        id: true,
        title: true,
        startDate: true,
        startTime: true,
        venue: true,
        ministry: true,
        category: true,
      },
    });
    const existingSameSlot = slotCandidates.find((e) => {
      const sameWeekday = new Date(e.startDate).getUTCDay() === newWeekday;
      const sameMinistry = ((e.ministry || '').trim().toLowerCase() === newMinistry);
      const sameVenue = ((e.venue || '').trim().toLowerCase() === newVenue);
      const sameTitle = ((e.title || '').trim().toLowerCase() === newTitle);
      const sameCategory = ((e.category || '').trim().toLowerCase() === newCategory);
      return sameWeekday && sameMinistry && sameVenue && sameTitle && sameCategory;
    });
    if (existingSameSlot) {
      throw new BadRequestException(
        `Duplicate recurring slot detected (same day/time/ministry/venue). Existing event: "${existingSameSlot.title}". Please edit the existing event instead of creating a new one.`,
      );
    }

    // BLD Event Standards v1: Determine eventKind
    // SERIES if isRecurring=true and no recurrenceTemplateId (it's the template)
    // ONE_OFF otherwise (standalone event)
    const eventKind = createEventDto.isRecurring && !createEventDto.recurrencePattern
      ? EventKind.ONE_OFF
      : createEventDto.isRecurring
        ? EventKind.SERIES
        : EventKind.ONE_OFF;

    // Create event
    const event = await this.prisma.event.create({
      data: {
        title: createEventDto.title,
        eventType: createEventDto.eventType,
        category: createEventDto.category,
        description: createEventDto.description || null,
        startDate,
        endDate,
        startTime: createEventDto.startTime || null,
        endTime: createEventDto.endTime || null,
        location: createEventDto.location,
        venue: createEventDto.venue || null,
        status: createEventDto.status || EventStatus.UPCOMING,
        hasRegistration: createEventDto.hasRegistration || false,
        registrationFee: createEventDto.registrationFee ? createEventDto.registrationFee : null,
        paymentInstructions: createEventDto.paymentInstructions?.trim() || null,
        gcashQrCodeUrl: createEventDto.gcashQrCodeUrl?.trim() || null,
        maxParticipants: createEventDto.maxParticipants || null,
        encounterType: createEventDto.encounterType || null,
        classNumber: createEventDto.classNumber || null,
        isRecurring: createEventDto.isRecurring || false,
        recurrencePattern: createEventDto.recurrencePattern || null,
        recurrenceDays: createEventDto.recurrenceDays || [],
        recurrenceInterval: createEventDto.recurrenceInterval || null,
        monthlyType: createEventDto.monthlyType || null,
        monthlyDayOfMonth: createEventDto.monthlyDayOfMonth || null,
        monthlyWeekOfMonth: createEventDto.monthlyWeekOfMonth || null,
        monthlyDayOfWeek: createEventDto.monthlyDayOfWeek || null,
        ministry: createEventDto.ministry?.trim() || null,
        eventKind: eventKind,
        seriesCode:
          createEventDto.seriesCode ??
          inferSeriesCode({
            category: createEventDto.category,
            title: createEventDto.title,
            eventType: createEventDto.eventType,
          }),
        createdById: createdById || null,
      },
      include: {
        _count: {
          select: {
            attendances: true,
            registrations: true,
          },
        },
      },
    });

    // Generate QR code
    if (event.id) {
      await this.generateQRCode(event.id);
    }

    // Audit log (CREATE)
    if (createdById) {
      const user = await this.prisma.user.findUnique({ where: { id: createdById }, select: { email: true, phone: true } });
      const userEmail = user?.email ?? user?.phone ?? null;
      await this.prisma.eventAuditLog.create({
        data: {
          eventId: event.id,
          action: EventAuditAction.CREATE,
          userId: createdById,
          userEmail: userEmail ?? undefined,
          previousSnapshot: Prisma.JsonNull,
          changedFields: Prisma.JsonNull,
        },
      });
    }

    // Auto-create future occurrence rows in background for SERIES (BLD Event Standards v1)
    if (event.eventKind === EventKind.SERIES) {
      void this.generateRecurringOccurrences(event.id, RECURRING_OCCURRENCE_WEEKS_AHEAD).catch((err) => {
        console.error('[EventsService] generateRecurringOccurrences failed:', err);
      });
    }

    return event;
  }

  /**
   * Generate future occurrence rows for a recurring template.
   * Each occurrence is a copy of the template with that week's startDate/endDate and recurrenceTemplateId set.
   * Concurrent calls for the same templateId share one run so find-then-create cannot race into duplicates.
   */
  async generateRecurringOccurrences(templateId: string, weeksAhead: number = RECURRING_OCCURRENCE_WEEKS_AHEAD): Promise<number> {
    const existing = this.recurringGenerationInFlight.get(templateId);
    if (existing) {
      return existing;
    }
    const run = this.executeRecurringOccurrenceGeneration(templateId, weeksAhead).finally(() => {
      if (this.recurringGenerationInFlight.get(templateId) === run) {
        this.recurringGenerationInFlight.delete(templateId);
      }
    });
    this.recurringGenerationInFlight.set(templateId, run);
    return run;
  }

  private async executeRecurringOccurrenceGeneration(
    templateId: string,
    weeksAhead: number,
  ): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      // Cross-instance guard: only one generator run per template at a time.
      // This protects against duplicate occurrence creation when multiple app instances run.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${templateId}))`;

      const template = await tx.event.findUnique({
        where: { id: templateId },
      });
      if (!template) return 0;
      
      // BLD Event Standards v1: Only generate for SERIES, not legacy recurring events
      if (template.eventKind !== EventKind.SERIES) {
        return 0;
      }

      const pattern = (template.recurrencePattern || '').toLowerCase();
      const recurrenceDays = (template.recurrenceDays || []).map((d) => String(d).toLowerCase());
      const interval = template.recurrenceInterval ?? 1;

      const templateStart = new Date(template.startDate);

      const now = new Date();
      const recentPastCutoff = new Date(now.getTime() - RECURRING_BACKFILL_DAYS * 24 * 60 * 60 * 1000);
      let count = 0;

      if (pattern === 'weekly' && recurrenceDays.length > 0) {
        // Day of week: 0 = Sunday, 1 = Monday, ... 6 = Saturday
        const dayNumbers = recurrenceDays.map((d) => {
          const map: Record<string, number> = {
            sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
          };
          return map[d] ?? 1;
        });

        // Get Manila time components (HH:mm)
        const startTimeStr = template.startTime || '00:00';
        const endTimeStr = template.endTime || '00:00';
        const [startHour, startMinute] = startTimeStr.split(':').map(Number);
        const [endHour, endMinute] = endTimeStr.split(':').map(Number);

        // Start from template date or recent past for backfill
        const generationAnchor = templateStart > now ? templateStart : recentPastCutoff;
        const anchorManilaDate = toManilaDateString(generationAnchor);
        const [anchorYear, anchorMonth, anchorDay] = anchorManilaDate.split('-').map(Number);

        for (let w = 0; w < weeksAhead; w++) {
          for (const dayNum of dayNumbers) {
            // Build occurrence date in Manila timezone
            // Calculate the target Manila date by finding the right weekday
            const weeksOffset = w * interval;
            
            // Start from template date, add weeks, then adjust to target weekday if needed
            let targetDate = new Date(Date.UTC(anchorYear, anchorMonth - 1, anchorDay, 0, 0, 0, 0));
            targetDate.setUTCDate(targetDate.getUTCDate() + weeksOffset * 7);
            
            // Get the weekday of this date in Manila
            const currentDayOfWeek = getManilaDayOfWeek(new Date(targetDate));
            
            // Adjust to target weekday
            let dayDiff = dayNum - currentDayOfWeek;
            if (dayDiff < 0) dayDiff += 7;
            if (dayDiff > 0) {
              targetDate.setUTCDate(targetDate.getUTCDate() + dayDiff);
            }
            
            // Now build the Manila date-time from the calendar date
            const finalYear = targetDate.getUTCFullYear();
            const finalMonth = targetDate.getUTCMonth() + 1;
            const finalDay = targetDate.getUTCDate();
            
            const occStart = buildManilaDateTime(finalYear, finalMonth, finalDay, startHour, startMinute);
            const occEnd = buildManilaDateTime(finalYear, finalMonth, finalDay, endHour, endMinute);
            
            if (occStart < recentPastCutoff) continue;

            // BLD Event Standards v1: Skip blackout period (Dec 24 - Jan 1)
            if (isInBlackoutPeriod(occStart)) {
              continue;
            }

            // Per-template idempotency rule: one occurrence row per template/day/startTime.
            const dayStart = new Date(Date.UTC(
              occStart.getUTCFullYear(),
              occStart.getUTCMonth(),
              occStart.getUTCDate(),
              0, 0, 0, 0,
            ));
            const dayEnd = new Date(dayStart);
            dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

            const existing = await tx.event.findFirst({
              where: {
                recurrenceTemplateId: templateId,
                startDate: { gte: dayStart, lt: dayEnd },
                startTime: template.startTime,
              },
            });
            if (existing) continue;

            // BLD Event Standards v1: Determine occurrence subtype (e.g. Holy Mass for CW 1st/3rd Tuesday)
            let occurrenceSubtype: string | null = null;
            if (template.category === 'Community Worship') {
              if (isHolyMassTuesday(occStart)) {
                occurrenceSubtype = 'Holy Mass';
              }
            }

            await tx.event.create({
              data: {
                title: template.title,
                eventType: template.eventType,
                category: template.category,
                description: template.description,
                startDate: occStart,
                endDate: occEnd,
                startTime: template.startTime,
                endTime: template.endTime,
                location: template.location,
                venue: template.venue,
                status: occEnd < now ? EventStatus.COMPLETED : occStart <= now && occEnd >= now ? EventStatus.ONGOING : EventStatus.UPCOMING,
                hasRegistration: template.hasRegistration,
                registrationFee: template.registrationFee,
                paymentInstructions: template.paymentInstructions,
                gcashQrCodeUrl: template.gcashQrCodeUrl,
                maxParticipants: template.maxParticipants,
                encounterType: template.encounterType,
                classNumber: template.classNumber,
                ministry: template.ministry,
                isRecurring: true,
                recurrencePattern: template.recurrencePattern,
                recurrenceDays: template.recurrenceDays,
                recurrenceInterval: template.recurrenceInterval,
                monthlyType: template.monthlyType,
                monthlyDayOfMonth: template.monthlyDayOfMonth,
                monthlyWeekOfMonth: template.monthlyWeekOfMonth,
                monthlyDayOfWeek: template.monthlyDayOfWeek,
                recurrenceTemplateId: templateId,
                // BLD Event Standards v1 fields
                eventKind: EventKind.OCCURRENCE,
                occurrenceSubtype: occurrenceSubtype,
                seriesCode:
                  template.seriesCode ??
                  inferSeriesCode({
                    category: template.category,
                    title: template.title,
                    eventType: template.eventType,
                  }),
              },
            });
            count++;
          }
        }
      }

      return count;
    }, {
      maxWait: 10_000,
      timeout: 120_000,
    });
  }

  /**
   * Ensure all SERIES (not legacy recurring) have future occurrence rows. Call after deploy or periodically.
   * Only processes eventKind=SERIES to avoid spam-creating from legacy data.
   * Super User only.
   */
  async ensureRecurringOccurrencesForAllTemplates(weeksAhead: number = RECURRING_OCCURRENCE_WEEKS_AHEAD): Promise<{ templatesProcessed: number; occurrencesCreated: number }> {
    const templates = await this.prisma.event.findMany({
      where: { 
        eventKind: EventKind.SERIES,
      },
      select: { id: true },
    });
    let totalCreated = 0;
    for (const t of templates) {
      totalCreated += await this.generateRecurringOccurrences(t.id, weeksAhead);
    }
    return { templatesProcessed: templates.length, occurrencesCreated: totalCreated };
  }

  async findAll(
    query: EventQueryDto,
    user?: { role: string; ministry?: string },
  ) {
    // Automatically update event statuses based on current date/time
    await this.updateEventStatuses();

    const {
      search,
      status,
      eventType,
      category,
      startDateFrom,
      startDateTo,
      sortBy = 'startDate',
      sortOrder = 'asc',
      page = 1,
      limit = 50,
      includeAllMinistryEvents,
      collapseDuplicateDisplay = false,
    } = query;

    const skip = (page - 1) * limit;

    // Build where clause
    const where: Prisma.EventWhereInput = {};

    // BLD Event Standards v1: Never show SERIES rows in regular listing endpoint.
    // Members/staff see only OCCURRENCES and ONE_OFF events.
    // SERIES template management is via super/all endpoint.
    where.NOT = { eventKind: EventKind.SERIES };

    // Ministry visibility: default = general (ministry null) + user's ministry only. Admin/Super can include all.
    const canSeeAllMinistryEvents =
      user?.role === UserRole.SUPER_USER ||
      user?.role === UserRole.ADMINISTRATOR ||
      user?.role === UserRole.DCS;
    if (!canSeeAllMinistryEvents || !includeAllMinistryEvents) {
      // General events (no ministry) + events for user's ministry only
      const ministryFilter: Prisma.EventWhereInput[] = [
        { ministry: null },
        { ministry: '' },
      ];
      if (user?.ministry) {
        ministryFilter.push({ ministry: user.ministry });
      }
      const andClauses: Prisma.EventWhereInput[] = Array.isArray(where.AND)
        ? [...where.AND]
        : where.AND
          ? [where.AND]
          : [];
      andClauses.push({ OR: ministryFilter });
      where.AND = andClauses;
    }

    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { location: { contains: search, mode: 'insensitive' } },
        { venue: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (status) {
      where.status = status;
    }

    if (eventType === 'RECURRING') {
      const andClauses: Prisma.EventWhereInput[] = Array.isArray(where.AND)
        ? [...where.AND]
        : where.AND
          ? [where.AND]
          : [];
      andClauses.push({
        OR: [
          { isRecurring: true },
          { eventKind: EventKind.OCCURRENCE },
          { recurrenceTemplateId: { not: null } },
        ],
      });
      where.AND = andClauses;
    } else if (eventType === 'NON_RECURRING') {
      const andClauses: Prisma.EventWhereInput[] = Array.isArray(where.AND)
        ? [...where.AND]
        : where.AND
          ? [where.AND]
          : [];
      andClauses.push({
        isRecurring: false,
        recurrenceTemplateId: null,
        OR: [{ eventKind: null }, { eventKind: { not: EventKind.OCCURRENCE } }],
      });
      where.AND = andClauses;
    } else if (eventType) {
      where.eventType = eventType;
    }

    if (category) {
      where.category = category;
    }

    if (startDateFrom || startDateTo) {
      where.startDate = {};
      if (startDateFrom) {
        where.startDate.gte = new Date(startDateFrom);
      }
      if (startDateTo) {
        where.startDate.lte = new Date(startDateTo);
      }
    }

    // Normal users: recurring occurrences from this week onward (so nearest upcoming shows) OR all non-recurring events. Super User sees all via super/all.
    const isSuperUser = user?.role === UserRole.SUPER_USER;
    if (!isSuperUser && user) {
      const startOfWeek = getStartOfWeekUTC(new Date());
      const visibilityClause: Prisma.EventWhereInput = {
        OR: [
          { recurrenceTemplateId: { not: null }, startDate: { gte: startOfWeek } },
          { isRecurring: false },
        ],
      };
      const andClauses: Prisma.EventWhereInput[] = Array.isArray(where.AND) ? [...where.AND] : where.AND ? [where.AND] : [];
      andClauses.push(visibilityClause);
      where.AND = andClauses;
    }

    // Build orderBy
    const orderBy: Prisma.EventOrderByWithRelationInput = {};
    switch (sortBy) {
      case 'title':
        orderBy.title = sortOrder;
        break;
      case 'createdAt':
        orderBy.createdAt = sortOrder;
        break;
      case 'startDate':
      default:
        orderBy.startDate = sortOrder;
        break;
    }

    const [data, total] = await Promise.all([
      this.prisma.event.findMany({
        where,
        orderBy,
        skip,
        take: limit,
        include: {
          _count: {
            select: {
              attendances: true,
              registrations: true,
            },
          },
        },
      }),
      this.prisma.event.count({ where }),
    ]);

    const finalData = collapseDuplicateDisplay ? this.collapseDisplayDuplicateEvents(data) : data;
    const finalTotal = collapseDuplicateDisplay ? finalData.length : total;

    return {
      data: finalData,
      pagination: {
        page,
        limit,
        total: finalTotal,
        totalPages: Math.ceil(finalTotal / limit),
      },
    };
  }

  /**
   * Super User only: return all events (recurring and non-recurring), no status/ministry filter.
   * Includes creator (who created and when) for cleanup/audit.
   */
  async findAllForSuperUser() {
    await this.updateEventStatuses();
    const data = await this.prisma.event.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        _count: {
          select: { attendances: true, registrations: true },
        },
        createdBy: {
          select: {
            id: true,
            email: true,
            phone: true,
            member: {
              select: {
                firstName: true,
                lastName: true,
                nickname: true,
              },
            },
          },
        },
      },
    });
    return { data };
  }

  async findOne(id: string, user?: { role: string; ministry?: string }) {
    // Automatically update event statuses based on current date/time
    await this.updateEventStatuses();

    const event = await this.prisma.event.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            attendances: true,
            registrations: true,
          },
        },
        classShepherds: {
          include: {
            user: {
              include: {
                member: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    nickname: true,
                    communityId: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!event) {
      throw new NotFoundException(`Event with ID ${id} not found`);
    }

    // Ministry-specific event: only visible to that ministry or Admin/Super/DCS
    if (user && event.ministry) {
      const canSeeAll =
        user.role === UserRole.SUPER_USER ||
        user.role === UserRole.ADMINISTRATOR ||
        user.role === UserRole.DCS;
      if (!canSeeAll && user.ministry !== event.ministry) {
        throw new ForbiddenException('You do not have access to this ministry-specific event');
      }
    }

    return event;
  }

  async update(
    id: string, 
    updateEventDto: UpdateEventScopeDto, 
    userId?: string,
    userRole?: string,
    userMinistry?: string,
  ) {
    const existingEvent = await this.findOne(id);

    this.assertCoordinatorCanMutateEvent(existingEvent, userRole, userMinistry);

    // Empty / null ministry clears to general. Non-empty must be a known ministry.
    if (updateEventDto.ministry !== undefined && updateEventDto.ministry?.trim()) {
      const allMinistries = Object.values(MINISTRIES_BY_APOSTOLATE).flat();
      if (!allMinistries.some((m) => m === updateEventDto.ministry?.trim())) {
        throw new BadRequestException('Ministry must be one of the known ministries');
      }
    }
    const ministryUpdate =
      updateEventDto.ministry !== undefined
        ? { ministry: updateEventDto.ministry?.trim() || null }
        : null;

    // BLD Event Standards v1 - Phase 5: Require overwriteScope for series-backed occurrences
    if (existingEvent.recurrenceTemplateId && !updateEventDto.overwriteScope) {
      throw new BadRequestException(
        'This event is part of a recurring series. You must specify overwriteScope: OCCURRENCE (this event only) or SERIES_FUTURE (series template and future events).'
      );
    }

    // Phase 5: Role gates for series updates (same as create gates for that series type)
    if (updateEventDto.overwriteScope === OverwriteScope.SERIES_FUTURE) {
      const seriesTemplate = existingEvent.recurrenceTemplateId 
        ? await this.prisma.event.findUnique({ where: { id: existingEvent.recurrenceTemplateId } })
        : null;
      
      if (seriesTemplate) {
        // CW: admin only
        if (seriesTemplate.category === 'Community Worship') {
          if (userRole !== UserRole.SUPER_USER && userRole !== UserRole.ADMINISTRATOR) {
            throw new ForbiddenException('Only Super User or Administrator can update Community Worship series.');
          }
        }
        // WSC: admin/DCS or that ministry's coordinator
        if (seriesTemplate.category === 'Word Sharing Circle' && seriesTemplate.ministry) {
          const canUpdate = 
            userRole === UserRole.SUPER_USER ||
            userRole === UserRole.ADMINISTRATOR ||
            userRole === UserRole.DCS ||
            (userRole === UserRole.MINISTRY_COORDINATOR && userMinistry === seriesTemplate.ministry);
          if (!canUpdate) {
            throw new ForbiddenException(`Only Super User, Administrator, DCS, or ${seriesTemplate.ministry} Coordinator can update this WSC series.`);
          }
        }
        // LSS shepherding: admin only
        if (seriesTemplate.category === 'Formation' && (seriesTemplate.title.includes('LSS Salubungan') || seriesTemplate.title.includes('LSS Shepherding'))) {
          if (userRole !== UserRole.SUPER_USER && userRole !== UserRole.ADMINISTRATOR) {
            throw new ForbiddenException('Only Super User or Administrator can update LSS Shepherding series.');
          }
        }
      }
    }

    // Phase 5: SERIES_FUTURE scope - update template and regenerate future occurrences
    if (updateEventDto.overwriteScope === OverwriteScope.SERIES_FUTURE && existingEvent.recurrenceTemplateId) {
      const seriesTemplateId = existingEvent.recurrenceTemplateId;
      const seriesTemplate = await this.prisma.event.findUnique({ where: { id: seriesTemplateId } });
      
      if (!seriesTemplate) {
        throw new NotFoundException('Series template not found');
      }

      // Update the SERIES template with the new schedule
      const updatedFields: Prisma.EventUpdateInput = {};
      
      // Allow updating time, venue, location for series
      if (updateEventDto.startTime !== undefined) {
        updatedFields.startTime = updateEventDto.startTime || null;
      }
      if (updateEventDto.endTime !== undefined) {
        updatedFields.endTime = updateEventDto.endTime || null;
      }
      if (updateEventDto.venue !== undefined) {
        updatedFields.venue = updateEventDto.venue || null;
      }
      if (updateEventDto.location !== undefined) {
        updatedFields.location = updateEventDto.location;
      }
      if (updateEventDto.recurrenceDays !== undefined) {
        updatedFields.recurrenceDays = updateEventDto.recurrenceDays;
      }
      if (ministryUpdate) {
        updatedFields.ministry = ministryUpdate.ministry;
      }
      
      // Update series template
      await this.prisma.event.update({
        where: { id: seriesTemplateId },
        data: updatedFields,
      });

      // Get current date in Manila timezone
      const now = new Date();
      const manilaDateStr = toManilaDateString(now);
      const [nowYear, nowMonth, nowDay] = manilaDateStr.split('-').map(Number);
      const todayManilaStart = new Date(Date.UTC(nowYear, nowMonth - 1, nowDay, 0, 0, 0, 0));

      // Update all future OCCURRENCE rows (from today forward) with new schedule
      const futureOccurrences = await this.prisma.event.findMany({
        where: {
          recurrenceTemplateId: seriesTemplateId,
          startDate: { gte: todayManilaStart },
        },
      });

      for (const occ of futureOccurrences) {
        const occUpdateData: Prisma.EventUpdateInput = {};
        
        // Update time if changed
        if (updateEventDto.startTime !== undefined) {
          occUpdateData.startTime = updateEventDto.startTime || null;
          // Recalculate startDate with new time
          const occDate = new Date(occ.startDate);
          if (updateEventDto.startTime) {
            const [hours, minutes] = updateEventDto.startTime.split(':').map(Number);
            occDate.setUTCHours(hours, minutes, 0, 0);
          }
          occUpdateData.startDate = occDate;
        }
        
        if (updateEventDto.endTime !== undefined) {
          occUpdateData.endTime = updateEventDto.endTime || null;
          // Recalculate endDate with new time
          const occEndDate = new Date(occ.endDate);
          if (updateEventDto.endTime) {
            const [hours, minutes] = updateEventDto.endTime.split(':').map(Number);
            occEndDate.setUTCHours(hours, minutes, 0, 0);
          }
          occUpdateData.endDate = occEndDate;
        }
        
        if (updateEventDto.venue !== undefined) {
          occUpdateData.venue = updateEventDto.venue || null;
        }
        if (updateEventDto.location !== undefined) {
          occUpdateData.location = updateEventDto.location;
        }
        if (ministryUpdate) {
          occUpdateData.ministry = ministryUpdate.ministry;
        }

        await this.prisma.event.update({
          where: { id: occ.id },
          data: occUpdateData,
        });
      }

      // Return the current occurrence with updated info
      const updatedEvent = await this.findOne(id);
      
      // Audit log for SERIES_FUTURE update
      if (userId) {
        const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, phone: true } });
        const userEmail = user?.email ?? user?.phone ?? null;
        await this.prisma.eventAuditLog.create({
          data: {
            eventId: seriesTemplateId,
            action: EventAuditAction.UPDATE,
            userId,
            userEmail: userEmail ?? undefined,
            previousSnapshot: Prisma.JsonNull,
            changedFields: { scope: { old: null, new: 'SERIES_FUTURE' }, ...updatedFields } as Prisma.InputJsonValue,
            restoredAt: null,
            restoredBy: null,
          },
        });
      }

      return updatedEvent;
    }

    // Phase 5: OCCURRENCE scope OR normal update (no series)
    // Continue with existing update logic for this occurrence only

    // Helper function to combine date and time
    const combineDateTime = (date: Date, time?: string | null): Date => {
      const result = new Date(date);
      if (time) {
        // Parse time string (handles both "HH:MM" and "HH:MM:SS" formats)
        const timeParts = time.split(':');
        const hours = parseInt(timeParts[0], 10);
        const minutes = parseInt(timeParts[1] || '0', 10);
        result.setHours(hours, minutes, 0, 0);
      }
      return result;
    };

    // Validate dates and times if provided
    if (updateEventDto.startDate && updateEventDto.endDate) {
      const startDate = new Date(updateEventDto.startDate);
      const endDate = new Date(updateEventDto.endDate);
      const startTime = updateEventDto.startTime ?? existingEvent.startTime;
      const endTime = updateEventDto.endTime ?? existingEvent.endTime;

      const actualStartDateTime = combineDateTime(startDate, startTime);
      const actualEndDateTime = combineDateTime(endDate, endTime);

      if (actualStartDateTime >= actualEndDateTime) {
        throw new BadRequestException('End date/time must be after start date/time');
      }
    } else if (updateEventDto.startDate) {
      const startDate = new Date(updateEventDto.startDate);
      const endDate = new Date(existingEvent.endDate);
      const startTime = updateEventDto.startTime ?? existingEvent.startTime;
      const endTime = updateEventDto.endTime ?? existingEvent.endTime;

      const actualStartDateTime = combineDateTime(startDate, startTime);
      const actualEndDateTime = combineDateTime(endDate, endTime);

      if (actualStartDateTime >= actualEndDateTime) {
        throw new BadRequestException('End date/time must be after start date/time');
      }
    } else if (updateEventDto.endDate) {
      const startDate = new Date(existingEvent.startDate);
      const endDate = new Date(updateEventDto.endDate);
      const startTime = updateEventDto.startTime ?? existingEvent.startTime;
      const endTime = updateEventDto.endTime ?? existingEvent.endTime;

      const actualStartDateTime = combineDateTime(startDate, startTime);
      const actualEndDateTime = combineDateTime(endDate, endTime);

      if (actualStartDateTime >= actualEndDateTime) {
        throw new BadRequestException('End date/time must be after start date/time');
      }
    } else if (updateEventDto.startTime || updateEventDto.endTime) {
      // If only times are being updated, validate against existing dates
      const startDate = new Date(existingEvent.startDate);
      const endDate = new Date(existingEvent.endDate);
      const startTime = updateEventDto.startTime ?? existingEvent.startTime;
      const endTime = updateEventDto.endTime ?? existingEvent.endTime;

      const actualStartDateTime = combineDateTime(startDate, startTime);
      const actualEndDateTime = combineDateTime(endDate, endTime);

      if (actualStartDateTime >= actualEndDateTime) {
        throw new BadRequestException('End date/time must be after start date/time');
      }
    }

    // Validate recurring event configuration if updating
    if (updateEventDto.isRecurring !== undefined && updateEventDto.isRecurring) {
      const recurrencePattern = updateEventDto.recurrencePattern || existingEvent.recurrencePattern;
      
      if (!recurrencePattern) {
        throw new BadRequestException('Recurrence pattern is required for recurring events');
      }

      if (recurrencePattern === 'weekly') {
        const recurrenceDays = updateEventDto.recurrenceDays || existingEvent.recurrenceDays;
        if (!recurrenceDays || recurrenceDays.length === 0) {
          throw new BadRequestException('Recurrence days are required for weekly recurring events');
        }
      }

      if (recurrencePattern === 'monthly') {
        const monthlyType = updateEventDto.monthlyType || existingEvent.monthlyType;
        if (!monthlyType) {
          throw new BadRequestException('Monthly type is required for monthly recurring events');
        }
      }
    }

    const previousSnapshot = eventToSnapshot(existingEvent as Parameters<typeof eventToSnapshot>[0]);
    const changedFields: Record<string, { old: unknown; new: unknown }> = {};
    const fieldMap: Array<[keyof UpdateEventScopeDto, string]> = [
      ['title', 'title'],
      ['eventType', 'eventType'],
      ['category', 'category'],
      ['description', 'description'],
      ['startDate', 'startDate'],
      ['endDate', 'endDate'],
      ['startTime', 'startTime'],
      ['endTime', 'endTime'],
      ['location', 'location'],
      ['venue', 'venue'],
      ['status', 'status'],
      ['hasRegistration', 'hasRegistration'],
      ['registrationFee', 'registrationFee'],
      ['paymentInstructions', 'paymentInstructions'],
      ['gcashQrCodeUrl', 'gcashQrCodeUrl'],
      ['maxParticipants', 'maxParticipants'],
      ['ministry', 'ministry'],
    ];
    for (const [dtoKey, snapKey] of fieldMap) {
      const val = updateEventDto[dtoKey];
      if (val === undefined) continue;
      const oldVal = (previousSnapshot as Record<string, unknown>)[snapKey];
      const newVal = val instanceof Date ? val.toISOString() : val;
      if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
        changedFields[snapKey] = { old: oldVal, new: newVal };
      }
    }

    const event = await this.prisma.event.update({
      where: { id },
      data: {
        ...(updateEventDto.title && { title: updateEventDto.title }),
        ...(updateEventDto.eventType && { eventType: updateEventDto.eventType }),
        ...(updateEventDto.category && { category: updateEventDto.category }),
        ...(updateEventDto.description !== undefined && { description: updateEventDto.description || null }),
        ...(updateEventDto.startDate && { startDate: new Date(updateEventDto.startDate) }),
        ...(updateEventDto.endDate && { endDate: new Date(updateEventDto.endDate) }),
        ...(updateEventDto.startTime !== undefined && { startTime: updateEventDto.startTime || null }),
        ...(updateEventDto.endTime !== undefined && { endTime: updateEventDto.endTime || null }),
        ...(updateEventDto.location && { location: updateEventDto.location }),
        ...(updateEventDto.venue !== undefined && { venue: updateEventDto.venue || null }),
        ...(updateEventDto.status && { status: updateEventDto.status }),
        ...(updateEventDto.hasRegistration !== undefined && { hasRegistration: updateEventDto.hasRegistration }),
        ...(updateEventDto.registrationFee !== undefined && { registrationFee: updateEventDto.registrationFee ? updateEventDto.registrationFee : null }),
        ...(updateEventDto.paymentInstructions !== undefined && { paymentInstructions: updateEventDto.paymentInstructions?.trim() || null }),
        ...(updateEventDto.gcashQrCodeUrl !== undefined && { gcashQrCodeUrl: updateEventDto.gcashQrCodeUrl?.trim() || null }),
        ...(updateEventDto.maxParticipants !== undefined && { maxParticipants: updateEventDto.maxParticipants || null }),
        ...(updateEventDto.isRecurring !== undefined && { isRecurring: updateEventDto.isRecurring }),
        ...(updateEventDto.recurrencePattern !== undefined && { recurrencePattern: updateEventDto.recurrencePattern || null }),
        ...(updateEventDto.recurrenceDays !== undefined && { recurrenceDays: updateEventDto.recurrenceDays || [] }),
        ...(updateEventDto.recurrenceInterval !== undefined && { recurrenceInterval: updateEventDto.recurrenceInterval || null }),
        ...(updateEventDto.monthlyType !== undefined && { monthlyType: updateEventDto.monthlyType || null }),
        ...(updateEventDto.monthlyDayOfMonth !== undefined && { monthlyDayOfMonth: updateEventDto.monthlyDayOfMonth || null }),
        ...(updateEventDto.monthlyWeekOfMonth !== undefined && { monthlyWeekOfMonth: updateEventDto.monthlyWeekOfMonth || null }),
        ...(updateEventDto.monthlyDayOfWeek !== undefined && { monthlyDayOfWeek: updateEventDto.monthlyDayOfWeek || null }),
        ...(ministryUpdate ?? {}),
        ...(updateEventDto.seriesCode
          ? { seriesCode: updateEventDto.seriesCode }
          : updateEventDto.title || updateEventDto.category || updateEventDto.eventType
            ? {
                seriesCode: inferSeriesCode({
                  category: updateEventDto.category ?? existingEvent.category,
                  title: updateEventDto.title ?? existingEvent.title,
                  eventType: updateEventDto.eventType ?? existingEvent.eventType,
                }),
              }
            : {}),
      },
      include: {
        _count: {
          select: {
            attendances: true,
            registrations: true,
          },
        },
      },
    });

    if (userId && Object.keys(changedFields).length > 0) {
      const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, phone: true } });
      const userEmail = user?.email ?? user?.phone ?? null;
      await this.prisma.eventAuditLog.create({
        data: {
          eventId: event.id,
          action: EventAuditAction.UPDATE,
          userId,
          userEmail: userEmail ?? undefined,
          previousSnapshot: previousSnapshot as Prisma.InputJsonValue,
          changedFields: changedFields as Prisma.InputJsonValue,
          restoredAt: null,
          restoredBy: null,
        },
      });
    }

    return event;
  }

  async remove(id: string, userId?: string) {
    await this.findOne(id);

    // Check if event has attendances or registrations
    const event = await this.prisma.event.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            attendances: true,
            registrations: true,
          },
        },
      },
    });

    const snapshot = event ? (eventToSnapshot(event as Parameters<typeof eventToSnapshot>[0]) as Prisma.InputJsonValue) : null;

    let result: { id: string };
    if (event && (event._count.attendances > 0 || event._count.registrations > 0)) {
      // Soft delete: Update status to CANCELLED
      result = await this.prisma.event.update({
        where: { id },
        data: { status: EventStatus.CANCELLED },
      });
    } else {
      // Hard delete if no dependencies
      result = await this.prisma.event.delete({
        where: { id },
      });
    }

    if (userId && snapshot) {
      const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, phone: true } });
      const userEmail = user?.email ?? user?.phone ?? null;
      await this.prisma.eventAuditLog.create({
        data: {
          eventId: result.id, // for soft delete; for hard delete event no longer exists but we store id in snapshot
          action: EventAuditAction.DELETE,
          userId,
          userEmail: userEmail ?? undefined,
          previousSnapshot: snapshot,
          changedFields: Prisma.JsonNull,
        },
      });
    }

    return result;
  }

  /**
   * Super User only: get event audit log (who created, edited, deleted; what was changed).
   */
  async getAuditLog(limit = 50, offset = 0) {
    const [data, total] = await Promise.all([
      this.prisma.eventAuditLog.findMany({
        orderBy: { performedAt: 'desc' },
        take: limit,
        skip: offset,
        include: {
          user: {
            select: {
              id: true,
              email: true,
              phone: true,
              member: { select: { firstName: true, lastName: true, nickname: true } },
            },
          },
        },
      }),
      this.prisma.eventAuditLog.count(),
    ]);
    return { data, total, limit, offset };
  }

  /**
   * Super User only: revert a DELETE (restore event from snapshot) or an UPDATE (restore previous state).
   */
  async revertAuditEntry(auditLogId: string, revertedBy: string) {
    const entry = await this.prisma.eventAuditLog.findUnique({
      where: { id: auditLogId },
    });
    if (!entry) throw new NotFoundException('Audit log entry not found');
    if (entry.restoredAt) throw new BadRequestException('This change was already reverted');

    if (entry.action === EventAuditAction.DELETE && entry.previousSnapshot) {
      const snap = entry.previousSnapshot as Record<string, unknown>;
      const { id: _oldId, ...rest } = snap;
      await this.prisma.event.create({
        data: {
          title: rest.title as string,
          eventType: rest.eventType as string,
          category: rest.category as string,
          description: (rest.description as string | null) ?? undefined,
          startDate: new Date(rest.startDate as string),
          endDate: new Date(rest.endDate as string),
          startTime: (rest.startTime as string | null) ?? undefined,
          endTime: (rest.endTime as string | null) ?? undefined,
          location: rest.location as string,
          venue: (rest.venue as string | null) ?? undefined,
          status: (rest.status as EventStatus) ?? EventStatus.UPCOMING,
          hasRegistration: (rest.hasRegistration as boolean) ?? false,
          registrationFee: rest.registrationFee != null ? (rest.registrationFee as number) : undefined,
          paymentInstructions: (rest.paymentInstructions as string | null) ?? undefined,
          gcashQrCodeUrl: (rest.gcashQrCodeUrl as string | null) ?? undefined,
          maxParticipants: (rest.maxParticipants as number | null) ?? undefined,
          encounterType: (rest.encounterType as string | null) ?? undefined,
          classNumber: (rest.classNumber as number | null) ?? undefined,
          ministry: (rest.ministry as string | null) ?? undefined,
          isRecurring: (rest.isRecurring as boolean) ?? false,
          recurrencePattern: (rest.recurrencePattern as string | null) ?? undefined,
          recurrenceDays: ((rest.recurrenceDays as string[]) ?? []) as string[],
          recurrenceInterval: (rest.recurrenceInterval as number | null) ?? undefined,
          monthlyType: (rest.monthlyType as string | null) ?? undefined,
          monthlyDayOfMonth: (rest.monthlyDayOfMonth as number | null) ?? undefined,
          monthlyWeekOfMonth: (rest.monthlyWeekOfMonth as number | null) ?? undefined,
          monthlyDayOfWeek: (rest.monthlyDayOfWeek as string | null) ?? undefined,
          recurrenceTemplateId: (rest.recurrenceTemplateId as string | null) ?? undefined,
          cancellationReason: (rest.cancellationReason as string | null) ?? undefined,
          createdById: revertedBy,
        },
      });
    } else if (entry.action === EventAuditAction.UPDATE && entry.eventId && entry.previousSnapshot) {
      const snap = entry.previousSnapshot as Record<string, unknown>;
      await this.prisma.event.update({
        where: { id: entry.eventId },
        data: {
          title: snap.title as string,
          eventType: snap.eventType as string,
          category: snap.category as string,
          description: (snap.description as string | null) ?? null,
          startDate: new Date(snap.startDate as string),
          endDate: new Date(snap.endDate as string),
          startTime: (snap.startTime as string | null) ?? null,
          endTime: (snap.endTime as string | null) ?? null,
          location: snap.location as string,
          venue: (snap.venue as string | null) ?? null,
          status: (snap.status as EventStatus) ?? EventStatus.UPCOMING,
          hasRegistration: (snap.hasRegistration as boolean) ?? false,
          registrationFee: snap.registrationFee != null ? (snap.registrationFee as number) : null,
          paymentInstructions: (snap.paymentInstructions as string | null) ?? null,
          gcashQrCodeUrl: (snap.gcashQrCodeUrl as string | null) ?? null,
          maxParticipants: (snap.maxParticipants as number | null) ?? null,
          ministry: (snap.ministry as string | null) ?? null,
          isRecurring: (snap.isRecurring as boolean) ?? false,
          recurrencePattern: (snap.recurrencePattern as string | null) ?? null,
          recurrenceDays: ((snap.recurrenceDays as string[]) ?? []) as string[],
          recurrenceInterval: (snap.recurrenceInterval as number | null) ?? null,
          monthlyType: (snap.monthlyType as string | null) ?? null,
          monthlyDayOfMonth: (snap.monthlyDayOfMonth as number | null) ?? null,
          monthlyWeekOfMonth: (snap.monthlyWeekOfMonth as number | null) ?? null,
          monthlyDayOfWeek: (snap.monthlyDayOfWeek as string | null) ?? null,
          recurrenceTemplateId: (snap.recurrenceTemplateId as string | null) ?? null,
          cancellationReason: (snap.cancellationReason as string | null) ?? null,
        },
      });
    } else {
      throw new BadRequestException('This audit entry cannot be reverted');
    }

    await this.prisma.eventAuditLog.update({
      where: { id: auditLogId },
      data: { restoredAt: new Date(), restoredBy: revertedBy },
    });
    return { success: true, message: 'Reverted successfully' };
  }

  /**
   * Super User only: find potential duplicate events.
   * Loosened matching rules:
   * - same (normalized) title
   * - same day (UTC date)
   * - same startTime
   * - same ministry OR both community-wide (ministry is null/empty)
   * Venue/location differences are ignored.
   * Returns groups of events that look like duplicates for cleanup.
   */
  async findDuplicates() {
    // Use a DB-side grouping query so this stays fast even with lots of events.
    // Only consider recurring events (duplicates are almost always from recurrence generation).
    type Row = {
      keys: string;
      id: string;
      title: string;
      startDate: Date;
      endDate: Date;
      startTime: string | null;
      endTime: string | null;
      ministry: string | null;
      isRecurring: boolean;
      recurrenceTemplateId: string | null;
      createdAt: Date;
      createdById: string | null;
      createdByEmail: string | null;
      createdByPhone: string | null;
      createdByFirstName: string | null;
      createdByLastName: string | null;
    };

    const rows = await this.prisma.$queryRaw<Row[]>`
      WITH normalized AS (
        SELECT
          e.id,
          e.title,
          e."startDate",
          e."endDate",
          e."startTime",
          e."endTime",
          e.ministry,
          e."isRecurring",
          e."recurrenceTemplateId",
          e."createdAt",
          e."createdById",
          regexp_replace(lower(btrim(e.title)), '\\s+', ' ', 'g') AS norm_title,
          (e."startDate" AT TIME ZONE 'Asia/Manila')::date AS day_manila,
          coalesce(
            nullif(
              regexp_replace(lower(btrim(coalesce(e.ministry, ''))), '\\s+', ' ', 'g'),
              ''
            ),
            'community'
          ) AS norm_ministry,
          coalesce(
            nullif(
              lpad(split_part(coalesce(e."startTime", ''), ':', 1), 2, '0')
              || ':'
              || lpad(split_part(coalesce(e."startTime", ''), ':', 2), 2, '0'),
              ':'
            ),
            ''
          ) AS norm_start_time
        FROM "Event" e
        WHERE e."isRecurring" = true
          AND e."eventKind" != 'SERIES'
          AND (e."eventKind" = 'OCCURRENCE' OR e."recurrenceTemplateId" IS NOT NULL)
      ),
      dup_keys AS (
        SELECT
          norm_title,
          day_manila,
          norm_start_time,
          norm_ministry
        FROM normalized
        GROUP BY norm_title, day_manila, norm_start_time, norm_ministry
        HAVING count(*) > 1
      )
      SELECT
        (n.norm_title || '|' || n.day_manila::text || '|' || n.norm_start_time || '|' || n.norm_ministry) AS keys,
        n.id,
        n.title,
        n."startDate" as "startDate",
        n."endDate" as "endDate",
        n."startTime" as "startTime",
        n."endTime" as "endTime",
        n.ministry,
        n."isRecurring" as "isRecurring",
        n."recurrenceTemplateId" as "recurrenceTemplateId",
        n."createdAt" as "createdAt",
        u.id as "createdById",
        u.email as "createdByEmail",
        u.phone as "createdByPhone",
        m."firstName" as "createdByFirstName",
        m."lastName" as "createdByLastName"
      FROM normalized n
      JOIN dup_keys d
        ON d.norm_title = n.norm_title
       AND d.day_manila = n.day_manila
       AND d.norm_start_time = n.norm_start_time
       AND d.norm_ministry = n.norm_ministry
      LEFT JOIN "User" u ON u.id = n."createdById"
      LEFT JOIN "Member" m ON m."userId" = u.id
      ORDER BY n."startDate" ASC, n."createdAt" ASC
    `;

    const byKey = new Map<string, any[]>();
    for (const r of rows) {
      if (!byKey.has(r.keys)) byKey.set(r.keys, []);
      byKey.get(r.keys)!.push({
        id: r.id,
        title: r.title,
        startDate: r.startDate,
        endDate: r.endDate,
        startTime: r.startTime,
        endTime: r.endTime,
        location: '', // not used for grouping anymore; UI can still display from events list elsewhere
        isRecurring: r.isRecurring,
        recurrenceTemplateId: r.recurrenceTemplateId,
        createdAt: r.createdAt,
        createdBy: r.createdById
          ? {
              id: r.createdById,
              email: r.createdByEmail,
              phone: r.createdByPhone,
              member:
                r.createdByFirstName || r.createdByLastName
                  ? { firstName: r.createdByFirstName, lastName: r.createdByLastName }
                  : null,
            }
          : null,
      });
    }

    const groups = Array.from(byKey.entries()).map(([keys, list]) => ({ keys, events: list }));
    return { groups };
  }

  /**
   * Super User only: correct all duplicate groups by retaining one event per group and deleting the rest.
   * For each duplicate event that has check-ins, merges those attendances into the retained event (so no attendance is lost), then removes the duplicate.
   */
  async correctAllDuplicates(userId?: string): Promise<{ groupsProcessed: number; eventsRemoved: number; attendancesMerged: number; registrationsMerged: number; candidatesMerged: number }> {
    const { groups } = await this.findDuplicates();
    let eventsRemoved = 0;
    let attendancesMerged = 0;
    let registrationsMerged = 0;
    let candidatesMerged = 0;

    for (const group of groups) {
      const events = group.events as Array<{ 
        id: string; 
        createdAt: Date;
        recurrenceTemplateId: string | null;
      }>;
      if (events.length < 2) continue;

      // Safety harden: Check if any event in this group is a SERIES template.
      // This should not happen due to findDuplicates exclusion, but if it does, skip the group.
      const fullEvents = await this.prisma.event.findMany({
        where: { id: { in: events.map(e => e.id) } },
        select: { id: true, eventKind: true, createdAt: true, recurrenceTemplateId: true },
      });
      
      const hasSeries = fullEvents.some(e => e.eventKind === EventKind.SERIES);
      if (hasSeries) {
        console.warn(`[correctAllDuplicates] Skipping group containing SERIES template: ${fullEvents.map(e => e.id).join(', ')}`);
        continue;
      }

      // Canonical retention order:
      // 1. Prefer OCCURRENCE with recurrenceTemplateId (proper occurrence)
      // 2. Otherwise, prefer earliest createdAt
      const sorted = [...fullEvents].sort((a, b) => {
        // Prefer occurrences with recurrenceTemplateId over legacy rows
        const aHasTemplate = a.recurrenceTemplateId ? 1 : 0;
        const bHasTemplate = b.recurrenceTemplateId ? 1 : 0;
        if (aHasTemplate !== bHasTemplate) {
          return bHasTemplate - aHasTemplate; // Prefer rows with template
        }
        // Otherwise, prefer earliest createdAt
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });
      
      const retainId = sorted[0].id;
      const duplicateIds = sorted.slice(1).map((e) => e.id);

      for (const duplicateId of duplicateIds) {
        const merged = await this.prisma.$transaction(async (tx) => {
          return this.mergeDuplicateEventIntoCanonical(tx, retainId, duplicateId, userId);
        });
        attendancesMerged += merged.attendancesMerged;
        registrationsMerged += merged.registrationsMerged;
        candidatesMerged += merged.candidatesMerged;
        eventsRemoved += merged.eventsRemoved;
      }
    }

    return { groupsProcessed: groups.length, eventsRemoved, attendancesMerged, registrationsMerged, candidatesMerged };
  }

  private normalizeNameToken(value?: string | null): string {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  private normalizePhoneToken(value?: string | null): string {
    return String(value || '').replace(/\D+/g, '');
  }

  private normalizeEmailToken(value?: string | null): string {
    return String(value || '').trim().toLowerCase();
  }

  private mergeText(a?: string | null, b?: string | null): string {
    const first = String(a || '').trim();
    const second = String(b || '').trim();
    if (!first) return second;
    if (!second) return first;
    if (first.includes(second)) return first;
    if (second.includes(first)) return second;
    return `${first}\n${second}`;
  }

  private paymentStatusRank(status?: string | null): number {
    switch (status) {
      case 'PAID':
        return 4;
      case 'REFUNDED':
        return 3;
      case 'PENDING':
        return 2;
      case 'CANCELLED':
      default:
        return 1;
    }
  }

  private candidateStatusRank(status?: string | null): number {
    switch (status) {
      case 'REGISTERED':
        return 4;
      case 'CLAIMED':
        return 3;
      case 'IMPORTED':
        return 2;
      case 'REJECTED':
      default:
        return 1;
    }
  }

  private async mergeDuplicateEventIntoCanonical(
    tx: Prisma.TransactionClient,
    retainId: string,
    duplicateId: string,
    userId?: string,
  ): Promise<{ eventsRemoved: number; attendancesMerged: number; registrationsMerged: number; candidatesMerged: number }> {
    let attendancesMerged = 0;
    let registrationsMerged = 0;
    let candidatesMerged = 0;

    // Safety harden: Never merge-away or delete a SERIES template.
    // This is a defensive check; correctAllDuplicates should already filter these out.
    const duplicateEvent = await tx.event.findUnique({
      where: { id: duplicateId },
      select: { id: true, eventKind: true, title: true },
    });
    
    if (duplicateEvent?.eventKind === EventKind.SERIES) {
      console.error(`[mergeDuplicateEventIntoCanonical] Attempted to delete SERIES template ${duplicateEvent.id} (${duplicateEvent.title}). Aborting merge.`);
      throw new BadRequestException('Cannot delete a SERIES template as part of duplicate correction');
    }
    
    const retainEvent = await tx.event.findUnique({
      where: { id: retainId },
      select: { id: true, eventKind: true, title: true },
    });
    
    if (retainEvent?.eventKind === EventKind.SERIES) {
      console.error(`[mergeDuplicateEventIntoCanonical] Attempted to merge into SERIES template ${retainEvent.id} (${retainEvent.title}). Aborting merge.`);
      throw new BadRequestException('Cannot merge into a SERIES template');
    }

    const insertedAttendances = await tx.$executeRaw`
      INSERT INTO "Attendance" ("id", "memberId", "eventId", "sessionSlot", "checkInTime", "method", "createdAt")
      SELECT gen_random_uuid(), a."memberId", ${retainId}, COALESCE(a."sessionSlot", ''), a."checkInTime", a."method", now()
      FROM "Attendance" a
      WHERE a."eventId" = ${duplicateId}
      ON CONFLICT ("memberId", "eventId", "sessionSlot") DO NOTHING
    `;
    attendancesMerged += Number(insertedAttendances || 0);
    await tx.attendance.deleteMany({ where: { eventId: duplicateId } });

    const duplicateRegs = await tx.eventRegistration.findMany({
      where: { eventId: duplicateId },
      orderBy: { createdAt: 'asc' },
    });
    const retainedRegs = await tx.eventRegistration.findMany({
      where: { eventId: retainId },
      orderBy: { createdAt: 'asc' },
    });

    for (const src of duplicateRegs) {
      const target = retainedRegs.find((r) => {
        if (src.memberId && r.memberId) return r.memberId === src.memberId;
        if (!src.memberId && !r.memberId) {
          return (
            r.registrationType === src.registrationType &&
            this.normalizeNameToken(r.firstName) === this.normalizeNameToken(src.firstName) &&
            this.normalizeNameToken(r.lastName) === this.normalizeNameToken(src.lastName) &&
            this.normalizePhoneToken(r.phone) === this.normalizePhoneToken(src.phone) &&
            this.normalizeEmailToken(r.email) === this.normalizeEmailToken(src.email)
          );
        }
        return false;
      });

      if (!target) {
        await tx.eventRegistration.update({
          where: { id: src.id },
          data: { eventId: retainId },
        });
        retainedRegs.push({ ...src, eventId: retainId });
        registrationsMerged++;
        continue;
      }

      const mergedNotes = this.mergeText(target.notes, src.notes);
      const betterStatus =
        this.paymentStatusRank(src.paymentStatus) > this.paymentStatusRank(target.paymentStatus)
          ? src.paymentStatus
          : target.paymentStatus;

      await tx.eventRegistration.update({
        where: { id: target.id },
        data: {
          paymentStatus: betterStatus,
          paymentAmount: target.paymentAmount ?? src.paymentAmount,
          paymentReference: target.paymentReference || src.paymentReference || null,
          notes: mergedNotes || null,
          emergencyContact: target.emergencyContact || src.emergencyContact || null,
          roomAssignment: target.roomAssignment || src.roomAssignment || null,
          memberCommunityId: target.memberCommunityId || src.memberCommunityId || null,
        },
      });

      await tx.eventCandidate.updateMany({
        where: { registrationId: src.id },
        data: { registrationId: target.id, eventId: retainId },
      });

      await tx.eventRegistration.delete({ where: { id: src.id } });
      registrationsMerged++;
    }

    const duplicateCandidates = await tx.eventCandidate.findMany({
      where: { eventId: duplicateId },
      orderBy: { updatedAt: 'desc' },
    });
    for (const c of duplicateCandidates) {
      const existing = await tx.eventCandidate.findFirst({
        where: {
          eventId: retainId,
          candidateClassNorm: c.candidateClassNorm,
          familyNameNorm: c.familyNameNorm,
          firstNameNorm: c.firstNameNorm,
          cleanMobile: c.cleanMobile,
        },
      });

      if (!existing) {
        await tx.eventCandidate.update({
          where: { id: c.id },
          data: { eventId: retainId },
        });
        candidatesMerged++;
        continue;
      }

      const mergedStatus =
        this.candidateStatusRank(c.status) > this.candidateStatusRank(existing.status)
          ? c.status
          : existing.status;
      await tx.eventCandidate.update({
        where: { id: existing.id },
        data: {
          status: mergedStatus,
          memberId: existing.memberId || c.memberId,
          registrationId: existing.registrationId || c.registrationId,
          classGroup: existing.classGroup || c.classGroup,
          classShepherds: existing.classShepherds || c.classShepherds,
          mobileNumber: existing.mobileNumber || c.mobileNumber,
          cleanMobile: existing.cleanMobile || c.cleanMobile,
          cmpATaken: existing.cmpATaken || c.cmpATaken,
          claimedAt: existing.claimedAt || c.claimedAt,
          registeredAt: existing.registeredAt || c.registeredAt,
          notes: this.mergeText(existing.notes, c.notes) || null,
        },
      });
      await tx.eventCandidate.delete({ where: { id: c.id } });
      candidatesMerged++;
    }

    const dupAssignments = await tx.eventClassShepherd.findMany({ where: { eventId: duplicateId } });
    for (const assignment of dupAssignments) {
      const existingAssignment = await tx.eventClassShepherd.findFirst({
        where: {
          eventId: retainId,
          userId: assignment.userId,
          encounterType: assignment.encounterType,
          classNumber: assignment.classNumber,
        },
      });
      if (!existingAssignment) {
        await tx.eventClassShepherd.create({
          data: {
            eventId: retainId,
            userId: assignment.userId,
            encounterType: assignment.encounterType,
            classNumber: assignment.classNumber,
            assignedBy: userId || assignment.assignedBy,
          },
        });
      }
    }

    const duplicateAccount = await tx.eventAccount.findUnique({ where: { eventId: duplicateId } });
    if (duplicateAccount) {
      const retainedAccount = await tx.eventAccount.findUnique({ where: { eventId: retainId } });
      if (!retainedAccount) {
        await tx.eventAccount.update({
          where: { id: duplicateAccount.id },
          data: { eventId: retainId },
        });
      } else {
        await tx.incomeEntry.updateMany({ where: { accountId: duplicateAccount.id }, data: { accountId: retainedAccount.id } });
        await tx.expenseEntry.updateMany({ where: { accountId: duplicateAccount.id }, data: { accountId: retainedAccount.id } });
        await tx.adjustmentEntry.updateMany({ where: { accountId: duplicateAccount.id }, data: { accountId: retainedAccount.id } });
        await tx.cashAdvance.updateMany({ where: { accountId: duplicateAccount.id }, data: { accountId: retainedAccount.id } });
        await tx.monitoredDisbursement.updateMany({ where: { accountId: duplicateAccount.id }, data: { accountId: retainedAccount.id } });
        await tx.eventAccount.delete({ where: { id: duplicateAccount.id } });
      }
    }

    await tx.event.delete({ where: { id: duplicateId } });
    return { eventsRemoved: 1, attendancesMerged, registrationsMerged, candidatesMerged };
  }

  async regenerateQRCode(id: string) {
    await this.findOne(id);
    return this.generateQRCode(id);
  }

  private async generateQRCode(eventId: string): Promise<string> {
    try {
      // Generate QR code data - include both JSON format and URL format
      // URL format allows direct access to public check-in page
      // In development, try to use local network IP if available, otherwise use localhost
      let baseUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
      
      // In development mode, try to detect local network IP for phone scanning
      if (process.env.NODE_ENV !== 'production' && baseUrl.includes('localhost')) {
        // Check if LOCAL_IP is set in environment
        const localIp = process.env.LOCAL_IP;
        if (localIp) {
          baseUrl = `http://${localIp}:3000`;
        }
        // Otherwise, keep localhost (user can set LOCAL_IP env var if needed)
      }
      
      // Ensure baseUrl has protocol
      if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
        baseUrl = `http://${baseUrl}`;
      }
      
      const publicCheckInUrl = `${baseUrl}/checkin/${eventId}`;
      
      // Log the URL being encoded (for debugging)
      console.log('📱 Generating QR code with URL:', publicCheckInUrl);
      
      // Generate QR code as data URL
      // The qrcode library automatically detects URLs and encodes them properly
      const qrCodeDataUrl = await QRCode.toDataURL(publicCheckInUrl, {
        errorCorrectionLevel: 'H', // Higher error correction for better scanning
        type: 'image/png',
        width: 300,
        margin: 2, // Increased margin for better scanning
        color: {
          dark: '#000000', // Pure black
          light: '#FFFFFF', // Pure white
        },
      });

      // Upload to BunnyCDN if configured, otherwise use data URL
      let qrCodeUrl: string;
      if (this.bunnyCDN.isConfigured()) {
        try {
          qrCodeUrl = await this.bunnyCDN.uploadQRCode(
            qrCodeDataUrl,
            'event',
            eventId,
          );
        } catch (error) {
          // Fallback to data URL if BunnyCDN upload fails
          console.warn('BunnyCDN upload failed, using data URL:', error);
          qrCodeUrl = qrCodeDataUrl;
        }
      } else {
        // Use data URL if BunnyCDN is not configured
        qrCodeUrl = qrCodeDataUrl;
      }

      // Update event with QR code URL
      await this.prisma.event.update({
        where: { id: eventId },
        data: { qrCodeUrl },
      });

      return qrCodeUrl;
    } catch (error) {
      console.error('Error generating QR code:', error);
      throw new BadRequestException('Failed to generate QR code');
    }
  }

  async updateEventStatuses() {
    const nowMs = Date.now();
    if (nowMs - this.lastStatusUpdateAt < EventsService.STATUS_UPDATE_DEBOUNCE_MS) {
      return { message: 'Event statuses recently updated', updated: 0 };
    }
    this.lastStatusUpdateAt = nowMs;

    const now = new Date();

    // Get all events that need status updates
    const eventsToCheck = await this.prisma.event.findMany({
      where: {
        status: { in: [EventStatus.UPCOMING, EventStatus.ONGOING] },
      },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        startTime: true,
        endTime: true,
        status: true,
      },
    });

    // Calculate actual start and end datetimes for each event
    const updates: Array<{ id: string; newStatus: EventStatus }> = [];

    for (const event of eventsToCheck) {
      // Combine date with time if time exists
      let actualStartDate = new Date(event.startDate);
      let actualEndDate = new Date(event.endDate);

      // If startTime exists, combine it with startDate
      if (event.startTime) {
        // Parse time string (handles both "HH:MM" and "HH:MM:SS" formats)
        const timeParts = event.startTime.split(':');
        const hours = parseInt(timeParts[0], 10);
        const minutes = parseInt(timeParts[1] || '0', 10);
        actualStartDate = new Date(event.startDate);
        actualStartDate.setHours(hours, minutes, 0, 0);
      }

      // If endTime exists, combine it with endDate
      if (event.endTime) {
        // Parse time string (handles both "HH:MM" and "HH:MM:SS" formats)
        const timeParts = event.endTime.split(':');
        const hours = parseInt(timeParts[0], 10);
        const minutes = parseInt(timeParts[1] || '0', 10);
        actualEndDate = new Date(event.endDate);
        actualEndDate.setHours(hours, minutes, 0, 0);
      }

      // Determine new status
      if (actualEndDate < now) {
        // Event has ended
        if (event.status !== EventStatus.COMPLETED) {
          updates.push({ id: event.id, newStatus: EventStatus.COMPLETED });
        }
      } else if (actualStartDate <= now && actualEndDate >= now) {
        // Event is currently ongoing
        if (event.status !== EventStatus.ONGOING) {
          updates.push({ id: event.id, newStatus: EventStatus.ONGOING });
        }
      }
      // If event hasn't started yet, keep it as UPCOMING (no update needed)
    }

    // Batch update events by target status
    const idsByStatus = new Map<EventStatus, string[]>();
    for (const update of updates) {
      const ids = idsByStatus.get(update.newStatus) ?? [];
      ids.push(update.id);
      idsByStatus.set(update.newStatus, ids);
    }
    for (const [status, ids] of idsByStatus) {
      await this.prisma.event.updateMany({
        where: { id: { in: ids } },
        data: { status },
      });
    }

    return { 
      message: 'Event statuses updated successfully',
      updated: updates.length,
    };
  }

  /**
   * Check if an event is an Encounter Event
   */
  private isEncounterEvent(event: { category?: string; eventType?: string; title?: string }): boolean {
    const encounterCategories = [
      'Marriage Encounter',
      'Singles Encounter',
      'Solo Parents Encounter',
      'Family Encounter',
      'Youth Encounter',
    ];

    const encounterTypes = ['ME', 'SE', 'SPE', 'FE', 'YE', 'ENCOUNTER'];

    if (event.category && encounterCategories.includes(event.category)) {
      return true;
    }

    if (event.eventType && encounterTypes.includes(event.eventType.toUpperCase())) {
      return true;
    }

    if (event.title && event.title.toLowerCase().includes('encounter')) {
      return true;
    }

    return false;
  }

  /**
   * Assign a Class Shepherd to an Encounter Event for a specific encounter class
   */
  async assignClassShepherd(
    eventId: string,
    assignDto: AssignClassShepherdDto,
    assignedBy: string,
  ) {
    // Verify event exists
    const event = await this.findOne(eventId);

    // Check if event is an Encounter Event
    if (!this.isEncounterEvent(event)) {
      throw new BadRequestException(
        'Class Shepherd assignment is only available for Encounter Events',
      );
    }

    // Verify user exists and has CLASS_SHEPHERD role
    const user = await this.prisma.user.findUnique({
      where: { id: assignDto.userId },
      include: { member: true },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${assignDto.userId} not found`);
    }

    if (user.role !== UserRole.CLASS_SHEPHERD) {
      throw new BadRequestException(
        `User must have CLASS_SHEPHERD role. Current role: ${user.role}`,
      );
    }

    // Check if user is already assigned to this event and class
    const existingAssignment = await this.prisma.eventClassShepherd.findUnique({
      where: {
        eventId_userId_encounterType_classNumber: {
          eventId,
          userId: assignDto.userId,
          encounterType: assignDto.encounterType.toUpperCase(),
          classNumber: assignDto.classNumber,
        },
      },
    });

    if (existingAssignment) {
      throw new BadRequestException(
        `User is already assigned as Class Shepherd for ${assignDto.encounterType} Class ${assignDto.classNumber} in this event`,
      );
    }

    // Check current count of shepherds for this event and class (max 4)
    const currentShepherds = await this.prisma.eventClassShepherd.count({
      where: {
        eventId,
        encounterType: assignDto.encounterType.toUpperCase(),
        classNumber: assignDto.classNumber,
      },
    });

    if (currentShepherds >= 4) {
      throw new BadRequestException(
        `Maximum of 4 Class Shepherds allowed per encounter class. Current count: ${currentShepherds}`,
      );
    }

    // Create assignment
    const assignment = await this.prisma.eventClassShepherd.create({
      data: {
        eventId,
        userId: assignDto.userId,
        encounterType: assignDto.encounterType.toUpperCase(),
        classNumber: assignDto.classNumber,
        assignedBy,
      },
      include: {
        user: {
          include: {
            member: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                nickname: true,
                communityId: true,
              },
            },
          },
        },
      },
    });

    return assignment;
  }

  /**
   * Remove a Class Shepherd assignment from an Encounter Event
   */
  async removeClassShepherd(
    eventId: string,
    assignmentId: string,
  ) {
    // Verify assignment exists and belongs to this event
    const assignment = await this.prisma.eventClassShepherd.findUnique({
      where: { id: assignmentId },
    });

    if (!assignment) {
      throw new NotFoundException(`Class Shepherd assignment not found`);
    }

    if (assignment.eventId !== eventId) {
      throw new BadRequestException(
        'Assignment does not belong to this event',
      );
    }

    // Delete assignment
    await this.prisma.eventClassShepherd.delete({
      where: { id: assignmentId },
    });

    return { message: 'Class Shepherd assignment removed successfully' };
  }

  /**
   * Get all Class Shepherd assignments for an event
   */
  async getClassShepherds(eventId: string) {
    // Verify event exists
    await this.findOne(eventId);

    const assignments = await this.prisma.eventClassShepherd.findMany({
      where: { eventId },
      include: {
        user: {
          include: {
            member: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                nickname: true,
                communityId: true,
                encounterType: true,
                classNumber: true,
              },
            },
          },
        },
      },
      orderBy: [
        { encounterType: 'asc' },
        { classNumber: 'asc' },
        { createdAt: 'asc' },
      ],
    });

    // Group by encounter class
    const grouped = assignments.reduce((acc, assignment) => {
      const key = `${assignment.encounterType}-${assignment.classNumber}`;
      if (!acc[key]) {
        acc[key] = {
          encounterType: assignment.encounterType,
          classNumber: assignment.classNumber,
          shepherds: [],
        };
      }
      acc[key].shepherds.push(assignment);
      return acc;
    }, {} as Record<string, { encounterType: string; classNumber: number; shepherds: typeof assignments }>);

    return {
      assignments,
      grouped: Object.values(grouped),
    };
  }

  /**
   * Get Class Shepherd assignments for a specific encounter class in an event
   */
  async getClassShepherdsByClass(
    eventId: string,
    encounterType: string,
    classNumber: number,
  ) {
    // Verify event exists
    await this.findOne(eventId);

    const assignments = await this.prisma.eventClassShepherd.findMany({
      where: {
        eventId,
        encounterType: encounterType.toUpperCase(),
        classNumber,
      },
      include: {
        user: {
          include: {
            member: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                nickname: true,
                communityId: true,
                encounterType: true,
                classNumber: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return assignments;
  }

  private assertCoordinatorCanMutateEvent(
    event: { ministry?: string | null },
    userRole?: string,
    userMinistry?: string | null,
  ) {
    const result = coordinatorCanMutateEvent(userRole, userMinistry, event.ministry);
    if (!result.allowed) {
      throw new ForbiddenException(result.reason);
    }
  }

  /**
   * Cancel an event
   */
  async cancel(
    id: string,
    cancelEventDto: CancelEventDto,
    user?: { role: string; ministry?: string | null },
  ) {
    const event = await this.findOne(id);

    this.assertCoordinatorCanMutateEvent(event, user?.role, user?.ministry);

    if (event.status === 'CANCELLED') {
      throw new BadRequestException('Event is already cancelled');
    }

    if (event.status === 'COMPLETED') {
      throw new BadRequestException('Cannot cancel a completed event');
    }

    const updatedEvent = await this.prisma.event.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        cancellationReason: cancelEventDto.cancellationReason || null,
      },
      include: {
        _count: {
          select: {
            registrations: true,
            attendances: true,
          },
        },
      },
    });

    return updatedEvent;
  }

  /**
   * BLD Event Standards v1: Ensure Community Worship SERIES exists and generate 24 weeks of occurrences.
   * Super User / Administrator only.
   * Creates the CW series template if missing, then generates future occurrences with:
   * - Every Tuesday 19:00-21:00 Manila time
   * - 1st & 3rd Tuesday: occurrenceSubtype "Holy Mass"
   * - Skip Dec 24 - Jan 1 blackout period
   */
  async ensureCommunityWorshipSeries(createdById?: string): Promise<{ 
    seriesId: string; 
    seriesCreated: boolean; 
    occurrencesGenerated: number 
  }> {
    // Check if Community Worship SERIES already exists
    let cwSeries = await this.prisma.event.findFirst({
      where: {
        eventKind: EventKind.SERIES,
        category: 'Community Worship',
        title: 'Community Worship',
      },
    });

    let seriesCreated = false;
    if (!cwSeries) {
      // Create Community Worship SERIES template
      // Use next Tuesday 19:00 Manila as anchor date
      const now = new Date();
      const nextTuesday = getNextWeekdayManila(now, 2, 19, 0); // Tuesday = 2, 19:00
      const endTime = getNextWeekdayManila(now, 2, 21, 0); // Same Tuesday, 21:00

      cwSeries = await this.prisma.event.create({
        data: {
          title: 'Community Worship',
          eventType: 'Worship',
          category: 'Community Worship',
          description: 'Weekly Community Worship gathering. 1st & 3rd Tuesday includes Holy Mass.',
          startDate: nextTuesday,
          endDate: endTime,
          startTime: '19:00',
          endTime: '21:00',
          location: DEFAULT_EVENT_LOCATION,
          venue: DEFAULT_EVENT_MAIN_HALL_VENUE,
          status: EventStatus.UPCOMING,
          hasRegistration: false,
          ministry: null, // General / all ministries
          isRecurring: true,
          recurrencePattern: 'weekly',
          recurrenceDays: ['tuesday'],
          recurrenceInterval: 1,
          eventKind: EventKind.SERIES,
          seriesCode: EventSeriesCode.CW,
          createdById: createdById || null,
        },
      });
      seriesCreated = true;
    }

    // Generate 24 weeks of occurrences
    const occurrencesGenerated = await this.generateRecurringOccurrences(
      cwSeries.id,
      RECURRING_OCCURRENCE_WEEKS_AHEAD,
    );

    return {
      seriesId: cwSeries.id,
      seriesCreated,
      occurrencesGenerated,
    };
  }

  /**
   * BLD Event Standards v1 - Phase 3: Ensure Word Sharing Circle (WSC) SERIES exists for a ministry.
   * Creates WSC series with title "WSC - {Official Ministry Name}" if missing.
   * Validates ministry against MINISTRIES_BY_APOSTOLATE.
   * Rejects if a second active WSC series exists for the same ministry.
   * Generates 24 weeks of occurrences.
   * 
   * Role gates:
   * - SUPER_USER, ADMINISTRATOR, DCS: can create for any ministry
   * - MINISTRY_COORDINATOR: can only create for their own ministry
   */
  async ensureWscSeries(
    ministry: string,
    schedule: {
      recurrenceDays: string[];
      startTime: string;
      endTime: string;
      location: string;
      venue: string;
    },
    createdById: string,
    userMinistry?: string,
    userRole?: string,
  ): Promise<{ 
    seriesId: string; 
    seriesCreated: boolean; 
    occurrencesGenerated: number 
  }> {
    // Validate ministry against official roster
    const allMinistries = Object.values(MINISTRIES_BY_APOSTOLATE).flat();
    const normalizedMinistry = ministry.trim();
    const officialMinistry = allMinistries.find(m => m === normalizedMinistry);
    
    if (!officialMinistry) {
      throw new BadRequestException(
        `Invalid ministry. Must be one of the 30 official ministries from MINISTRIES_BY_APOSTOLATE.`
      );
    }

    // Check if user has permission for this ministry (MINISTRY_COORDINATOR check)
    if (userRole === UserRole.MINISTRY_COORDINATOR) {
      if (userMinistry !== officialMinistry) {
        throw new ForbiddenException(
          `Ministry Coordinators can only create WSC series for their own ministry (${userMinistry})`
        );
      }
    }

    // Check if active WSC SERIES already exists for this ministry
    const existingWscSeries = await this.prisma.event.findMany({
      where: {
        eventKind: EventKind.SERIES,
        category: 'Word Sharing Circle',
        ministry: officialMinistry,
        status: { in: [EventStatus.UPCOMING, EventStatus.ONGOING] },
      },
    });

    if (existingWscSeries.length > 0) {
      throw new BadRequestException(
        `A WSC series already exists for ${officialMinistry}. Each ministry can have at most one active WSC series.`
      );
    }

    // Compute title: "WSC - {Official Ministry Name}"
    const title = `WSC - ${officialMinistry}`;

    // Calculate next occurrence date based on first recurrence day
    const now = new Date();
    const nowManila = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Manila' }));
    const dayOfWeek = nowManila.getDay();
    
    // Map day names to numbers (0 = Sunday, 6 = Saturday)
    const dayMap: Record<string, number> = {
      sunday: 0,
      monday: 1,
      tuesday: 2,
      wednesday: 3,
      thursday: 4,
      friday: 5,
      saturday: 6,
    };
    
    const firstDayName = schedule.recurrenceDays[0].toLowerCase();
    const targetDay = dayMap[firstDayName];
    
    if (targetDay === undefined) {
      throw new BadRequestException(`Invalid day: ${schedule.recurrenceDays[0]}`);
    }
    
    // Calculate days until next occurrence of target day
    const daysUntilTarget = (targetDay - dayOfWeek + 7) % 7 || 7;
    const nextOccurrence = new Date(nowManila);
    nextOccurrence.setDate(nowManila.getDate() + daysUntilTarget);
    
    // Parse start and end times
    const [startHour, startMinute] = schedule.startTime.split(':').map(Number);
    const [endHour, endMinute] = schedule.endTime.split(':').map(Number);
    
    nextOccurrence.setHours(startHour, startMinute, 0, 0);
    const endTime = new Date(nextOccurrence);
    endTime.setHours(endHour, endMinute, 0, 0);

    // Create WSC SERIES template
    const wscSeries = await this.prisma.event.create({
      data: {
        title,
        eventType: 'Worship',
        category: 'Word Sharing Circle',
        description: `Weekly Word Sharing Circle for ${officialMinistry}.`,
        startDate: nextOccurrence,
        endDate: endTime,
        startTime: schedule.startTime,
        endTime: schedule.endTime,
        location: schedule.location,
        venue: schedule.venue,
        status: EventStatus.UPCOMING,
        hasRegistration: false,
        ministry: officialMinistry,
        isRecurring: true,
        recurrencePattern: 'weekly',
        recurrenceDays: schedule.recurrenceDays,
        recurrenceInterval: 1,
        eventKind: EventKind.SERIES,
        seriesCode: EventSeriesCode.WSC,
        createdById,
      },
    });

    // Generate 24 weeks of occurrences
    const occurrencesGenerated = await this.generateRecurringOccurrences(
      wscSeries.id,
      RECURRING_OCCURRENCE_WEEKS_AHEAD,
    );

    return {
      seriesId: wscSeries.id,
      seriesCreated: true,
      occurrencesGenerated,
    };
  }

  /**
   * BLD Event Standards v1 - Phase 4: Create a one-off annual program from the catalog.
   * Programs: Marriage Encounter, Singles Encounter, Solo Parents Encounter, Youth Encounter, Family Enrichment, LSS Weekend.
   * Uses official titles with optional serialNumber (no dates in title).
   * 
   * Role gates: SUPER_USER, ADMINISTRATOR, DCS
   */
  async createOneOffProgram(
    programKey: string,
    data: {
      startDate: string;
      endDate: string;
      startTime?: string;
      endTime?: string;
      serialNumber?: number;
      location?: string;
      venue?: string;
      classNumber?: number;
    },
    createdById?: string,
  ): Promise<{ eventId: string; title: string }> {
    const { ANNUAL_PROGRAMS_CATALOG } = await import('./event-standards-v1-phase4.helpers');
    
    // Validate program key
    const program = ANNUAL_PROGRAMS_CATALOG[programKey as keyof typeof ANNUAL_PROGRAMS_CATALOG];
    if (!program) {
      throw new BadRequestException(
        `Invalid program key. Must be one of: ${Object.keys(ANNUAL_PROGRAMS_CATALOG).join(', ')}`
      );
    }

    // Compute title: official title + optional serialNumber
    let title: string = program.title;
    if (data.serialNumber) {
      title = `${program.title} ${data.serialNumber}`;
    }

    // Check for duplicates (same title, year)
    const startDate = new Date(data.startDate);
    const year = startDate.getUTCFullYear();
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59));

    const existingEvent = await this.prisma.event.findFirst({
      where: {
        title,
        startDate: { gte: yearStart, lte: yearEnd },
        status: { in: [EventStatus.UPCOMING, EventStatus.ONGOING] },
      },
    });

    if (existingEvent) {
      throw new BadRequestException(
        `Event "${title}" already exists for ${year}. Please use a different serial number or date.`
      );
    }

    // Create the event
    const event = await this.prisma.event.create({
      data: {
        title,
        eventType: program.eventType || 'Program',
        category: program.category,
        description: program.description,
        startDate: new Date(data.startDate),
        endDate: new Date(data.endDate),
        startTime: data.startTime || null,
        endTime: data.endTime || null,
        location: data.location || DEFAULT_EVENT_LOCATION,
        venue: data.venue || (data.location ? null : DEFAULT_EVENT_VENUE),
        status: EventStatus.UPCOMING,
        hasRegistration: true, // Annual programs typically require registration
        encounterType: ('encounterType' in program ? program.encounterType : null) || null,
        classNumber: data.classNumber || null,
        serialNumber: data.serialNumber || null,
        eventKind: EventKind.ONE_OFF,
        isRecurring: false,
        ministry: null, // General / community-wide
        createdById: createdById || null,
      },
    });

    // Generate QR code
    if (event.id) {
      await this.generateQRCode(event.id);
    }

    // Audit log
    if (createdById) {
      const user = await this.prisma.user.findUnique({ where: { id: createdById }, select: { email: true, phone: true } });
      const userEmail = user?.email ?? user?.phone ?? null;
      await this.prisma.eventAuditLog.create({
        data: {
          eventId: event.id,
          action: EventAuditAction.CREATE,
          userId: createdById,
          userEmail: userEmail ?? undefined,
          previousSnapshot: Prisma.JsonNull,
          changedFields: Prisma.JsonNull,
        },
      });
    }

    return { eventId: event.id, title: event.title };
  }

  /**
   * BLD Event Standards v1 - Phase 4: Ensure LSS Shepherding track exists.
   * Creates Salubungan + Shepherding Sessions 1-6.
   * Time: 20:00-21:00 Manila (right after CW, which is shortened to 19:00-20:00 if CW exists same night).
   * Idempotent: does not duplicate if already generated for that LSS year.
   * 
   * Role gates: SUPER_USER, ADMINISTRATOR
   */
  async ensureLssShepherdingTrack(
    lssWeekendDate: Date,
    year: number,
    location: string = DEFAULT_EVENT_LOCATION,
    venue: string = DEFAULT_EVENT_MAIN_HALL_VENUE,
    createdById?: string,
  ): Promise<{ eventsCreated: number; sessionTitles: string[] }> {
    const {
      calculateLssShepherdingDates,
    } = await import('./event-standards-v1-phase4.helpers');

    // Calculate all shepherding dates (Salubungan + 6 sessions)
    const shepherdingDates = calculateLssShepherdingDates(lssWeekendDate, year);
    
    const sessionTitles: string[] = [];
    let eventsCreated = 0;

    // Check if LSS Shepherding for this year already exists
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59));
    
    const existingSalubungan = await this.prisma.event.findFirst({
      where: {
        title: 'LSS Salubungan',
        startDate: { gte: yearStart, lte: yearEnd },
        status: { in: [EventStatus.UPCOMING, EventStatus.ONGOING, EventStatus.COMPLETED] },
      },
    });

    if (existingSalubungan) {
      // Already exists, don't duplicate
      return { eventsCreated: 0, sessionTitles: [] };
    }

    // Create Salubungan
    const salubunganDate = shepherdingDates[0];
    const salubunganStart = new Date(salubunganDate);
    salubunganStart.setUTCHours(20, 0, 0, 0);
    const salubunganEnd = new Date(salubunganDate);
    salubunganEnd.setUTCHours(21, 0, 0, 0);

    await this.prisma.event.create({
      data: {
        title: 'LSS Salubungan',
        eventType: 'LSS',
        category: 'Formation',
        description: 'LSS Salubungan - welcoming session for LSS participants.',
        startDate: salubunganStart,
        endDate: salubunganEnd,
        startTime: '20:00',
        endTime: '21:00',
        location,
        venue,
        status: EventStatus.UPCOMING,
        hasRegistration: false,
        eventKind: EventKind.ONE_OFF,
        isRecurring: false,
        ministry: null,
        createdById: createdById || null,
      },
    });
    sessionTitles.push('LSS Salubungan');
    eventsCreated++;

    // Create Shepherding Sessions 1-6
    for (let i = 1; i <= 6; i++) {
      const sessionDate = shepherdingDates[i];
      const sessionStart = new Date(sessionDate);
      sessionStart.setUTCHours(20, 0, 0, 0);
      const sessionEnd = new Date(sessionDate);
      sessionEnd.setUTCHours(21, 0, 0, 0);

      const title = `LSS Shepherding Session ${i}`;

      await this.prisma.event.create({
        data: {
          title,
          eventType: 'LSS',
          category: 'Formation',
          description: `LSS Shepherding Session ${i} - ongoing formation for LSS participants.`,
          startDate: sessionStart,
          endDate: sessionEnd,
          startTime: '20:00',
          endTime: '21:00',
          location,
          venue,
          status: EventStatus.UPCOMING,
          hasRegistration: false,
          eventKind: EventKind.ONE_OFF,
          isRecurring: false,
          ministry: null,
          createdById: createdById || null,
        },
      });
      sessionTitles.push(title);
      eventsCreated++;
    }

    // Shorten CW on same Tuesday nights if CW occurrences exist
    // Find all CW occurrences on the same dates and update endTime to 20:00
    for (const date of shepherdingDates) {
      const dayStart = new Date(date);
      dayStart.setUTCHours(0, 0, 0, 0);
      const dayEnd = new Date(date);
      dayEnd.setUTCHours(23, 59, 59, 999);

      const cwOccurrences = await this.prisma.event.findMany({
        where: {
          category: 'Community Worship',
          startDate: { gte: dayStart, lte: dayEnd },
          eventKind: EventKind.OCCURRENCE,
        },
      });

      for (const cw of cwOccurrences) {
        // Update CW endTime to 20:00 (shortened)
        await this.prisma.event.update({
          where: { id: cw.id },
          data: {
            endTime: '20:00',
            description: cw.description
              ? `${cw.description}\n\nNote: CW shortened to 19:00-20:00 for LSS Shepherding session.`
              : 'Note: CW shortened to 19:00-20:00 for LSS Shepherding session.',
          },
        });
      }
    }

    return { eventsCreated, sessionTitles };
  }
}

