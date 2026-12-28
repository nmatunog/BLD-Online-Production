'use client';

import Link from 'next/link';
import {
  CheckCircle,
  Users,
  Calendar,
  FileText,
  User,
  CreditCard,
  BarChart3,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import DashboardHeader from '@/components/layout/DashboardHeader';
import {
  getHomePrimaryAction,
  getHomeTiles,
  type NavIconKey,
} from '@/lib/nav-items';

const TILE_ICONS: Record<NavIconKey, LucideIcon> = {
  home: CheckCircle,
  checkin: CheckCircle,
  members: Users,
  cards: CreditCard,
  events: Calendar,
  registrations: FileText,
  reports: BarChart3,
  profile: User,
};

export default function DashboardPage() {
  const { user } = useAuth();

  if (!user) return null;

  const greetingName = user.member
    ? user.member.nickname || user.member.firstName
    : 'there';
  const primary = getHomePrimaryAction(user.role);
  const tiles = getHomeTiles(user.role);

  return (
    <div className="min-h-screen bg-background">
      <DashboardHeader />
      <div className="p-4 md:p-8">
        <div className="mx-auto max-w-xl space-y-5">
          <h1 className="text-[1.75rem] font-bold leading-tight text-gray-900 md:text-[2rem]">
            Hello, {greetingName}!
          </h1>

          <Link
            href={primary.href}
            className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 text-[1.25rem] font-semibold text-white hover:bg-rose-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-800 focus-visible:ring-offset-2"
          >
            <CheckCircle className="h-6 w-6" aria-hidden />
            {primary.label}
          </Link>

          <ul className="space-y-3">
            {tiles.map((tile) => {
              const Icon = TILE_ICONS[tile.iconKey];
              return (
                <li key={tile.href}>
                  <Link
                    href={tile.href}
                    className="flex min-h-16 items-center gap-4 rounded-xl border border-gray-200 bg-white px-4 py-3 text-left shadow-sm hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2"
                  >
                    <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-800">
                      <Icon className="h-6 w-6" aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[1.25rem] font-semibold text-gray-900">
                        {tile.title}
                      </span>
                      <span className="block text-base text-gray-700">{tile.description}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
