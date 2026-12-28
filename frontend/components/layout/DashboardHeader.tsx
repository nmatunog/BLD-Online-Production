'use client';

import { useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  Home,
  Users,
  Calendar,
  CheckCircle,
  FileText,
  Menu,
  User,
  BarChart3,
  CreditCard,
  type LucideIcon,
} from 'lucide-react';
import { authService } from '@/services/auth.service';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import {
  formatRoleName,
  getDashboardPageTitle,
  getVisibleNavItems,
  type NavIconKey,
} from '@/lib/nav-items';
import { MobileNavDrawer, type MobileNavDrawerItem } from '@/components/layout/MobileNavDrawer';

const NAV_ICONS: Record<NavIconKey, LucideIcon> = {
  home: Home,
  checkin: CheckCircle,
  members: Users,
  cards: CreditCard,
  events: Calendar,
  registrations: FileText,
  reports: BarChart3,
  profile: User,
};

export default function DashboardHeader() {
  const router = useRouter();
  const pathname = usePathname();
  const { user } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const handleLogout = () => {
    authService.logout();
    toast.success('Signed out');
    router.push('/login');
  };

  const getUserDisplayName = () => {
    if (user?.member) {
      const nickname = user.member.nickname || user.member.firstName;
      return `${nickname} ${user.member.lastName}`;
    }
    return user?.email || user?.phone || 'User';
  };

  if (!user) {
    return null;
  }

  const navItems: MobileNavDrawerItem[] = getVisibleNavItems(user.role).map((item) => ({
    ...item,
    icon: NAV_ICONS[item.iconKey],
  }));
  const displayName = getUserDisplayName();
  const communityId = user.member?.communityId;
  const pageTitle = getDashboardPageTitle(pathname);

  return (
    <header className="sticky top-0 z-40 border-b border-gray-200 bg-white">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-3 py-2 sm:px-4">
        <MobileNavDrawer
          open={menuOpen}
          onOpenChange={setMenuOpen}
          items={navItems}
          pathname={pathname}
          displayName={displayName}
          communityId={communityId}
          role={user.role}
          onLogout={handleLogout}
          triggerRef={menuButtonRef}
          trigger={
            <button
              ref={menuButtonRef}
              type="button"
              aria-label="Menu"
              aria-expanded={menuOpen}
              aria-controls="mobile-nav-drawer"
              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border-2 border-gray-400 bg-white px-3 text-[1.125rem] font-semibold text-gray-900 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2"
            >
              <Menu className="h-6 w-6" aria-hidden />
              Menu
            </button>
          }
        />
        <p
          id="dashboard-page-title"
          tabIndex={-1}
          className="min-w-0 flex-1 truncate text-[1.375rem] font-bold leading-tight text-gray-900"
        >
          {pageTitle}
        </p>
        <span className="sr-only">
          Signed in as {displayName}
          {user.role ? `, ${formatRoleName(user.role)}` : ''}
        </span>
      </div>
    </header>
  );
}
