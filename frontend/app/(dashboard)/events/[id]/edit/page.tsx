'use client';

import { useEffect, useState, Suspense } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { eventsService, type Event } from '@/services/events.service';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import DashboardHeader from '@/components/layout/DashboardHeader';
import EventEditForm, { canEditEvent } from '@/components/events/EventEditForm';
import { getErrorMessage } from '@/lib/get-error-message';

function EventEditContent() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const eventId = params.id as string;
  const scopeParam = searchParams.get('scope');
  const initialScope =
    scopeParam === 'OCCURRENCE' || scopeParam === 'SERIES_FUTURE' ? scopeParam : undefined;

  const [event, setEvent] = useState<Event | null>(null);
  const [loading, setLoading] = useState(true);
  const [userRole, setUserRole] = useState('');
  const [userMinistry, setUserMinistry] = useState<string | null>(null);

  useEffect(() => {
    const authData = localStorage.getItem('authData');
    if (authData) {
      try {
        const parsed = JSON.parse(authData);
        setUserRole(parsed.user?.role || '');
        const mm = parsed.member?.ministry || parsed.user?.ministry;
        setUserMinistry(typeof mm === 'string' && mm.trim() ? mm.trim() : null);
      } catch {
        // ignore parse errors
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const res = await eventsService.getById(eventId);
        if (res?.success && res.data) {
          if (!cancelled) setEvent(res.data);
        } else {
          toast.error('Event not found');
          router.push('/events');
        }
      } catch (error) {
        toast.error('Failed to load event', {
          description: getErrorMessage(error, 'Could not load event'),
        });
        router.push('/events');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [eventId, router]);

  const permitted = event ? canEditEvent(userRole, userMinistry, event.ministry) : false;

  return (
    <>
      <DashboardHeader />
      <div className="container mx-auto px-4 py-8 max-w-3xl">
        <Link href={event ? `/events/${event.id}` : '/events'}>
          <Button variant="ghost" size="sm" className="mb-4 min-h-12 text-[1.125rem]">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to event
          </Button>
        </Link>

        <Card>
          <CardHeader>
            <CardTitle className="text-3xl">Edit event</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="text-[1.125rem]">Loading event…</p>
            ) : !event ? null : !permitted ? (
              <p className="text-[1.25rem] font-semibold text-red-800">Access denied</p>
            ) : (
              <EventEditForm event={event} initialScope={initialScope} />
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

export default function EventEditPage() {
  return (
    <Suspense
      fallback={
        <>
          <DashboardHeader />
          <div className="container mx-auto px-4 py-8">
            <p className="text-[1.125rem]">Loading event…</p>
          </div>
        </>
      }
    >
      <EventEditContent />
    </Suspense>
  );
}
