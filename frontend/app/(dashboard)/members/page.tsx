'use client';

import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Search, Users, X, Edit, Trash2, QrCode, Plus, ArrowLeft, Loader2, RefreshCw, Download, Save, ChevronUp, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { membersService, canAdminCreateMember, canBulkPermanentDelete, MAX_BULK_PERMANENT_DELETE, type Member, type MemberQueryParams, type UpdateMemberRequest } from '@/services/members.service';
import { BulkPermanentDeleteDialog } from '@/components/members/BulkPermanentDeleteDialog';
import { AddMemberDialog } from '@/components/members/AddMemberDialog';
import { ReplacePhotoAsIs } from '@/components/members/ReplacePhotoAsIs';
import { authService } from '@/services/auth.service';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import DashboardHeader from '@/components/layout/DashboardHeader';
import { IdPhotoUpload } from '@/components/IdPhotoUpload';
import { withPhotoCacheBust } from '@/lib/photo-url';
import {
  APOSTOLATES,
  MINISTRIES_BY_APOSTOLATE,
  ENCOUNTER_TYPES,
  USER_ROLES,
  MEMBER_STATUSES,
  CIVIL_STATUSES,
  GENDERS,
  getMinistriesForApostolate,
  getEncounterTypeDisplay,
  getEncounterTypeShort,
  getRoleDisplayName,
  capitalizeName,
  capitalizeLocation,
  getMiddleInitial,
  ENCOUNTER_CITY_OPTIONS,
  CITY_OTHERS_PLACEHOLDER,
  communityIdEditError,
  communityIdToSend,
  resolveCityCode,
  getCityLabel,
} from '@/lib/member-constants';
import { manilaTodayDateInput, toManilaDateInput } from '@/lib/attendance-monitoring';
import { generateMemberQR, downloadQRCode, type MemberData } from '@/lib/qr-service';
import { getErrorMessage } from '@/lib/get-error-message';
import jsPDF from 'jspdf';

interface EditFormData {
  firstName: string;
  lastName: string;
  middleName: string;
  suffix: string;
  nickname: string;
  email: string;
  phone: string;
  apostolate: string;
  ministry: string;
  city: string;
  cityOthers: string;
  encounterType: string;
  classNumber: string;
  communityId: string;
  serviceArea: string;
  // Personal Information
  gender: string;
  profession: string;
  civilStatus: string;
  dateOfBirth: string;
  // Family Information
  spouseName: string;
  dateOfMarriage: string;
  numberOfChildren: number;
  children: Array<{ name: string; gender: string; dateOfBirth: string }>;
  // Encounter Information
  dateOfEncounter: string;
  attendanceStartDate: string;
  ministryStartDate: string;
}

export default function MembersPage() {
  const router = useRouter();
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [membersLoading, setMembersLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalMembers, setTotalMembers] = useState<number>(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterRole, setFilterRole] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('Active');
  const [filterApostolate, setFilterApostolate] = useState<string>('ALL');
  const [filterMinistry, setFilterMinistry] = useState<string>('ALL');
  const [sortAlphabetically, setSortAlphabetically] = useState(false);
  const [userRole, setUserRole] = useState<string>('');
  const [userMinistry, setUserMinistry] = useState<string>('');
  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [authLoading, setAuthLoading] = useState(true);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [isSavingPhoto, setIsSavingPhoto] = useState(false);
  const [pendingPhotoDataUrl, setPendingPhotoDataUrl] = useState<string | null>(null);
  const [showQRCode, setShowQRCode] = useState<string | null>(null);
  const [selectedMember, setSelectedMember] = useState<Member | null>(null);
  const [showRoleAssignmentDialog, setShowRoleAssignmentDialog] = useState(false);
  const [roleAssignmentMember, setRoleAssignmentMember] = useState<Member | null>(null);
  const [roleAssignmentForm, setRoleAssignmentForm] = useState({
    role: 'MEMBER' as string,
    shepherdEncounterType: '',
    shepherdClassNumber: '',
    ministry: '',
  });
  const [pendingRoleByMemberId, setPendingRoleByMemberId] = useState<Record<string, string>>({});
  const [roleSaveLoading, setRoleSaveLoading] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditFormData>({
    firstName: '',
    lastName: '',
    middleName: '',
    suffix: '',
    nickname: '',
    email: '',
    phone: '',
    apostolate: '',
    ministry: '',
    city: '',
    cityOthers: '',
    encounterType: '',
    classNumber: '',
    communityId: '',
    serviceArea: '',
    gender: '',
    profession: '',
    civilStatus: '',
    dateOfBirth: '',
    spouseName: '',
    dateOfMarriage: '',
    numberOfChildren: 0,
    children: [],
    dateOfEncounter: '',
    attendanceStartDate: '',
    ministryStartDate: '',
  });

  // Page-size choices for the manual selector. Default tuned for snappy table rendering
  // (each row has multiple <Select>s/Buttons which are heavy to mount).
  const PAGE_SIZE_OPTIONS = [25, 50, 100, 200] as const;
  const [pageSize, setPageSize] = useState<number>(25);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [showBulkDeleteDialog, setShowBulkDeleteDialog] = useState(false);
  const loadMembersRequestIdRef = useRef(0);
  const canBulkDelete = canBulkPermanentDelete(userRole);
  const canAddMember = canAdminCreateMember(userRole);
  const [showAddMemberDialog, setShowAddMemberDialog] = useState(false);

  // Load user role and data (auth redirect handled by dashboard layout)
  useEffect(() => {
    const checkAuth = async () => {
      setAuthLoading(true);
      const authData = localStorage.getItem('authData');
      if (authData) {
        try {
          const parsed = JSON.parse(authData);
          setUserRole(parsed.user?.role || '');
          setUserMinistry(parsed.user?.ministry || '');
          setCurrentUserId(parsed.user?.id || '');
        } catch (error) {
          console.error('Error parsing auth data:', error);
        }
      }

      setAuthLoading(false);
    };

    checkAuth();
  }, [router]);

  const allowedRoles = ['SUPER_USER', 'ADMINISTRATOR', 'DCS', 'MINISTRY_COORDINATOR', 'CLASS_SHEPHERD'];
  const canAccess = !authLoading && allowedRoles.includes(userRole);

  const buildQueryParams = useCallback(
    (targetPage: number): MemberQueryParams => ({
      search: searchTerm || undefined,
      apostolate: filterApostolate !== 'ALL' ? filterApostolate : undefined,
      ministry:
        filterMinistry !== 'ALL'
          ? filterMinistry
          : userRole === 'MINISTRY_COORDINATOR'
            ? userMinistry
            : undefined,
      role: filterRole !== 'ALL' ? filterRole : undefined,
      ...(filterStatus !== 'ALL' && { isActive: filterStatus === 'Active' }),
      sortBy: 'name',
      sortOrder: 'asc',
      page: targetPage,
      limit: pageSize,
    }),
    [searchTerm, filterApostolate, filterMinistry, userRole, userMinistry, filterRole, filterStatus, pageSize],
  );

  const loadMembersPage = useCallback(
    async (targetPage: number) => {
      const requestId = ++loadMembersRequestIdRef.current;
      setMembersLoading(true);
      setLoading(true);

      try {
        const params = buildQueryParams(targetPage);
        const result = await membersService.getAll(params);

        // Ignore stale requests (e.g. typing quickly in search)
        if (requestId !== loadMembersRequestIdRef.current) return;

        const list = Array.isArray(result.data) ? result.data : [];
        const pagination = result.pagination;
        const total = pagination?.total ?? list.length;
        const computedTotalPages =
          pagination?.totalPages ??
          (total > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1);

        setTotalMembers(total);
        setTotalPages(computedTotalPages);
        setPage(pagination?.page ?? targetPage);
        setMembers(list);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Failed to load members';
        toast.error('Error Loading Members', { description: errorMessage });
      } finally {
        if (requestId !== loadMembersRequestIdRef.current) return;
        setMembersLoading(false);
        setLoading(false);
      }
    },
    [buildQueryParams, pageSize],
  );

  // When filters or page size change, jump back to page 1 and reload.
  useEffect(() => {
    if (authLoading) return;
    const timeoutId = setTimeout(() => {
      void loadMembersPage(1);
    }, 300); // Debounce search input + filter changes
    return () => clearTimeout(timeoutId);
  }, [
    searchTerm,
    filterRole,
    filterStatus,
    filterApostolate,
    filterMinistry,
    pageSize,
    authLoading,
    loadMembersPage,
  ]);

  const goToPage = useCallback(
    (target: number) => {
      const clamped = Math.min(Math.max(1, target), Math.max(1, totalPages));
      if (clamped === page) return;
      // Scroll to top of the table area when paging so the user sees row 1 of the new page.
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      void loadMembersPage(clamped);
    },
    [page, totalPages, loadMembersPage],
  );

  /**
   * Reload the page the user is currently looking at — used after edits/deletes/role
   * changes so the row reflects the new state without losing the current pagination spot.
   */
  const reloadCurrentPage = useCallback(() => {
    void loadMembersPage(page);
  }, [page, loadMembersPage]);

  useEffect(() => {
    const visibleIds = new Set(members.map((member) => member.id));
    setSelectedMemberIds((prev) => {
      const next = prev.filter((id) => visibleIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [members]);

  // Show a quick back-to-top shortcut on long scrolls.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onScroll = () => setShowBackToTop(window.scrollY > 700);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Ministry options: when apostolate selected, list ministries under that apostolate (coordinators first, then alphabetical)
  const ministryOptions = useMemo(() => {
    if (filterApostolate !== 'ALL') {
      const list = getMinistriesForApostolate(filterApostolate);
      if (list.length === 0) return [];
      const coordinatorMinistries = new Set(
        members.filter(m => m.user?.role === 'MINISTRY_COORDINATOR' && m.user?.ministry).map(m => m.user!.ministry!),
      );
      const withCoordinators = list.filter(m => coordinatorMinistries.has(m));
      const rest = list.filter(m => !coordinatorMinistries.has(m));
      return [...withCoordinators, ...rest.sort((a, b) => a.localeCompare(b))];
    }
    const ministries = new Set<string>();
    members.forEach(member => {
      if (member.ministry && member.ministry.trim()) ministries.add(member.ministry);
    });
    const list = Array.from(ministries).sort((a, b) => a.localeCompare(b));
    const coordinatorMinistries = new Set(
      members.filter(m => m.user?.role === 'MINISTRY_COORDINATOR' && m.user?.ministry).map(m => m.user!.ministry!),
    );
    const withCoordinators = list.filter(m => coordinatorMinistries.has(m));
    const rest = list.filter(m => !coordinatorMinistries.has(m));
    return [...withCoordinators, ...rest];
  }, [members, filterApostolate]);

  // Filtered (by search, apostolate, ministry) and sorted: Ministry Coordinators first, then rest alphabetically
  const filteredMembers = useMemo(() => {
    // Match the server-side behavior: substring match, case-insensitive.
    // Strict equality on apostolate/ministry was hiding rows the server had already
    // included in the page, which made "End of list" appear before all rows loaded.
    const apostolateNeedle = filterApostolate === 'ALL' ? '' : filterApostolate.toLowerCase();
    const ministryNeedle = filterMinistry === 'ALL' ? '' : filterMinistry.toLowerCase();
    let filtered = members.filter(member => {
      const fullName = `${member.firstName || ''} ${member.lastName || ''}`.toLowerCase();
      const nickname = (member.nickname || '').toLowerCase();
      const communityId = (member.communityId || '').toLowerCase();
      const term = searchTerm.toLowerCase();
      const matchesSearch =
        !term || fullName.includes(term) || nickname.includes(term) || communityId.includes(term);
      const memberApostolate = (member.apostolate || '').toLowerCase();
      const memberMinistry = (member.ministry || '').toLowerCase();
      const matchesApostolate =
        !apostolateNeedle || memberApostolate.includes(apostolateNeedle);
      const matchesMinistry = !ministryNeedle || memberMinistry.includes(ministryNeedle);
      return matchesSearch && matchesApostolate && matchesMinistry;
    });

    const nameSort = (a: Member, b: Member) => {
      const aLastName = (a.lastName || '').toLowerCase();
      const bLastName = (b.lastName || '').toLowerCase();
      if (aLastName !== bLastName) return aLastName.localeCompare(bLastName);
      return (a.firstName || '').toLowerCase().localeCompare((b.firstName || '').toLowerCase());
    };
    const isCoordinator = (m: Member) => m.user?.role === 'MINISTRY_COORDINATOR';
    filtered = [...filtered].sort((a, b) => {
      const aCoord = isCoordinator(a);
      const bCoord = isCoordinator(b);
      if (aCoord && !bCoord) return -1;
      if (!aCoord && bCoord) return 1;
      return sortAlphabetically ? nameSort(a, b) : nameSort(a, b);
    });
    return filtered;
  }, [members, searchTerm, filterApostolate, filterMinistry, sortAlphabetically]);

  // Permission checks
  const canEditMember = (member: Member): boolean => {
    if (userRole === 'SUPER_USER' || userRole === 'ADMINISTRATOR' || userRole === 'DCS') {
      return true;
    }
    if (userRole === 'MINISTRY_COORDINATOR') {
      return member.ministry === userMinistry;
    }
    // CLASS_SHEPHERD can edit members from their assigned encounter class
    // Note: This will be enforced on the backend, but we check here for UI purposes
    if (userRole === 'CLASS_SHEPHERD') {
      // Get user's shepherd assignment from auth data
      const authData = localStorage.getItem('authData');
      if (authData) {
        try {
          const parsed = JSON.parse(authData);
          const shepherdEncounterType = parsed.user?.shepherdEncounterType;
          const shepherdClassNumber = parsed.user?.shepherdClassNumber;
          if (shepherdEncounterType && shepherdClassNumber) {
            return (
              member.encounterType.toUpperCase() === shepherdEncounterType.toUpperCase() &&
              member.classNumber === shepherdClassNumber
            );
          }
        } catch (error) {
          console.error('Error parsing auth data:', error);
        }
      }
      return false;
    }
    return false;
  };

  const canAddMembers = (): boolean => {
    return userRole === 'SUPER_USER' || 
           userRole === 'ADMINISTRATOR' || 
           userRole === 'DCS' ||
           userRole === 'MINISTRY_COORDINATOR';
  };

  const memberRowDisplayName = (member: Member): string =>
    member.nickname
      ? `${member.nickname} ${member.lastName}`
      : `${member.firstName} ${getMiddleInitial(member.middleName) ? getMiddleInitial(member.middleName) + ' ' : ''}${member.lastName}`;

  const isProtectedFromBulkDelete = (member: Member): boolean =>
    member.userId === currentUserId || member.user?.role === 'SUPER_USER';

  const selectableMembers = filteredMembers.filter((member) => !isProtectedFromBulkDelete(member));
  const selectedMembers = members.filter((member) => selectedMemberIds.includes(member.id));
  const allSelectableSelected =
    selectableMembers.length > 0 &&
    selectableMembers.every((member) => selectedMemberIds.includes(member.id));
  const tableColSpan = canBulkDelete ? 7 : 6;

  const toggleSelectedMember = (memberId: string, checked: boolean) => {
    setSelectedMemberIds((prev) => {
      if (checked) {
        if (prev.includes(memberId)) return prev;
        if (prev.length >= MAX_BULK_PERMANENT_DELETE) {
          toast.error('Too many selected', {
            description: `Select at most ${MAX_BULK_PERMANENT_DELETE} members at a time.`,
          });
          return prev;
        }
        return [...prev, memberId];
      }
      return prev.filter((id) => id !== memberId);
    });
  };

  const toggleSelectAllOnPage = (checked: boolean) => {
    const pageIds = new Set(filteredMembers.map((member) => member.id));
    if (!checked) {
      setSelectedMemberIds((prev) => prev.filter((id) => !pageIds.has(id)));
      return;
    }
    setSelectedMemberIds((prev) => {
      const next = [...prev];
      for (const member of selectableMembers) {
        if (next.includes(member.id)) continue;
        if (next.length >= MAX_BULK_PERMANENT_DELETE) {
          toast.error('Too many selected', {
            description: `Select at most ${MAX_BULK_PERMANENT_DELETE} members at a time.`,
          });
          break;
        }
        next.push(member.id);
      }
      return next;
    });
  };

  // Handle input changes with proper capitalization
  const handleProfileInputChange = (field: keyof EditFormData, value: string) => {
    let processedValue = value;
    
    if (field === 'firstName' || field === 'lastName' || field === 'middleName' || field === 'nickname') {
      processedValue = capitalizeName(value);
    } else if (field === 'city') {
      processedValue = value.toUpperCase();
    } else if (field === 'apostolate' || field === 'ministry') {
      processedValue = capitalizeLocation(value);
    }
    
    setEditForm({
      ...editForm,
      [field]: processedValue,
    });
  };

  // Handle role dropdown change (sets pending role; Save button persists)
  const handleRoleSelectChange = (memberId: string, newRole: string) => {
    const member = members.find(m => m.id === memberId);
    if (!member) return;

    // For CLASS_SHEPHERD and MINISTRY_COORDINATOR, open dialog for additional info
    if (newRole === 'CLASS_SHEPHERD' || newRole === 'MINISTRY_COORDINATOR') {
      setRoleAssignmentMember(member);
      setRoleAssignmentForm({
        role: newRole,
        shepherdEncounterType: '',
        shepherdClassNumber: '',
        ministry: '',
      });
      setShowRoleAssignmentDialog(true);
      return;
    }

    // Same as current role: clear any pending
    if (newRole === member.user.role) {
      setPendingRoleByMemberId((prev) => {
        const next = { ...prev };
        delete next[memberId];
        return next;
      });
      return;
    }

    // Set pending role; user clicks Save to persist
    setPendingRoleByMemberId((prev) => ({ ...prev, [memberId]: newRole }));
  };

  // Save pending role (Super User / Admin / DCS)
  const handleSaveRole = async (memberId: string) => {
    const member = members.find(m => m.id === memberId);
    const pendingRole = pendingRoleByMemberId[memberId];
    if (!member || pendingRole === undefined) return;

    setRoleSaveLoading(memberId);
    try {
      const { usersService } = await import('@/services/users.service');
      await usersService.assignRole(member.userId, { role: pendingRole as any });
      setPendingRoleByMemberId((prev) => {
        const next = { ...prev };
        delete next[memberId];
        return next;
      });
      toast.success('Role Updated', {
        description: `Role updated to ${getRoleDisplayName(pendingRole)}`,
      });
      reloadCurrentPage();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to update role';
      toast.error('Error', { description: errorMessage });
    } finally {
      setRoleSaveLoading(null);
    }
  };

  // Handle role assignment submission
  const handleRoleAssignmentSubmit = async () => {
    if (!roleAssignmentMember) return;

    try {
      const { usersService } = await import('@/services/users.service');
      
      const assignData: any = {
        role: roleAssignmentForm.role,
      };

      if (roleAssignmentForm.role === 'CLASS_SHEPHERD') {
        if (!roleAssignmentForm.shepherdEncounterType || !roleAssignmentForm.shepherdClassNumber) {
          toast.error('Validation Error', {
            description: 'Encounter Type and Class Number are required for Class Shepherd role',
          });
          return;
        }
        assignData.shepherdEncounterType = roleAssignmentForm.shepherdEncounterType;
        assignData.shepherdClassNumber = parseInt(roleAssignmentForm.shepherdClassNumber, 10);
      } else if (roleAssignmentForm.role === 'MINISTRY_COORDINATOR') {
        if (!roleAssignmentForm.ministry) {
          toast.error('Validation Error', {
            description: 'Ministry is required for Ministry Coordinator role',
          });
          return;
        }
        assignData.ministry = roleAssignmentForm.ministry;
      }

      await usersService.assignRole(roleAssignmentMember.userId, assignData);
      
      toast.success('Role Assigned', {
        description: `Successfully assigned ${getRoleDisplayName(roleAssignmentForm.role)} role`,
      });
      
      setShowRoleAssignmentDialog(false);
      setRoleAssignmentMember(null);
      reloadCurrentPage();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to assign role';
      toast.error('Error', { description: errorMessage });
    }
  };

  // Handle role removal
  const handleRemoveRole = async (memberId: string, role: string) => {
    const member = members.find(m => m.id === memberId);
    if (!member) {
      toast.error('Error', { description: 'Member not found' });
      return;
    }

    if (!confirm(`Are you sure you want to remove the ${getRoleDisplayName(role)} role from this member?`)) {
      return;
    }

    try {
      const { usersService } = await import('@/services/users.service');
      await usersService.removeRole(member.userId, role as any);
      
      toast.success('Role Removed', {
        description: `Successfully removed ${getRoleDisplayName(role)} role`,
      });
      reloadCurrentPage();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to remove role';
      toast.error('Error', { description: errorMessage });
    }
  };

  // Handle status toggle
  const handleToggleStatus = async (memberId: string) => {
    const member = members.find(m => m.id === memberId);
    if (!member) return;

    const newStatus = member.user.isActive ? 'Inactive' : 'Active';
    
    try {
      // Note: This would need a backend endpoint to update user status
      toast.info('Status update feature coming soon');
      // await membersService.updateStatus(memberId, newStatus);
      // toast.success('Member status updated', { description: `Status updated to ${newStatus}` });
      // reloadCurrentPage();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to update status';
      toast.error('Error', { description: errorMessage });
    }
  };

  // Handle delete member (backend also blocks deleting self)
  const handleDeleteMember = async (memberId: string) => {
    const member = members.find((m) => m.id === memberId);
    if (member && member.userId === currentUserId) {
      toast.error('Cannot deactivate your own account', {
        description: 'You cannot deactivate the account you are currently logged in with.',
      });
      return;
    }
    if (!confirm('Are you sure you want to deactivate this member?')) {
      return;
    }

    try {
      await membersService.delete(memberId);
      toast.success('Member Deactivated', {
        description: 'The member has been deactivated successfully.',
      });
      reloadCurrentPage();
    } catch (error: unknown) {
      const err = error as { response?: { data?: { message?: string | string[] } }; message?: string };
      const msg = Array.isArray(err.response?.data?.message)
        ? err.response.data.message[0]
        : err.response?.data?.message ?? (error instanceof Error ? error.message : 'Failed to deactivate member');
      toast.error('Error', { description: msg });
    }
  };

  // Permanently remove a deactivated member and account (hard delete)
  const handlePermanentDelete = async (memberId: string) => {
    const member = members.find((m) => m.id === memberId);
    if (member && member.userId === currentUserId) {
      toast.error('Cannot remove your own account', {
        description: 'You cannot permanently remove the account you are logged in with.',
      });
      return;
    }
    if (member && member.user?.isActive) {
      toast.error('Deactivate first', {
        description: 'Deactivate the member first, then use "Remove permanently" to delete the account from the system.',
      });
      return;
    }
    if (!confirm('Permanently remove this member and their account? This cannot be undone. Attendance and registration links will be removed or unlinked.')) {
      return;
    }
    try {
      await membersService.deletePermanent(memberId);
      toast.success('Account removed', {
        description: 'The member and account have been permanently removed.',
      });
      reloadCurrentPage();
    } catch (error: unknown) {
      const err = error as { response?: { data?: { message?: string | string[] } }; message?: string };
      const msg = Array.isArray(err.response?.data?.message)
        ? err.response.data.message[0]
        : err.response?.data?.message ?? (error instanceof Error ? error.message : 'Failed to remove member');
      toast.error('Error', { description: msg });
    }
  };

  /** Export all members' QR codes as a single PDF for ID printing (grid of cards per page). Fetches all members (no filters). */
  const [exportingAllQR, setExportingAllQR] = useState(false);
  const exportAllMembersQRForPrinting = async () => {
    setExportingAllQR(true);
    toast.info('Fetching all members and generating PDF…', { duration: 5000 });
    try {
      const result = await membersService.getAll({
        sortBy: 'name',
        sortOrder: 'asc',
        page: 1,
        limit: 5000,
      });
      const list = Array.isArray(result?.data) ? result.data : [];
      if (list.length === 0) {
        toast.error('No members to export', { description: 'Add members first.' });
        return;
      }
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = 210;
      const pageH = 297;
      const margin = 10;
      const cols = 3;
      const rows = 4;
      const cardsPerPage = cols * rows;
      const cardW = (pageW - 2 * margin) / cols;
      const cardH = (pageH - 2 * margin) / rows;
      const qrSize = 28;
      const lineH = 5;
      for (let i = 0; i < list.length; i++) {
        if (i > 0 && i % cardsPerPage === 0) doc.addPage();
        const indexOnPage = i % cardsPerPage;
        const col = indexOnPage % cols;
        const row = Math.floor(indexOnPage / cols);
        const x = margin + col * cardW;
        const y = margin + row * cardH;
        const member = list[i];
        const memberData: MemberData = {
          communityId: member.communityId,
          firstName: member.firstName,
          lastName: member.lastName,
          nickname: member.nickname,
          email: member.user?.email,
        };
        const dataUrl = await generateMemberQR(memberData);
        const qrX = x + (cardW - qrSize) / 2;
        doc.addImage(dataUrl, 'PNG', qrX, y, qrSize, qrSize);
        const textY = y + qrSize + 3;
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        const name = [member.lastName, member.firstName].filter(Boolean).join(', ');
        doc.text(name.length > 24 ? name.slice(0, 22) + '…' : name, x + cardW / 2, textY, { align: 'center' });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.text(member.communityId || '', x + cardW / 2, textY + lineH, { align: 'center' });
      }
      const filename = `member-qr-codes-for-printing-${new Date().toISOString().split('T')[0]}.pdf`;
      doc.save(filename);
      toast.success('Export complete', {
        description: `Saved ${filename} with ${list.length} member QR code(s). Open and print for ID cards.`,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to export QR codes';
      toast.error('Export failed', { description: msg });
    } finally {
      setExportingAllQR(false);
    }
  };

  // Handle generate QR code
  const handleGenerateQR = async (member: Member) => {
    try {
      const memberData: MemberData = {
        communityId: member.communityId,
        firstName: member.firstName,
        lastName: member.lastName,
        nickname: member.nickname,
        email: member.user.email,
      };
      
      const qrCodeDataURL = await generateMemberQR(memberData);
      setSelectedMember(member);
      setShowQRCode(qrCodeDataURL);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to generate QR code';
      toast.error('Error', { description: errorMessage });
    }
  };

  // Handle edit member
  const handleEditMember = (member: Member) => {
    setEditingMember(member);
    setEditForm({
      firstName: member.firstName || '',
      lastName: member.lastName || '',
      middleName: member.middleName || '',
      suffix: member.suffix || '',
      nickname: member.nickname || '',
      email: member.user.email || '',
      phone: member.user.phone || '',
      apostolate: member.apostolate || '',
      ministry: member.ministry || '',
      city: ENCOUNTER_CITY_OPTIONS.some((o) => o.value === (member.city || '')) ? (member.city || '') : 'OTHERS',
      cityOthers: ENCOUNTER_CITY_OPTIONS.some((o) => o.value === (member.city || '')) ? '' : (member.city || ''),
      encounterType: getEncounterTypeDisplay(member.encounterType),
      classNumber: member.classNumber.toString(),
      communityId: member.communityId || '',
      serviceArea: member.serviceArea || '',
      gender: member.gender || '',
      profession: member.profession || '',
      civilStatus: member.civilStatus || '',
      dateOfBirth: member.dateOfBirth || '',
      spouseName: member.spouseName || '',
      dateOfMarriage: member.dateOfMarriage || '',
      numberOfChildren: member.numberOfChildren ?? 0,
      children: Array.isArray(member.children) ? member.children.map((c: { name?: string; gender?: string; dateOfBirth?: string }) => ({ name: c?.name || '', gender: c?.gender || '', dateOfBirth: c?.dateOfBirth || '' })) : [],
      dateOfEncounter: member.dateOfEncounter || '',
      attendanceStartDate: toManilaDateInput(member.attendanceStartDate),
      ministryStartDate: toManilaDateInput(
        member.ministryHistory?.find((row) => !row.endDate)?.startDate ?? '',
      ),
    });
    setPendingPhotoDataUrl(null);
    setShowEditDialog(true);
  };

  // Handle update member
  const handleUpdateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!editingMember || isSavingPhoto) return;

    if (userRole === 'SUPER_USER') {
      const communityIdError = communityIdEditError(editForm.communityId, editingMember.communityId);
      if (communityIdError) {
        toast.error(communityIdError);
        return;
      }
    }

    // Only send fields that are allowed by the backend DTO
    // Apostolate/ministry: send null when empty so backend validation accepts (valid apostolates list)
    const apostolate = (editForm.apostolate || '').trim() || null;
    const ministry = (editForm.ministry || '').trim() || null;

    const updateData: Record<string, string | number | null | Array<{ name?: string; gender?: string; dateOfBirth?: string }>> = {
      firstName: editForm.firstName,
      lastName: editForm.lastName,
      middleName: editForm.middleName || null,
      suffix: editForm.suffix || null,
      nickname: editForm.nickname || null,
      email: editForm.email || null,
      phone: editForm.phone || null,
      city: resolveCityCode(editForm.city, editForm.cityOthers),
      encounterType: getEncounterTypeShort(editForm.encounterType),
      classNumber: editForm.classNumber,
      apostolate,
      ministry,
      serviceArea: editForm.serviceArea || null,
      gender: editForm.gender?.trim() || null,
      profession: editForm.profession?.trim() || null,
      civilStatus: editForm.civilStatus?.trim() || null,
      dateOfBirth: editForm.dateOfBirth?.trim() || null,
      spouseName: editForm.spouseName?.trim() || null,
      dateOfMarriage: editForm.dateOfMarriage?.trim() || null,
      numberOfChildren: editForm.numberOfChildren,
      children: editForm.children?.length ? editForm.children : [],
      dateOfEncounter: editForm.dateOfEncounter?.trim() || null,
      attendanceStartDate: editForm.attendanceStartDate?.trim() || null,
      ministryStartDate: editForm.ministryStartDate?.trim() || null,
    };
    if (userRole === 'SUPER_USER' && editForm.communityId?.trim()) {
      updateData.communityId = communityIdToSend(editForm.communityId, editingMember.communityId);
    }
    // Upload a photo that didn't save earlier through the photo endpoint (long timeout),
    // so the profile save itself stays fast.
    if (pendingPhotoDataUrl) {
      setIsSavingPhoto(true);
      try {
        const photoUrl = await membersService.uploadMemberPhoto(editingMember.id, pendingPhotoDataUrl);
        setPendingPhotoDataUrl(null);
        setMembers((prev) =>
          prev.map((m) => (m.id === editingMember.id ? { ...m, photoUrl } : m)),
        );
      } catch (error) {
        toast.error('Could not save photo', {
          description: `${getErrorMessage(error, 'Please try again')} Your other changes were not saved yet.`,
          duration: 6000,
        });
        return;
      } finally {
        setIsSavingPhoto(false);
      }
    }

    // Remove undefined values
    Object.keys(updateData).forEach(key => {
      if (updateData[key] === undefined) {
        delete updateData[key];
      }
    });

    try {
      const saved = await membersService.update(editingMember.id, updateData as UpdateMemberRequest);
      toast.success('Member Updated', {
        description: 'The member has been updated successfully.',
      });
      if (editingMember.user?.adminActivationRequired && saved.user?.adminActivationRequired === false) {
        toast.success(`Login activated for ${memberRowDisplayName(editingMember)}`);
      }
      setPendingPhotoDataUrl(null);
      setShowEditDialog(false);
      setEditingMember(null);
      reloadCurrentPage();
    } catch (error: unknown) {
      const description = getErrorMessage(error, 'Failed to update member');
      const isDuplicateCommunityId = /community id|already in use/i.test(description);
      toast.error(isDuplicateCommunityId ? 'Duplicate Community ID' : 'Update failed', {
        description,
        duration: 6000,
      });
      // Keep dialog open so user can correct Community ID; do not rethrow
    }
  };

  // Show loading state while checking auth
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
        <div className="text-center">
          <Loader2 className="w-12 h-12 animate-spin mx-auto mb-4 text-purple-600" />
          <div className="text-2xl text-gray-700">Loading...</div>
        </div>
      </div>
    );
  }

  // Only show access denied after auth check is complete
  if (!canAccess) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
        <Card className="max-w-md w-full">
          <CardContent className="p-8 text-center">
            <div className="text-6xl mb-4">🔒</div>
            <h2 className="text-2xl font-bold mb-2 text-gray-800">Access Denied</h2>
            <p className="text-lg text-gray-600 mb-4">
              You don't have permission to access Members Management.
            </p>
            <Link href="/dashboard">
              <Button>
                <ArrowLeft className="w-4 h-4 mr-2" />
                Back to Dashboard
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <DashboardHeader />
      <div className="p-4 md:p-6">
        <div className="bg-white p-4 md:p-6 rounded-xl shadow-lg">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center mb-6 space-y-4 sm:space-y-0">
            <h2 className="text-xl md:text-2xl font-bold text-gray-800">Members Management</h2>
            <div className="flex flex-col sm:flex-row space-y-2 sm:space-y-0 sm:space-x-3">
              {canAddMembers() && (
                <Button 
                  onClick={() => {
                    const signupUrl = `${window.location.origin}/signup`;
                    window.open(signupUrl, '_blank');
                  }}
                  className="bg-green-600 text-white hover:bg-green-700"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Open Signup Page
                </Button>
              )}
              {canAddMember && (
                <Button
                  onClick={() => setShowAddMemberDialog(true)}
                  className="bg-purple-700 text-white hover:bg-purple-800"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Add member
                </Button>
              )}
              <Button 
                onClick={reloadCurrentPage}
                disabled={loading}
                variant="outline"
                className="bg-gray-600 text-white hover:bg-gray-700"
              >
                <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
              <Button
                onClick={exportAllMembersQRForPrinting}
                disabled={exportingAllQR || members.length === 0}
                variant="outline"
                className="bg-purple-600 text-white hover:bg-purple-700 border-purple-600"
              >
                {exportingAllQR ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Download className="w-4 h-4 mr-2" />
                )}
                Export all QR codes for ID printing
              </Button>
            </div>
          </div>

          {/* Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
            <div>
              <label htmlFor="member-search" className="block text-sm font-medium text-gray-700 mb-2">Search Members</label>
              <div className="flex space-x-2">
                <Input
                  id="member-search"
                  name="memberSearch"
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search by name or community ID..."
                  className="flex-1"
                />
              </div>
            </div>

            <div>
              <label htmlFor="filter-apostolate" className="block text-sm font-medium text-gray-700 mb-2">Filter by Apostolate</label>
              <Select value={filterApostolate} onValueChange={(v) => { setFilterApostolate(v); setFilterMinistry('ALL'); }}>
                <SelectTrigger id="filter-apostolate">
                  <SelectValue placeholder="All Apostolates" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Apostolates</SelectItem>
                  {APOSTOLATES.map(ap => (
                    <SelectItem key={ap} value={ap}>{ap}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <label htmlFor="filter-ministry" className="block text-sm font-medium text-gray-700 mb-2">Filter by Ministry</label>
              <Select
                value={filterMinistry}
                onValueChange={setFilterMinistry}
                disabled={filterApostolate !== 'ALL' && ministryOptions.length === 0}
              >
                <SelectTrigger id="filter-ministry">
                  <SelectValue placeholder={filterApostolate !== 'ALL' ? `Ministries in ${filterApostolate}` : 'All Ministries'} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Ministries</SelectItem>
                  {ministryOptions.map(ministry => (
                    <SelectItem key={ministry} value={ministry}>{ministry}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <label htmlFor="filter-role" className="block text-sm font-medium text-gray-700 mb-2">Filter by Role</label>
              <Select value={filterRole} onValueChange={setFilterRole}>
                <SelectTrigger id="filter-role">
                  <SelectValue placeholder="All Roles" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Roles</SelectItem>
                  {USER_ROLES.map(role => (
                    <SelectItem key={role.value} value={role.value}>{role.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <label htmlFor="filter-status" className="block text-sm font-medium text-gray-700 mb-2">Filter by Status</label>
              <Select value={filterStatus} onValueChange={setFilterStatus}>
                <SelectTrigger id="filter-status">
                  <SelectValue placeholder="All Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Status</SelectItem>
                  {MEMBER_STATUSES.map(status => (
                    <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Sort Toggle */}
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center space-x-3 flex-wrap gap-y-2">
              <span className="text-sm text-gray-600">Ministry Coordinators at top, then A–Z by name.</span>
              <label htmlFor="sort-alphabetically" className="flex items-center space-x-2 cursor-pointer">
                <input
                  id="sort-alphabetically"
                  name="sortAlphabetically"
                  type="checkbox"
                  checked={sortAlphabetically}
                  onChange={(e) => setSortAlphabetically(e.target.checked)}
                  className="w-4 h-4 text-purple-600 border-gray-300 rounded focus:ring-purple-500"
                />
                <span className="text-sm font-medium text-gray-700">Sort Alphabetically (by Last Name)</span>
              </label>
            </div>

            {(filterRole !== 'ALL' || filterStatus !== 'ALL' || filterApostolate !== 'ALL' || filterMinistry !== 'ALL' || searchTerm.trim() || sortAlphabetically) && (
              <Button
                variant="outline"
                onClick={() => {
                  setFilterRole('ALL');
                  setFilterStatus('ALL');
                  setFilterApostolate('ALL');
                  setFilterMinistry('ALL');
                  setSearchTerm('');
                  setSortAlphabetically(false);
                }}
                className="text-sm text-purple-600 hover:text-purple-800"
              >
                Clear All Filters
              </Button>
            )}
          </div>

          {canBulkDelete && (
            <div className="mb-4 flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-base font-medium text-gray-800">
                {selectedMemberIds.length === 0
                  ? 'Select members with the checkboxes, then remove them permanently.'
                  : `${selectedMemberIds.length} member${selectedMemberIds.length === 1 ? '' : 's'} selected`}
              </p>
              <Button
                type="button"
                className="h-12 w-full bg-red-700 text-lg text-white hover:bg-red-800 sm:w-auto"
                disabled={selectedMemberIds.length === 0}
                onClick={() => setShowBulkDeleteDialog(true)}
              >
                Remove selected permanently
              </Button>
            </div>
          )}

          {/* Members Table */}
          <div className="bg-gray-50 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-gray-200">
                    {canBulkDelete && (
                      <TableHead className="w-16 px-3 py-3 text-left text-sm font-medium text-gray-700">
                        <label className="flex min-h-12 min-w-12 items-center justify-center">
                          <input
                            type="checkbox"
                            className="h-7 w-7 rounded border-gray-400 text-red-700 focus:ring-red-600"
                            checked={allSelectableSelected}
                            onChange={(event) => toggleSelectAllOnPage(event.target.checked)}
                            aria-label="Select all members on this page"
                          />
                        </label>
                      </TableHead>
                    )}
                    <TableHead className="px-4 py-3 text-left text-sm font-medium text-gray-700">Name</TableHead>
                    <TableHead className="px-4 py-3 text-left text-sm font-medium text-gray-700">Community ID</TableHead>
                    <TableHead className="px-4 py-3 text-left text-sm font-medium text-gray-700">Ministry/Apostolate</TableHead>
                    <TableHead className="px-4 py-3 text-left text-sm font-medium text-gray-700">Role</TableHead>
                    <TableHead className="px-4 py-3 text-left text-sm font-medium text-gray-700">Status</TableHead>
                    <TableHead className="px-4 py-3 text-left text-sm font-medium text-gray-700">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="divide-y divide-gray-200">
                  {membersLoading ? (
                    <TableRow>
                      <TableCell colSpan={tableColSpan} className="px-4 py-8 text-center text-gray-500">
                        Loading members...
                      </TableCell>
                    </TableRow>
                  ) : filteredMembers.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={tableColSpan} className="px-4 py-8 text-center text-gray-500">
                        {searchTerm.trim() || filterRole !== 'ALL' || filterStatus !== 'ALL' || filterMinistry !== 'ALL'
                          ? 'No members match your filters'
                          : 'No members found'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredMembers.map((member) => {
                      const displayName = memberRowDisplayName(member);
                      const protectedFromBulk = isProtectedFromBulkDelete(member);
                      
                      return (
                        <TableRow key={member.id} className="hover:bg-gray-100">
                          {canBulkDelete && (
                            <TableCell className="px-3 py-3">
                              <label className="flex min-h-12 min-w-12 items-center justify-center">
                                <input
                                  type="checkbox"
                                  className="h-7 w-7 rounded border-gray-400 text-red-700 focus:ring-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                                  checked={selectedMemberIds.includes(member.id)}
                                  disabled={protectedFromBulk}
                                  onChange={(event) => toggleSelectedMember(member.id, event.target.checked)}
                                  aria-label={`Select ${displayName} ${member.communityId}`}
                                  title={
                                    member.userId === currentUserId
                                      ? 'You cannot remove your own account'
                                      : member.user?.role === 'SUPER_USER'
                                        ? 'SUPER_USER accounts cannot be removed'
                                        : `Select ${displayName}`
                                  }
                                />
                              </label>
                            </TableCell>
                          )}
                          <TableCell className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              {member.photoUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={withPhotoCacheBust(member.photoUrl, member.updatedAt)}
                                  alt=""
                                  className="w-10 h-10 rounded-full object-cover object-top border border-gray-200 shrink-0"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-full bg-gray-200 shrink-0" />
                              )}
                              <p className="font-medium text-gray-900">{displayName}</p>
                            </div>
                          </TableCell>
                          <TableCell className="px-4 py-3">
                            <span className="font-mono text-sm bg-gray-200 px-2 py-1 rounded">
                              {member.communityId}
                            </span>
                          </TableCell>
                          <TableCell className="px-4 py-3">
                            <div>
                              <p className="text-sm font-medium text-gray-900">{member.ministry || '-'}</p>
                              <p className="text-xs text-gray-500">{member.apostolate || ''}</p>
                            </div>
                          </TableCell>
                          <TableCell className="px-4 py-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Select
                                value={pendingRoleByMemberId[member.id] ?? member.user.role}
                                onValueChange={(value) => handleRoleSelectChange(member.id, value)}
                                disabled={userRole !== 'SUPER_USER' && userRole !== 'ADMINISTRATOR' && userRole !== 'DCS'}
                              >
                                <SelectTrigger className="text-sm border border-gray-300 rounded px-2 py-1 w-[140px]">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {USER_ROLES.map(role => {
                                    // Only Super User can assign Administrator or Super User
                                    if ((role.value === 'SUPER_USER' || role.value === 'ADMINISTRATOR') && userRole !== 'SUPER_USER') {
                                      return null;
                                    }
                                    return (
                                      <SelectItem key={role.value} value={role.value}>{role.label}</SelectItem>
                                    );
                                  })}
                                </SelectContent>
                              </Select>
                              {(userRole === 'SUPER_USER' || userRole === 'ADMINISTRATOR' || userRole === 'DCS') &&
                               pendingRoleByMemberId[member.id] !== undefined &&
                               pendingRoleByMemberId[member.id] !== member.user.role && (
                                <Button
                                  size="sm"
                                  variant="default"
                                  className="h-8 px-2 text-xs bg-purple-600 hover:bg-purple-700"
                                  onClick={() => handleSaveRole(member.id)}
                                  disabled={roleSaveLoading === member.id}
                                >
                                  {roleSaveLoading === member.id ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <>
                                      <Save className="w-3.5 h-3.5 mr-1" />
                                      Save
                                    </>
                                  )}
                                </Button>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="px-4 py-3">
                            <Button
                              onClick={() => handleToggleStatus(member.id)}
                              className={`px-3 py-1 rounded-full text-xs font-medium ${
                                member.user.isActive
                                  ? 'bg-green-100 text-green-800 hover:bg-green-200'
                                  : 'bg-gray-100 text-gray-800 hover:bg-red-200'
                              }`}
                            >
                              {member.user.isActive ? 'Active' : 'Inactive'}
                            </Button>
                            {member.user?.adminActivationRequired && (
                              <Badge
                                variant="outline"
                                className="mt-1 block w-fit border-amber-400 bg-amber-50 text-xs text-amber-800"
                                title="Added by an admin without a mobile. Add a mobile in Edit to enable login."
                              >
                                No login yet
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="px-4 py-3">
                            <div className="flex space-x-2">
                              <Button 
                                variant="ghost"
                                size="sm"
                                onClick={() => handleGenerateQR(member)}
                                className="text-green-600 hover:text-green-800"
                              >
                                QR Code
                              </Button>
                              {canEditMember(member) && (
                                <Button 
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleEditMember(member)}
                                  className="text-purple-600 hover:text-purple-800"
                                >
                                  Edit
                                </Button>
                              )}
                              {(userRole === 'SUPER_USER' || userRole === 'ADMINISTRATOR' || userRole === 'DCS') && member.user?.isActive && (
                                <Button 
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleDeleteMember(member.id)}
                                  disabled={member.userId === currentUserId}
                                  title={member.userId === currentUserId ? 'You cannot deactivate your own account' : 'Deactivate member'}
                                  className="text-gray-600 hover:text-gray-800 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  Delete
                                </Button>
                              )}
                              {(userRole === 'SUPER_USER' || userRole === 'ADMINISTRATOR' || userRole === 'DCS') && !member.user?.isActive && (
                                <Button 
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handlePermanentDelete(member.id)}
                                  disabled={member.userId === currentUserId}
                                  title={member.userId === currentUserId ? 'You cannot remove your own account' : 'Permanently remove member and account'}
                                  className="text-red-600 hover:text-red-800 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  Remove permanently
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Pagination bar */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4">
            <div className="text-sm text-gray-600 flex flex-wrap items-center gap-x-2 gap-y-1">
              {totalMembers > 0 ? (
                <span>
                  Showing{' '}
                  <strong>
                    {(page - 1) * pageSize + 1}
                    –{Math.min(page * pageSize, totalMembers)}
                  </strong>{' '}
                  of <strong>{totalMembers}</strong>
                </span>
              ) : (
                <span>No members</span>
              )}
              {filteredMembers.length !== members.length ? (
                <span className="text-amber-700">
                  · {filteredMembers.length} match local filter on this page
                </span>
              ) : null}
              <span className="hidden sm:inline text-gray-400">·</span>
              <label className="flex items-center gap-1 text-gray-600">
                Rows per page:
                <Select
                  value={String(pageSize)}
                  onValueChange={(v) => setPageSize(parseInt(v, 10))}
                >
                  <SelectTrigger className="h-8 w-[78px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    {PAGE_SIZE_OPTIONS.map((size) => (
                      <SelectItem key={size} value={String(size)}>
                        {size}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={() => goToPage(1)}
                disabled={page <= 1 || membersLoading}
                title="First page"
              >
                <ChevronsLeft className="w-4 h-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={() => goToPage(page - 1)}
                disabled={page <= 1 || membersLoading}
              >
                <ChevronLeft className="w-4 h-4 mr-1" /> Previous
              </Button>
              <span className="px-2 text-sm font-medium text-gray-700 whitespace-nowrap">
                Page {page} of {Math.max(1, totalPages)}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={() => goToPage(page + 1)}
                disabled={page >= totalPages || membersLoading}
              >
                Next <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={() => goToPage(totalPages)}
                disabled={page >= totalPages || membersLoading}
                title="Last page"
              >
                <ChevronsRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </div>
        {showBackToTop && (
          <Button
            type="button"
            size="icon"
            className="fixed bottom-6 right-6 z-40 h-10 w-10 rounded-full bg-purple-600 text-white shadow-lg hover:bg-purple-700"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            title="Back to top"
            aria-label="Back to top"
          >
            <ChevronUp className="h-5 w-5" />
          </Button>
        )}

        {/* QR Code Modal */}
        {showQRCode && selectedMember && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white p-6 rounded-xl shadow-lg max-w-md w-full mx-4">
              <h3 className="text-lg font-semibold mb-4">
                QR Code for {selectedMember.nickname || selectedMember.firstName} {selectedMember.lastName}
              </h3>
              <div className="text-center">
                <img src={showQRCode} alt="Member QR Code" className="mx-auto mb-4" />
                <p className="text-sm text-gray-600 mb-2">
                  Community ID: <span className="font-mono font-bold">{selectedMember.communityId}</span>
                </p>
                <p className="text-xs text-gray-500 mb-4">
                  This QR code can be used for quick check-in at events
                </p>
              </div>
              <div className="flex justify-end space-x-3">
                <Button
                  onClick={() => {
                    if (showQRCode) {
                      downloadQRCode(showQRCode, selectedMember.communityId);
                    }
                  }}
                  className="bg-purple-600 text-white hover:bg-purple-700"
                >
                  <Download className="w-4 h-4 mr-2" />
                  Download
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setShowQRCode(null);
                    setSelectedMember(null);
                  }}
                >
                  Close
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Edit Member Dialog - Part 1: Personal Information */}
        {showEditDialog && editingMember && (
          <Dialog
            open={showEditDialog}
            onOpenChange={(open) => {
              if (!open && isSavingPhoto) return;
              if (!open) {
                setPendingPhotoDataUrl(null);
                setEditingMember(null);
              }
              setShowEditDialog(open);
            }}
          >
            <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto bg-white">
              <DialogHeader>
                <DialogTitle className="text-lg font-semibold">Edit Member Profile</DialogTitle>
                <DialogDescription className="sr-only">
                  Edit personal and ministry information for this member. Align the ID photo, then use this photo to save.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleUpdateMember} className="space-y-6">
                {/* Personal Information */}
                <div className="bg-gray-50 p-4 rounded-lg">
                  <h4 className="text-md font-semibold text-gray-800 mb-4">Personal Information</h4>
                  {isSavingPhoto && (
                    <p
                      role="status"
                      className="mb-3 text-sm text-purple-900 bg-purple-50 border border-purple-200 rounded-lg px-3 py-2"
                    >
                      Saving photo… may take ~15s
                    </p>
                  )}
                  {editingMember && (
                    <div className="mb-4">
                      <IdPhotoUpload
                        currentPhoto={withPhotoCacheBust(editingMember.photoUrl, editingMember.updatedAt)}
                        accentColor="#7c3aed"
                        required
                        flow="admin"
                        onPhotoProcessed={async (dataUrl) => {
                          if (!dataUrl) {
                            setPendingPhotoDataUrl(null);
                            return;
                          }
                          setPendingPhotoDataUrl(dataUrl);
                          setIsSavingPhoto(true);
                          try {
                            const photoUrl = await membersService.uploadMemberPhoto(
                              editingMember.id,
                              dataUrl,
                            );
                            setPendingPhotoDataUrl(null);
                            const nextUpdatedAt = new Date().toISOString();
                            setEditingMember({ ...editingMember, photoUrl, updatedAt: nextUpdatedAt });
                            setMembers((prev) =>
                              prev.map((m) =>
                                m.id === editingMember.id ? { ...m, photoUrl, updatedAt: nextUpdatedAt } : m,
                              ),
                            );
                            toast.success('ID photo saved');
                          } catch (error) {
                            toast.error('Could not save photo', {
                              description: `${getErrorMessage(error, 'Please try again')} Click Save Changes to retry.`,
                            });
                          } finally {
                            setIsSavingPhoto(false);
                          }
                        }}
                      />
                      <ReplacePhotoAsIs
                        member={editingMember}
                        disabled={isSavingPhoto}
                        onReplaced={({ photoUrl }) => {
                          const nextUpdatedAt = new Date().toISOString();
                          setEditingMember((prev) =>
                            prev && prev.id === editingMember.id ? { ...prev, photoUrl, updatedAt: nextUpdatedAt } : prev,
                          );
                          setMembers((prev) =>
                            prev.map((m) =>
                              m.id === editingMember.id ? { ...m, photoUrl, updatedAt: nextUpdatedAt } : m,
                            ),
                          );
                        }}
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="edit-first-name" className="block text-sm font-medium text-gray-700 mb-2">First Name *</Label>
                      <Input
                        id="edit-first-name"
                        name="firstName"
                        type="text"
                        value={editForm.firstName}
                        onChange={(e) => handleProfileInputChange('firstName', e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <Label htmlFor="edit-last-name" className="block text-sm font-medium text-gray-700 mb-2">Last Name *</Label>
                      <Input
                        id="edit-last-name"
                        name="lastName"
                        type="text"
                        value={editForm.lastName}
                        onChange={(e) => handleProfileInputChange('lastName', e.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="edit-middle-name" className="block text-sm font-medium text-gray-700 mb-2">Middle Name</Label>
                    <Input
                      id="edit-middle-name"
                      name="middleName"
                      type="text"
                      value={editForm.middleName}
                      onChange={(e) => handleProfileInputChange('middleName', e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="edit-nickname" className="block text-sm font-medium text-gray-700 mb-2">Nickname</Label>
                    <Input
                      id="edit-nickname"
                      name="nickname"
                      type="text"
                      value={editForm.nickname}
                      onChange={(e) => handleProfileInputChange('nickname', e.target.value)}
                      placeholder="Optional"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="edit-email" className="block text-sm font-medium text-gray-700 mb-2">Email</Label>
                      <Input
                        id="edit-email"
                        name="email"
                        type="email"
                        value={editForm.email}
                        onChange={(e) => setEditForm({...editForm, email: e.target.value})}
                      />
                    </div>
                    <div>
                      <Label htmlFor="edit-phone" className="block text-sm font-medium text-gray-700 mb-2">Phone</Label>
                      <Input
                        id="edit-phone"
                        name="phone"
                        type="tel"
                        value={editForm.phone}
                        onChange={(e) => setEditForm({...editForm, phone: e.target.value})}
                        aria-describedby={editingMember?.user?.adminActivationRequired ? 'edit-phone-activation-hint' : undefined}
                      />
                      {editingMember?.user?.adminActivationRequired && (
                        <p id="edit-phone-activation-hint" className="mt-1 text-sm text-amber-800">
                          Adding a mobile number activates login. The member then sets a password via Forgot Password.
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4 mt-4">
                    <div>
                      <Label htmlFor="edit-gender" className="block text-sm font-medium text-gray-700 mb-2">Gender *</Label>
                      <Select value={editForm.gender} onValueChange={(value) => setEditForm({...editForm, gender: value})}>
                        <SelectTrigger id="edit-gender">
                          <SelectValue placeholder="Select Gender" />
                        </SelectTrigger>
                        <SelectContent>
                          {GENDERS.map(gender => (
                            <SelectItem key={gender.value} value={gender.value}>{gender.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="edit-profession" className="block text-sm font-medium text-gray-700 mb-2">Profession/Occupation</Label>
                      <Input
                        id="edit-profession"
                        name="profession"
                        type="text"
                        value={editForm.profession}
                        onChange={(e) => setEditForm({...editForm, profession: e.target.value})}
                        placeholder="e.g., Teacher, Engineer, Doctor"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4 mt-4">
                    <div>
                      <Label htmlFor="edit-civil-status" className="block text-sm font-medium text-gray-700 mb-2">Civil Status *</Label>
                      <Select value={editForm.civilStatus} onValueChange={(value) => setEditForm({...editForm, civilStatus: value})}>
                        <SelectTrigger id="edit-civil-status">
                          <SelectValue placeholder="Select Civil Status" />
                        </SelectTrigger>
                        <SelectContent>
                          {CIVIL_STATUSES.map(status => (
                            <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="edit-date-of-birth" className="block text-sm font-medium text-gray-700 mb-2">Date of Birth</Label>
                      <Input
                        id="edit-date-of-birth"
                        name="dateOfBirth"
                        type="date"
                        value={editForm.dateOfBirth}
                        onChange={(e) => setEditForm({...editForm, dateOfBirth: e.target.value})}
                      />
                    </div>
                  </div>
                </div>

                {/* Family Information */}
                {editForm.civilStatus === 'Married' && (
                  <div className="bg-green-50 p-4 rounded-lg">
                    <h4 className="text-md font-semibold text-gray-800 mb-4">Family Information</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="edit-spouse-name" className="block text-sm font-medium text-gray-700 mb-2">Full Name of Spouse</Label>
                        <Input
                          id="edit-spouse-name"
                          name="spouseName"
                          type="text"
                          value={editForm.spouseName}
                          onChange={(e) => setEditForm({...editForm, spouseName: e.target.value})}
                          placeholder="Full name of spouse"
                        />
                      </div>
                      <div>
                        <Label htmlFor="edit-date-of-marriage" className="block text-sm font-medium text-gray-700 mb-2">Date of Marriage</Label>
                        <Input
                          id="edit-date-of-marriage"
                          name="dateOfMarriage"
                          type="date"
                          value={editForm.dateOfMarriage}
                          onChange={(e) => setEditForm({...editForm, dateOfMarriage: e.target.value})}
                        />
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="edit-number-of-children" className="block text-sm font-medium text-gray-700 mb-2">Number of Children</Label>
                      <Input
                        id="edit-number-of-children"
                        name="numberOfChildren"
                        type="number"
                        min="0"
                        value={editForm.numberOfChildren}
                        onChange={(e) => setEditForm({...editForm, numberOfChildren: parseInt(e.target.value) || 0})}
                        placeholder="0"
                      />
                    </div>
                    {editForm.numberOfChildren > 0 && (
                      <div className="space-y-4 mt-4">
                        <h5 className="text-sm font-medium text-gray-700 mb-2">Children Information</h5>
                        {Array.from({ length: editForm.numberOfChildren }, (_, index) => (
                          <div key={index} className="bg-white p-4 rounded-lg border border-gray-200">
                            <h6 className="text-sm font-medium text-gray-600 mb-3">Child {index + 1}</h6>
                            <div className="grid grid-cols-2 gap-4">
                              <div>
                                <Label htmlFor={`edit-child-${index}-name`} className="block text-sm font-medium text-gray-700 mb-2">Full Name</Label>
                                <Input
                                  id={`edit-child-${index}-name`}
                                  name={`child-${index}-name`}
                                  type="text"
                                  value={editForm.children[index]?.name || ''}
                                  onChange={(e) => {
                                    const newChildren = [...editForm.children];
                                    newChildren[index] = { ...newChildren[index], name: e.target.value };
                                    setEditForm({...editForm, children: newChildren});
                                  }}
                                  placeholder="Child's full name"
                                />
                              </div>
                              <div>
                                <Label htmlFor={`edit-child-${index}-gender`} className="block text-sm font-medium text-gray-700 mb-2">Gender</Label>
                                <Select
                                  value={editForm.children[index]?.gender || ''}
                                  onValueChange={(value) => {
                                    const newChildren = [...editForm.children];
                                    newChildren[index] = { ...newChildren[index], gender: value };
                                    setEditForm({...editForm, children: newChildren});
                                  }}
                                >
                                  <SelectTrigger id={`edit-child-${index}-gender`}>
                                    <SelectValue placeholder="Select Gender" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {GENDERS.map(gender => (
                                      <SelectItem key={gender.value} value={gender.value}>{gender.label}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>
                            <div className="mt-4">
                              <Label htmlFor={`edit-child-${index}-dob`} className="block text-sm font-medium text-gray-700 mb-2">Date of Birth</Label>
                              <Input
                                id={`edit-child-${index}-dob`}
                                name={`child-${index}-dateOfBirth`}
                                type="date"
                                value={editForm.children[index]?.dateOfBirth || ''}
                                onChange={(e) => {
                                  const newChildren = [...editForm.children];
                                  newChildren[index] = { ...newChildren[index], dateOfBirth: e.target.value };
                                  setEditForm({...editForm, children: newChildren});
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Ministry Information */}
                <div className="bg-purple-50 p-4 rounded-lg">
                  <h4 className="text-md font-semibold text-gray-800 mb-4">Ministry Information</h4>
                  <div>
                    <Label htmlFor="edit-apostolate" className="block text-sm font-medium text-gray-700 mb-2">Apostolate *</Label>
                    <Select
                      value={editForm.apostolate}
                      onValueChange={(value) => setEditForm({...editForm, apostolate: value, ministry: ''})}
                    >
                      <SelectTrigger id="edit-apostolate">
                        <SelectValue placeholder="Select Apostolate" />
                      </SelectTrigger>
                      <SelectContent>
                        {APOSTOLATES.map(apostolate => (
                          <SelectItem key={apostolate} value={apostolate}>{apostolate}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="edit-ministry" className="block text-sm font-medium text-gray-700 mb-2">Ministry *</Label>
                    <Select
                      value={editForm.ministry}
                      onValueChange={(value) => {
                        const transferred = value !== (editingMember?.ministry || '');
                        setEditForm({
                          ...editForm,
                          ministry: value,
                          ministryStartDate: transferred
                            ? editForm.ministryStartDate || manilaTodayDateInput()
                            : editForm.ministryStartDate,
                        });
                      }}
                      disabled={!editForm.apostolate}
                    >
                      <SelectTrigger id="edit-ministry">
                        <SelectValue placeholder="Select Ministry" />
                      </SelectTrigger>
                      <SelectContent>
                        {getMinistriesForApostolate(editForm.apostolate).map(ministry => (
                          <SelectItem key={ministry} value={ministry}>{ministry}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="edit-attendance-start" className="block text-base font-semibold text-gray-800 mb-2">
                      Attendance start date
                    </Label>
                    <Input
                      id="edit-attendance-start"
                      name="attendanceStartDate"
                      type="date"
                      value={editForm.attendanceStartDate}
                      onChange={(e) => setEditForm({ ...editForm, attendanceStartDate: e.target.value })}
                      className="h-12 text-lg"
                    />
                    <p className="mt-2 text-base text-gray-600">
                      When this member should start being counted for Community Worship. Leave blank to use
                      their first check-in, or the date they were added if they have none yet.
                    </p>
                  </div>
                  <div>
                    <Label htmlFor="edit-ministry-start" className="block text-base font-semibold text-gray-800 mb-2">
                      Joined this ministry on
                    </Label>
                    <Input
                      id="edit-ministry-start"
                      name="ministryStartDate"
                      type="date"
                      value={editForm.ministryStartDate}
                      onChange={(e) => setEditForm({ ...editForm, ministryStartDate: e.target.value })}
                      className="h-12 text-lg"
                    />
                    <p className="mt-2 text-base text-gray-600">
                      If they transferred from another ministry, set the date they started here. Their
                      attendance record moves with them. Changing ministry closes the old assignment the day
                      before this date.
                    </p>
                  </div>
                  <div>
                    <Label htmlFor="edit-service-area" className="block text-sm font-medium text-gray-700 mb-2">
                      Service Area
                      <span className="ml-2 text-xs font-normal text-gray-500">
                        (Optional - e.g., geographic area, zone, or specific program)
                      </span>
                    </Label>
                    <Input
                      id="edit-service-area"
                      name="serviceArea"
                      type="text"
                      value={editForm.serviceArea}
                      onChange={(e) => setEditForm({...editForm, serviceArea: e.target.value})}
                      placeholder="e.g., North Cebu, Zone 1, LSS Program"
                    />
                  </div>
                </div>

                {/* Community Information */}
                <div className={`p-4 rounded-lg ${userRole === 'SUPER_USER' ? 'bg-blue-50' : 'bg-gray-100 opacity-60'}`}>
                  <h4 className={`text-md font-semibold mb-4 ${userRole === 'SUPER_USER' ? 'text-gray-800' : 'text-gray-600'}`}>
                    Community Information
                    {userRole === 'SUPER_USER' && (
                      <span className="ml-2 text-xs text-blue-600 font-normal">(Editable for Super User)</span>
                    )}
                    {userRole !== 'SUPER_USER' && (
                      <span className="ml-2 text-xs text-gray-500 font-normal">(Read Only)</span>
                    )}
                  </h4>
                  <div>
                    <Label htmlFor="edit-community-id" className={`block text-sm font-medium mb-2 ${userRole === 'SUPER_USER' ? 'text-gray-700' : 'text-gray-500'}`}>Community ID</Label>
                    <Input
                      id="edit-community-id"
                      name="communityId"
                      type="text"
                      value={editForm.communityId}
                      onChange={(e) => setEditForm({...editForm, communityId: e.target.value.toUpperCase()})}
                      disabled={userRole !== 'SUPER_USER'}
                      readOnly={userRole !== 'SUPER_USER'}
                      className={userRole !== 'SUPER_USER' ? 'bg-gray-200 cursor-not-allowed' : ''}
                      aria-describedby={userRole === 'SUPER_USER' ? 'edit-community-id-hint' : undefined}
                    />
                    {userRole === 'SUPER_USER' && (
                      <p id="edit-community-id-hint" className="mt-1 text-xs text-gray-500">
                        Format: CEB-SPE1102, no spaces
                      </p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="edit-city" className={`block text-sm font-medium mb-2 ${userRole === 'SUPER_USER' ? 'text-gray-700' : 'text-gray-500'}`}>City / Location</Label>
                      {userRole === 'SUPER_USER' ? (
                        <>
                          <Select
                            value={editForm.city || undefined}
                            onValueChange={(value) => setEditForm({ ...editForm, city: value, ...(value !== 'OTHERS' ? { cityOthers: '' } : {}) })}
                          >
                            <SelectTrigger id="edit-city">
                              <SelectValue placeholder="Select city or location" />
                            </SelectTrigger>
                            <SelectContent>
                              {ENCOUNTER_CITY_OPTIONS.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {editForm.city === 'OTHERS' && (
                            <Input
                              id="edit-city-others"
                              name="cityOthers"
                              type="text"
                              placeholder={CITY_OTHERS_PLACEHOLDER}
                              value={editForm.cityOthers}
                              onChange={(e) => setEditForm({ ...editForm, cityOthers: e.target.value })}
                              className="mt-2"
                            />
                          )}
                        </>
                      ) : (
                        <p className="text-gray-700">{editingMember ? (getCityLabel(editingMember.city) || editingMember.city || '-') : '-'}</p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="edit-encounter-type" className={`block text-sm font-medium mb-2 ${userRole === 'SUPER_USER' ? 'text-gray-700' : 'text-gray-500'}`}>Encounter Type</Label>
                      {userRole === 'SUPER_USER' ? (
                        <Select
                          value={editForm.encounterType}
                          onValueChange={(value) => setEditForm({...editForm, encounterType: value})}
                        >
                          <SelectTrigger id="edit-encounter-type">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {ENCOUNTER_TYPES.map(type => (
                              <SelectItem key={type.value} value={type.label}>{type.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          id="edit-encounter-type"
                          name="encounterType"
                          type="text"
                          value={editForm.encounterType}
                          disabled
                          readOnly
                          className="bg-gray-200 cursor-not-allowed"
                        />
                      )}
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="edit-class-number" className={`block text-sm font-medium mb-2 ${userRole === 'SUPER_USER' ? 'text-gray-700' : 'text-gray-500'}`}>Class Number</Label>
                    <Input
                      id="edit-class-number"
                      name="classNumber"
                      type="number"
                      min="1"
                      max="1000"
                      value={editForm.classNumber}
                      onChange={(e) => setEditForm({...editForm, classNumber: e.target.value})}
                      disabled={userRole !== 'SUPER_USER'}
                      readOnly={userRole !== 'SUPER_USER'}
                      className={userRole !== 'SUPER_USER' ? 'bg-gray-200 cursor-not-allowed' : ''}
                    />
                  </div>
                  <div>
                    <Label htmlFor="edit-date-of-encounter" className="block text-sm font-medium text-gray-700 mb-2">
                      Date of {editForm.encounterType || 'Encounter'}
                    </Label>
                    <Input
                      id="edit-date-of-encounter"
                      name="dateOfEncounter"
                      type="date"
                      value={editForm.dateOfEncounter}
                      onChange={(e) => setEditForm({...editForm, dateOfEncounter: e.target.value})}
                    />
                  </div>
                </div>

                <div className="flex justify-end space-x-3 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isSavingPhoto}
                    onClick={() => {
                      if (isSavingPhoto) return;
                      setPendingPhotoDataUrl(null);
                      setShowEditDialog(false);
                      setEditingMember(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={isSavingPhoto}
                    className="bg-purple-600 text-white hover:bg-purple-700"
                  >
                    Save Changes
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        )}

        {/* Role Assignment Dialog */}
        {showRoleAssignmentDialog && roleAssignmentMember && (
          <Dialog open={showRoleAssignmentDialog} onOpenChange={setShowRoleAssignmentDialog}>
            <DialogContent className="max-w-md bg-white">
              <DialogHeader>
                <DialogTitle>Assign Role: {getRoleDisplayName(roleAssignmentForm.role)}</DialogTitle>
                <DialogDescription>
                  Assigning role to {roleAssignmentMember.nickname || roleAssignmentMember.firstName} {roleAssignmentMember.lastName}
                </DialogDescription>
              </DialogHeader>
              
              <div className="space-y-4 py-4">
                {roleAssignmentForm.role === 'CLASS_SHEPHERD' && (
                  <>
                    <div>
                      <Label htmlFor="role-shepherd-encounter-type" className="text-base font-semibold text-gray-700">
                        Encounter Type *
                      </Label>
                      <Select
                        value={roleAssignmentForm.shepherdEncounterType}
                        onValueChange={(value) => setRoleAssignmentForm({...roleAssignmentForm, shepherdEncounterType: value})}
                      >
                        <SelectTrigger id="role-shepherd-encounter-type" className="mt-2 h-12 text-lg">
                          <SelectValue placeholder="Select Encounter Type" />
                        </SelectTrigger>
                        <SelectContent>
                          {ENCOUNTER_TYPES.map(type => (
                            <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="role-shepherd-class-number" className="text-base font-semibold text-gray-700">
                        Class Number *
                        <span className="ml-2 text-xs font-normal text-gray-500">
                          (The encounter class they will shepherd, e.g., 101)
                        </span>
                      </Label>
                      <Input
                        id="role-shepherd-class-number"
                        name="shepherdClassNumber"
                        type="number"
                        min="1"
                        max="999"
                        value={roleAssignmentForm.shepherdClassNumber}
                        onChange={(e) => setRoleAssignmentForm({...roleAssignmentForm, shepherdClassNumber: e.target.value})}
                        placeholder="e.g., 101"
                        className="mt-2 h-12 text-lg"
                      />
                      <p className="mt-1 text-sm text-gray-500">
                        Note: A member cannot be a shepherd of 2 encounter classes at the same time.
                      </p>
                    </div>
                  </>
                )}

                {roleAssignmentForm.role === 'MINISTRY_COORDINATOR' && (
                  <div>
                    <Label htmlFor="role-ministry" className="text-base font-semibold text-gray-700">
                      Ministry *
                      <span className="ml-2 text-xs font-normal text-gray-500">
                        (The ministry they will coordinate)
                      </span>
                    </Label>
                    <Select
                      value={roleAssignmentForm.ministry}
                      onValueChange={(value) => setRoleAssignmentForm({...roleAssignmentForm, ministry: value})}
                    >
                      <SelectTrigger id="role-ministry" className="mt-2 h-12 text-lg">
                        <SelectValue placeholder="Select Ministry" />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.values(MINISTRIES_BY_APOSTOLATE).flat().map(ministry => (
                          <SelectItem key={ministry} value={ministry}>{ministry}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="mt-1 text-sm text-gray-500">
                      Note: Ministry coordinators can only be such for one ministry at a time.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-4">
                <Button
                  variant="outline"
                  onClick={() => {
                    setShowRoleAssignmentDialog(false);
                    setRoleAssignmentMember(null);
                  }}
                >
                  Cancel
                </Button>
                <Button onClick={handleRoleAssignmentSubmit}>
                  Assign Role
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        )}

        {canAddMember && (
          <AddMemberDialog
            open={showAddMemberDialog}
            onOpenChange={setShowAddMemberDialog}
            onMemberAdded={() => reloadCurrentPage()}
          />
        )}

        {canBulkDelete && (
          <BulkPermanentDeleteDialog
            open={showBulkDeleteDialog}
            members={selectedMembers.map((member) => ({
              id: member.id,
              name: memberRowDisplayName(member),
              communityId: member.communityId,
            }))}
            onOpenChange={setShowBulkDeleteDialog}
            onConfirm={() => membersService.bulkPermanentDelete(selectedMemberIds)}
            onCompleted={() => {
              const removed = selectedMemberIds.length;
              setSelectedMemberIds([]);
              reloadCurrentPage();
              toast.success('Accounts removed', {
                description: `Permanently removed ${removed} member account(s).`,
              });
            }}
          />
        )}
      </div>
    </div>
  );
}
