'use client';

import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { CheckInSessionOption } from '@/lib/event-checkin-session-slots';

export interface SessionPickerProps {
  sessions: CheckInSessionOption[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}

export function SessionPicker({
  sessions,
  value,
  onChange,
  disabled = false,
  className = '',
}: SessionPickerProps) {
  if (sessions.length === 0) return null;

  return (
    <div className={`space-y-2 ${className}`}>
      <Label htmlFor="checkin-session" className="text-[1.125rem] font-semibold text-gray-900">
        Check-in session
      </Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger
          id="checkin-session"
          className="h-14 w-full border-2 border-gray-400 bg-white text-[1.125rem] font-medium"
        >
          <SelectValue placeholder="Choose morning or afternoon…" />
        </SelectTrigger>
        <SelectContent className="bg-white z-[100] max-h-[280px]">
          {sessions.map((session) => (
            <SelectItem key={session.value} value={session.value} className="py-3 text-[1.125rem]">
              {session.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
