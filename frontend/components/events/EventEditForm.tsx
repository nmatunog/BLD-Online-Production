'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { eventsService, type Event, type UpdateEventRequest } from '@/services/events.service';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from 'sonner';
import EventUpdateScopeDialog from '@/components/events/EventUpdateScopeDialog';
import { MINISTRIES_BY_APOSTOLATE, ENCOUNTER_TYPES } from '@/lib/member-constants';
import { EVENT_LOCATION_OPTIONS } from '@/lib/city-code';
import { getErrorMessage } from '@/lib/get-error-message';
import { isEncounterEvent } from '@/lib/event-utils';

const MANILA_TZ = 'Asia/Manila';
export const GENERAL_MINISTRY = '__general__';

const EVENT_WRITE_ROLES = ['SUPER_USER', 'ADMINISTRATOR', 'DCS', 'MINISTRY_COORDINATOR'] as const;

export function toManilaDateInput(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: MANILA_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function canEditEvent(
  userRole: string,
  userMinistry: string | null,
  eventMinistry: string | null,
): boolean {
  if (!EVENT_WRITE_ROLES.includes(userRole as (typeof EVENT_WRITE_ROLES)[number])) return false;
  if (userRole === 'SUPER_USER' || userRole === 'ADMINISTRATOR' || userRole === 'DCS') return true;
  if (!userMinistry || !eventMinistry) return false;
  return userMinistry.trim().toLowerCase() === eventMinistry.trim().toLowerCase();
}

/** JSON omits `undefined`; send `null` so the API can clear ministry to general. */
export function ministrySelectToApiValue(selected: string): string | null {
  if (selected === GENERAL_MINISTRY || !selected.trim()) return null;
  return selected;
}

export interface EventEditFormProps {
  event: Event;
  initialScope?: 'OCCURRENCE' | 'SERIES_FUTURE';
}

export default function EventEditForm({ event, initialScope }: EventEditFormProps) {
  const router = useRouter();
  const allMinistries = Object.values(MINISTRIES_BY_APOSTOLATE).flat();
  const isSeriesBacked = Boolean(event.recurrenceTemplateId);
  const encounter = isEncounterEvent(event);

  const [title, setTitle] = useState(event.title);
  const [description, setDescription] = useState(event.description || '');
  const [startDate, setStartDate] = useState(toManilaDateInput(event.startDate));
  const [endDate, setEndDate] = useState(toManilaDateInput(event.endDate));
  const [startTime, setStartTime] = useState(event.startTime || '');
  const [endTime, setEndTime] = useState(event.endTime || '');
  const [location, setLocation] = useState(event.location || '');
  const [venue, setVenue] = useState(event.venue || '');
  const [ministry, setMinistry] = useState(event.ministry || GENERAL_MINISTRY);
  const [hasRegistration, setHasRegistration] = useState(event.hasRegistration);
  const [registrationFee, setRegistrationFee] = useState(
    event.registrationFee != null ? String(event.registrationFee) : '',
  );
  const [maxParticipants, setMaxParticipants] = useState(
    event.maxParticipants != null ? String(event.maxParticipants) : '',
  );
  const [encounterType, setEncounterType] = useState(event.encounterType || '');
  const [classNumber, setClassNumber] = useState(
    event.classNumber != null ? String(event.classNumber) : '',
  );
  const [saving, setSaving] = useState(false);
  const [showScopeDialog, setShowScopeDialog] = useState(false);
  const [pendingScope, setPendingScope] = useState<'OCCURRENCE' | 'SERIES_FUTURE' | undefined>(
    initialScope,
  );

  const buildPayload = (overwriteScope?: 'OCCURRENCE' | 'SERIES_FUTURE'): UpdateEventRequest => {
    const payload: UpdateEventRequest = {
      title: title.trim(),
      description: description.trim() || undefined,
      startDate,
      endDate,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      location: location.trim(),
      venue: venue.trim() || undefined,
      ministry: ministrySelectToApiValue(ministry),
      hasRegistration,
      encounterType: encounterType || undefined,
      classNumber: classNumber ? parseInt(classNumber, 10) : undefined,
    };
    if (hasRegistration) {
      if (registrationFee !== '') payload.registrationFee = Number(registrationFee);
      if (maxParticipants !== '') payload.maxParticipants = parseInt(maxParticipants, 10);
    }
    if (overwriteScope) payload.overwriteScope = overwriteScope;
    return payload;
  };

  const save = async (overwriteScope?: 'OCCURRENCE' | 'SERIES_FUTURE') => {
    if (!title.trim()) {
      toast.error('Title is required');
      return;
    }
    if (!startDate || !endDate) {
      toast.error('Start and end dates are required');
      return;
    }
    if (!location.trim()) {
      toast.error('Location is required');
      return;
    }

    setSaving(true);
    try {
      const res = await eventsService.update(event.id, buildPayload(overwriteScope));
      if (res?.success) {
        toast.success('Event updated');
        router.push(`/events/${event.id}`);
      } else {
        toast.error('Failed to update event', { description: res.error });
      }
    } catch (error) {
      toast.error('Failed to update event', {
        description: getErrorMessage(error, 'Update failed'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSeriesBacked && !pendingScope) {
      setShowScopeDialog(true);
      return;
    }
    void save(pendingScope);
  };

  const handleScopeSelected = (scope: 'OCCURRENCE' | 'SERIES_FUTURE') => {
    setPendingScope(scope);
    setShowScopeDialog(false);
    void save(scope);
  };

  const inputClass = 'text-[1.125rem] h-14';

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="space-y-2">
          <Label htmlFor="event-title" className="text-[1.125rem] font-semibold">
            Title
          </Label>
          <Input
            id="event-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={inputClass}
            required
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="event-description" className="text-[1.125rem] font-semibold">
            Description
          </Label>
          <Textarea
            id="event-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="min-h-28 text-[1.125rem]"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="event-start-date" className="text-[1.125rem] font-semibold">
              Start date
            </Label>
            <Input
              id="event-start-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className={inputClass}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="event-end-date" className="text-[1.125rem] font-semibold">
              End date
            </Label>
            <Input
              id="event-end-date"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className={inputClass}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="event-start-time" className="text-[1.125rem] font-semibold">
              Start time
            </Label>
            <Input
              id="event-start-time"
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="event-end-time" className="text-[1.125rem] font-semibold">
              End time
            </Label>
            <Input
              id="event-end-time"
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="event-location" className="text-[1.125rem] font-semibold">
              Location
            </Label>
            <Select value={location} onValueChange={setLocation}>
              <SelectTrigger id="event-location" className="h-14 text-[1.125rem]">
                <SelectValue placeholder="Select location" />
              </SelectTrigger>
              <SelectContent>
                {EVENT_LOCATION_OPTIONS.map((opt) => (
                  <SelectItem key={opt.label} value={opt.label} className="text-[1.125rem]">
                    {opt.label}
                  </SelectItem>
                ))}
                {location && !EVENT_LOCATION_OPTIONS.some((o) => o.label === location) ? (
                  <SelectItem value={location} className="text-[1.125rem]">
                    {location}
                  </SelectItem>
                ) : null}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="event-venue" className="text-[1.125rem] font-semibold">
              Venue
            </Label>
            <Input
              id="event-venue"
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="event-ministry" className="text-[1.125rem] font-semibold">
            Ministry
          </Label>
          <Select value={ministry} onValueChange={setMinistry}>
            <SelectTrigger id="event-ministry" className="h-14 text-[1.125rem]">
              <SelectValue placeholder="General (all members)" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={GENERAL_MINISTRY} className="text-[1.125rem]">
                General (all members)
              </SelectItem>
              {allMinistries.map((name) => (
                <SelectItem key={name} value={name} className="text-[1.125rem]">
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-3 min-h-12">
          <Checkbox
            id="event-has-registration"
            checked={hasRegistration}
            onCheckedChange={(checked) => setHasRegistration(checked === true)}
            className="h-6 w-6"
          />
          <Label htmlFor="event-has-registration" className="text-[1.125rem] font-semibold">
            Registration required
          </Label>
        </div>

        {hasRegistration && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="event-fee" className="text-[1.125rem] font-semibold">
                Registration fee
              </Label>
              <Input
                id="event-fee"
                type="number"
                min="0"
                value={registrationFee}
                onChange={(e) => setRegistrationFee(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="event-max" className="text-[1.125rem] font-semibold">
                Max participants
              </Label>
              <Input
                id="event-max"
                type="number"
                min="1"
                value={maxParticipants}
                onChange={(e) => setMaxParticipants(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>
        )}

        {encounter && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="event-encounter-type" className="text-[1.125rem] font-semibold">
                Encounter type
              </Label>
              <Select value={encounterType} onValueChange={setEncounterType}>
                <SelectTrigger id="event-encounter-type" className="h-14 text-[1.125rem]">
                  <SelectValue placeholder="Select encounter type" />
                </SelectTrigger>
                <SelectContent>
                  {ENCOUNTER_TYPES.map((type) => (
                    <SelectItem key={type.value} value={type.value} className="text-[1.125rem]">
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="event-class-number" className="text-[1.125rem] font-semibold">
                Class number
              </Label>
              <Input
                id="event-class-number"
                type="number"
                min="1"
                max="999"
                value={classNumber}
                onChange={(e) => setClassNumber(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          <Button
            type="submit"
            disabled={saving}
            className="min-h-14 text-[1.125rem] font-semibold"
          >
            {saving ? 'Saving…' : 'Save changes'}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-14 text-[1.125rem] font-semibold"
            onClick={() => router.push(`/events/${event.id}`)}
          >
            Cancel
          </Button>
        </div>
      </form>

      <EventUpdateScopeDialog
        isOpen={showScopeDialog}
        onClose={() => setShowScopeDialog(false)}
        onSelectScope={handleScopeSelected}
        eventTitle={event.title}
      />
    </>
  );
}
