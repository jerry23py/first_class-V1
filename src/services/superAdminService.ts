import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type QueryConstraint,
} from 'firebase/firestore';
import {
  DEFAULT_PERMISSION_GROUPS,
  accountStatusChangeSchema,
  adminGrantSchema,
  adminInviteSchema,
  canModifyAdminAccount,
  isActiveAdminRecord,
  permissionGroupSchema,
  systemConfigSchema,
} from '../domain/superAdminEngine.ts';
import { auth, db, handleFirestoreError } from '../lib/firebase.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  OperationType,
  Role,
  type AdminAccountStatus,
  type AdminInvite,
  type AdminPermission,
  type AdminRecord,
  type AuditCategory,
  type AuditLog,
  type Cohort,
  type CohortMembership,
  type PaginatedResult,
  type PermissionGroup,
  type PlatformGovernanceMeta,
  type Programme,
  type SortDirection,
  type SystemConfig,
  type UserProfile,
} from '../types/domain.ts';
import { recordAuditLog } from './firestoreService.ts';
import { fetchPaginatedCollection, type FirestoreFilterSpec } from './paginationService.ts';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export interface PlatformOverviewCounts {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  students: number;
  academicCoaches: number;
  admins: number;
  programmes: number;
  cohorts: number;
  openInterventions: number;
  pendingInvites: number;
}

export const DEFAULT_SYSTEM_CONFIG: Omit<SystemConfig, 'id' | 'updatedBy' | 'updatedAt'> = {
  maintenanceMode: false,
  maintenanceMessage: '',
  allowPublicSignup: true,
  requireVerifiedEmail: true,
  notifications: {
    inAppEnabled: true,
    emailVerificationNote: 'Firebase Auth email verification is active.',
    externalSmsDeferred: true,
    externalWhatsappDeferred: true,
  },
};

export interface IntegrationStatusResponse {
  ok: boolean;
  geminiConfigured: boolean;
  tallyWebhookConfigured: boolean;
  tallyWeeklyFormConfigured?: boolean;
  emailConfigured?: boolean;
  emailProvider?: 'none';
  whatsappConfigured?: boolean;
  whatsappProvider?: 'twilio' | 'none';
  upstashRedisConfigured: boolean;
  superAdminAllowlistConfigured: boolean;
  emailVerificationEnforced: boolean;
  externalStorageMigrationDeferred: boolean;
  smsWhatsappDeferred: boolean;
  paymentsDeferred: boolean;
  timestamp: string;
}

// --- Section A: Platform Overview KPIs (server-side counts) ---

export async function fetchPlatformOverviewCounts(): Promise<PlatformOverviewCounts> {
  const runCount = async (
    label: string,
    target: Parameters<typeof getCountFromServer>[0],
  ): Promise<number> => {
    try {
      const snap = await getCountFromServer(target);
      return snap.data().count;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, label);
    }
  };

  const [
    totalUsers,
    activeUsers,
    suspendedUsers,
    students,
    academicCoaches,
    admins,
    programmes,
    cohorts,
    openInterventions,
    pendingInvites,
  ] = await Promise.all([
    runCount('users', collection(db, 'users')),
    runCount('users(status=active)', query(collection(db, 'users'), where('status', '==', 'active'))),
    runCount('users(status=suspended)', query(collection(db, 'users'), where('status', '==', 'suspended'))),
    runCount('users(role=student)', query(collection(db, 'users'), where('primaryRole', '==', Role.STUDENT))),
    runCount(
      'users(role=academic_coach)',
      query(collection(db, 'users'), where('primaryRole', '==', Role.ACADEMIC_COACH)),
    ),
    runCount('admins', collection(db, 'admins')),
    runCount('programmes', collection(db, 'programmes')),
    runCount('cohorts', collection(db, 'cohorts')),
    runCount('interventions', query(collection(db, 'interventions'), where('status', '==', 'open'))),
    runCount('adminInvites', query(collection(db, 'adminInvites'), where('status', '==', 'pending'))),
  ]);

  return {
    totalUsers,
    activeUsers,
    suspendedUsers,
    students,
    academicCoaches,
    admins,
    programmes,
    cohorts,
    openInterventions,
    pendingInvites,
  };
}

// --- Section B: User Management ---

export async function listUsersPaginated(params: {
  page: number;
  pageSize: number;
  roleFilter?: Role | 'all';
  statusFilter?: UserProfile['status'] | 'all';
  orderDirection?: SortDirection;
  afterCursor?: unknown | null;
}): Promise<PaginatedResult<UserProfile>> {
  const filters: FirestoreFilterSpec[] = [];
  if (params.roleFilter && params.roleFilter !== 'all') {
    filters.push({ field: 'primaryRole', op: '==', value: params.roleFilter });
  }
  if (params.statusFilter && params.statusFilter !== 'all') {
    filters.push({ field: 'status', op: '==', value: params.statusFilter });
  }
  const hasBothFilters = filters.length === 2;
  return fetchPaginatedCollection<UserProfile>({
    collectionPath: 'users',
    page: params.page,
    pageSize: params.pageSize,
    filters,
    // Keep compatible with composite index (primaryRole, status, updatedAt) or single-field sort
    orderByField: filters.length === 1 ? undefined : 'updatedAt',
    orderDirection: hasBothFilters ? 'desc' : params.orderDirection ?? 'desc',
    afterCursor: params.afterCursor,
    mapDoc: (_id, data) => data as unknown as UserProfile,
  });
}

export async function updateUserAccountStatus(params: {
  actor: UserProfile;
  target: UserProfile;
  nextStatus: UserProfile['status'];
  reason: string;
}): Promise<void> {
  const parsed = accountStatusChangeSchema.safeParse({
    targetUid: params.target.uid,
    status: params.nextStatus,
    reason: params.reason,
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? 'Invalid account status update.');
  }
  if (params.target.uid === params.actor.uid) {
    throw new Error('You cannot suspend or deactivate your own account.');
  }
  if (params.target.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('The bootstrapped Super Admin account cannot be suspended or deactivated.');
  }

  const path = `users/${params.target.uid}`;
  try {
    await updateDoc(doc(db, 'users', params.target.uid), {
      status: parsed.data.status,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.primaryRole,
      category: 'user',
      action:
        parsed.data.status === 'suspended' ? 'user_account_suspended' : 'user_account_updated',
      entityType: 'user',
      entityId: params.target.uid,
      targetUid: params.target.uid,
      summary: `Updated account status for ${params.target.email} from ${params.target.status} to ${parsed.data.status}.`,
      beforeSummary: `status=${params.target.status}`,
      afterSummary: `status=${parsed.data.status}`,
      reason: parsed.data.reason,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserPrimaryRole(params: {
  actor: UserProfile;
  target: UserProfile;
  nextRole: Role;
  reason: string;
}): Promise<void> {
  if (params.target.uid === params.actor.uid) {
    throw new Error('You cannot change your own role.');
  }
  if (params.target.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('The bootstrapped Super Admin role cannot be modified.');
  }
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 5) {
    throw new Error('Provide a brief reason (at least 5 characters) for the audit trail.');
  }

  const path = `users/${params.target.uid}`;
  try {
    await updateDoc(doc(db, 'users', params.target.uid), {
      primaryRole: params.nextRole,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.primaryRole,
      category: 'admin',
      action: 'user_role_changed',
      entityType: 'user',
      entityId: params.target.uid,
      targetUid: params.target.uid,
      summary: `Changed primary role for ${params.target.email} from ${params.target.primaryRole} to ${params.nextRole}.`,
      beforeSummary: `primaryRole=${params.target.primaryRole}`,
      afterSummary: `primaryRole=${params.nextRole}`,
      reason: trimmedReason,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Section C: Administrator Management & Invites ---

export async function listAdminRecords(): Promise<AdminRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'admins'), limit(100)));
    return snap.docs.map((d) => d.data() as AdminRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admins');
  }
}

export async function grantOrUpdateAdminRecord(params: {
  actor: UserProfile;
  actorIsSuperAdmin: boolean;
  uid: string;
  email: string;
  role: typeof Role.SUPER_ADMIN | typeof Role.PROGRAMME_ADMIN | typeof Role.CONTENT_EDITOR;
  status: AdminAccountStatus;
  permissionGroupIds: string[];
  permissions: AdminPermission[];
  notes?: string;
  reason: string;
}): Promise<void> {
  const parsed = adminGrantSchema.safeParse({
    uid: params.uid,
    email: params.email,
    role: params.role,
    status: params.status,
    permissionGroupIds: params.permissionGroupIds,
    permissions: params.permissions,
    notes: params.notes,
    reason: params.reason,
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? 'Invalid administrator assignment.');
  }

  const allAdmins = await listAdminRecords();
  const activeSuperAdminCount = Math.max(
    1,
    allAdmins.filter((a) => a.role === Role.SUPER_ADMIN && isActiveAdminRecord(a)).length,
  );
  const existing = allAdmins.find((a) => a.uid === parsed.data.uid) ?? null;

  const check = canModifyAdminAccount({
    actorUid: params.actor.uid,
    actorIsSuperAdmin: params.actorIsSuperAdmin,
    targetUid: parsed.data.uid,
    targetEmail: parsed.data.email,
    targetCurrentRole: existing?.role ?? Role.STUDENT,
    targetCurrentStatus: existing?.status ?? 'active',
    nextRole: parsed.data.role,
    nextStatus: parsed.data.status,
    activeSuperAdminCount,
  });
  if (!check.allowed) {
    throw new Error(check.reason ?? 'Administrator modification blocked by governance policy.');
  }

  const adminRef = doc(db, 'admins', parsed.data.uid);
  const userRef = doc(db, 'users', parsed.data.uid);
  const metaRef = doc(db, 'platformMeta', 'governance');

  try {
    await runTransaction(db, async (tx) => {
      const adminSnap = await tx.get(adminRef);
      const userSnap = await tx.get(userRef);

      if (!adminSnap.exists()) {
        tx.set(adminRef, {
          uid: parsed.data.uid,
          email: parsed.data.email,
          role: parsed.data.role,
          status: parsed.data.status,
          permissionGroupIds: parsed.data.permissionGroupIds,
          permissions: parsed.data.permissions,
          notes: parsed.data.notes ?? '',
          grantedBy: params.actor.uid,
          updatedBy: params.actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(adminRef, {
          email: parsed.data.email,
          role: parsed.data.role,
          status: parsed.data.status,
          permissionGroupIds: parsed.data.permissionGroupIds,
          permissions: parsed.data.permissions,
          notes: parsed.data.notes ?? '',
          updatedBy: params.actor.uid,
          updatedAt: serverTimestamp(),
        });
      }

      if (userSnap.exists()) {
        const nextPrimaryRole =
          parsed.data.status === 'revoked' ? Role.STUDENT : parsed.data.role;
        tx.update(userRef, {
          primaryRole: nextPrimaryRole,
          updatedAt: serverTimestamp(),
        });
      }

      const wasActiveSa =
        existing !== null && existing.role === Role.SUPER_ADMIN && isActiveAdminRecord(existing);
      const isNowActiveSa =
        parsed.data.role === Role.SUPER_ADMIN && parsed.data.status === 'active';
      let nextSaCount = activeSuperAdminCount;
      if (!wasActiveSa && isNowActiveSa) nextSaCount += 1;
      if (wasActiveSa && !isNowActiveSa) nextSaCount -= 1;

      tx.set(metaRef, {
        activeSuperAdminCount: Math.max(1, nextSaCount),
        updatedBy: params.actor.uid,
        updatedAt: serverTimestamp(),
      });
    });

    await recordAuditLog({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.primaryRole,
      category: existing ? 'permission' : 'admin',
      action: existing ? 'admin_access_updated' : 'admin_access_granted',
      entityType: 'admin',
      entityId: parsed.data.uid,
      targetUid: parsed.data.uid,
      summary: `${existing ? 'Updated' : 'Granted'} admin access for ${parsed.data.email} (${parsed.data.role}, ${parsed.data.status}).`,
      beforeSummary: existing
        ? `role=${existing.role}; status=${existing.status ?? 'active'}; perms=${(existing.permissions ?? []).join(',')}`
        : 'none',
      afterSummary: `role=${parsed.data.role}; status=${parsed.data.status}; perms=${parsed.data.permissions.join(',')}`,
      reason: parsed.data.reason,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `admins/${parsed.data.uid}`);
  }
}

export async function listAdminInvites(): Promise<AdminInvite[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'adminInvites'), orderBy('createdAt', 'desc'), limit(100)),
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AdminInvite, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'adminInvites');
  }
}

export async function createAdminInvite(params: {
  actor: UserProfile;
  email: string;
  role: typeof Role.PROGRAMME_ADMIN | typeof Role.CONTENT_EDITOR;
  permissionGroupIds: string[];
  permissions: AdminPermission[];
  notes?: string;
  reason: string;
}): Promise<string> {
  const parsed = adminInviteSchema.safeParse({
    email: params.email,
    role: params.role,
    permissionGroupIds: params.permissionGroupIds,
    permissions: params.permissions,
    notes: params.notes,
    reason: params.reason,
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? 'Invalid admin invite details.');
  }

  const inviteId = genId('inv');
  const path = `adminInvites/${inviteId}`;
  try {
    await setDoc(doc(db, 'adminInvites', inviteId), {
      email: parsed.data.email,
      role: parsed.data.role,
      permissionGroupIds: parsed.data.permissionGroupIds,
      permissions: parsed.data.permissions,
      status: 'pending',
      notes: parsed.data.notes ?? '',
      invitedBy: params.actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.primaryRole,
      category: 'admin',
      action: 'admin_invite_created',
      entityType: 'adminInvite',
      entityId: inviteId,
      summary: `Created passwordless admin invite for ${parsed.data.email} (${parsed.data.role}).`,
      afterSummary: `perms=${parsed.data.permissions.join(',')}`,
      reason: parsed.data.reason,
    });
    return inviteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeAdminInvite(params: {
  actor: UserProfile;
  inviteId: string;
  email: string;
  reason: string;
}): Promise<void> {
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 5) {
    throw new Error('Provide a brief reason (at least 5 characters) for the audit trail.');
  }
  const path = `adminInvites/${params.inviteId}`;
  try {
    await updateDoc(doc(db, 'adminInvites', params.inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.primaryRole,
      category: 'admin',
      action: 'admin_invite_revoked',
      entityType: 'adminInvite',
      entityId: params.inviteId,
      summary: `Revoked pending admin invite for ${params.email}.`,
      reason: trimmedReason,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function findPendingInviteForCurrentUser(email: string): Promise<AdminInvite | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  try {
    const snap = await getDocs(
      query(collection(db, 'adminInvites'), where('email', '==', normalized), limit(5)),
    );
    const pending = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AdminInvite, 'id'>) }))
      .find((inv) => inv.status === 'pending');
    return pending ?? null;
  } catch {
    return null;
  }
}

export async function claimMyAdminInvite(inviteId: string, uid: string): Promise<void> {
  const path = `adminInvites/${inviteId}`;
  try {
    await updateDoc(doc(db, 'adminInvites', inviteId), {
      status: 'claimed',
      claimedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Section D: Permission Groups ---

export async function listPermissionGroups(): Promise<PermissionGroup[]> {
  try {
    const snap = await getDocs(query(collection(db, 'permissionGroups'), limit(50)));
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PermissionGroup, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'permissionGroups');
  }
}

export async function initializeDefaultPermissionGroups(actor: UserProfile): Promise<void> {
  try {
    for (const grp of DEFAULT_PERMISSION_GROUPS) {
      const ref = doc(db, 'permissionGroups', grp.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          name: grp.name,
          description: grp.description,
          permissions: grp.permissions,
          isSystemDefault: true,
          updatedBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    await recordAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.primaryRole,
      category: 'permission',
      action: 'permission_groups_initialized',
      entityType: 'permissionGroup',
      entityId: 'defaults',
      summary: 'Initialized default administrative permission groups.',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'permissionGroups');
  }
}

export async function savePermissionGroup(params: {
  actor: UserProfile;
  groupId?: string;
  name: string;
  description: string;
  permissions: AdminPermission[];
  reason: string;
}): Promise<string> {
  const parsed = permissionGroupSchema.safeParse({
    name: params.name,
    description: params.description,
    permissions: params.permissions,
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? 'Invalid permission group.');
  }
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 5) {
    throw new Error('Provide a brief reason (at least 5 characters) for the audit trail.');
  }
  const id = params.groupId || genId('grp');
  const path = `permissionGroups/${id}`;
  try {
    const ref = doc(db, 'permissionGroups', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        name: parsed.data.name,
        description: parsed.data.description,
        permissions: parsed.data.permissions,
        isSystemDefault: false,
        updatedBy: params.actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: parsed.data.name,
        description: parsed.data.description,
        permissions: parsed.data.permissions,
        updatedBy: params.actor.uid,
        updatedAt: serverTimestamp(),
      });
    }
    await recordAuditLog({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.primaryRole,
      category: 'permission',
      action: snap.exists() ? 'permission_group_updated' : 'permission_group_created',
      entityType: 'permissionGroup',
      entityId: id,
      summary: `${snap.exists() ? 'Updated' : 'Created'} permission group "${parsed.data.name}".`,
      afterSummary: `perms=${parsed.data.permissions.join(',')}`,
      reason: trimmedReason,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Section E: Read-Only Academic Operations Oversight ---

export interface CohortOversightRow {
  cohort: Cohort;
  programmeTitle: string;
  studentCount: number;
  coachCount: number;
  coaches: string[];
}

export async function fetchAcademicOversightSummary(): Promise<{
  programmes: Programme[];
  cohorts: CohortOversightRow[];
}> {
  try {
    const [progSnap, cohSnap] = await Promise.all([
      getDocs(query(collection(db, 'programmes'), orderBy('createdAt', 'desc'), limit(50))),
      getDocs(query(collection(db, 'cohorts'), orderBy('createdAt', 'desc'), limit(50))),
    ]);
    const programmes = progSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<Programme, 'id'>),
    }));
    const progMap = new Map(programmes.map((p) => [p.id, p.title]));
    const cohortsRaw = cohSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<Cohort, 'id'>),
    }));

    const cohorts = await Promise.all(
      cohortsRaw.map(async (cohort): Promise<CohortOversightRow> => {
        const memSnap = await getDocs(
          query(collection(db, `cohorts/${cohort.id}/memberships`), limit(200)),
        );
        const activeMembers = memSnap.docs
          .map((m) => m.data() as CohortMembership)
          .filter((m) => m.status === 'active');
        const coaches = activeMembers
          .filter((m) => m.roleInCohort === 'coach')
          .map((m) => m.displayName);
        return {
          cohort,
          programmeTitle: progMap.get(cohort.programmeId) ?? cohort.programmeId,
          studentCount: activeMembers.filter((m) => m.roleInCohort === 'student').length,
          coachCount: coaches.length,
          coaches,
        };
      }),
    );

    return { programmes, cohorts };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'academic_oversight');
  }
}

// --- Section F: System Configuration & Integration Status ---

export async function getGlobalSystemConfig(): Promise<SystemConfig> {
  const path = 'systemConfig/global';
  try {
    const snap = await getDoc(doc(db, 'systemConfig', 'global'));
    if (!snap.exists()) {
      return {
        id: 'global',
        ...DEFAULT_SYSTEM_CONFIG,
        updatedBy: 'default',
      };
    }
    return {
      id: snap.id,
      ...(snap.data() as Omit<SystemConfig, 'id'>),
    };
  } catch {
    return {
      id: 'global',
      ...DEFAULT_SYSTEM_CONFIG,
      updatedBy: 'default',
    };
  }
}

export async function saveGlobalSystemConfig(params: {
  actor: UserProfile;
  next: Omit<SystemConfig, 'id' | 'updatedBy' | 'updatedAt'>;
  reason: string;
}): Promise<void> {
  const parsed = systemConfigSchema.safeParse({
    ...params.next,
    reason: params.reason,
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? 'Invalid system configuration.');
  }
  const path = 'systemConfig/global';
  try {
    await setDoc(doc(db, 'systemConfig', 'global'), {
      maintenanceMode: parsed.data.maintenanceMode,
      maintenanceMessage: parsed.data.maintenanceMessage,
      allowPublicSignup: parsed.data.allowPublicSignup,
      requireVerifiedEmail: parsed.data.requireVerifiedEmail,
      notifications: parsed.data.notifications,
      updatedBy: params.actor.uid,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.primaryRole,
      category: 'config',
      action: 'system_config_updated',
      entityType: 'systemConfig',
      entityId: 'global',
      summary: `Updated global system configuration (maintenanceMode=${parsed.data.maintenanceMode}, allowPublicSignup=${parsed.data.allowPublicSignup}).`,
      afterSummary: `maintenance=${parsed.data.maintenanceMode}; signup=${parsed.data.allowPublicSignup}; inAppNotif=${parsed.data.notifications.inAppEnabled}`,
      reason: parsed.data.reason,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchSuperAdminIntegrationStatus(): Promise<IntegrationStatusResponse> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Authentication required.');
  }
  const token = await currentUser.getIdToken();
  const res = await fetch('/api/super-admin/integration-status', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || 'Unable to load integration status.');
  }
  return (await res.json()) as IntegrationStatusResponse;
}

// --- Section G: Searchable & Filtered Audit Logs ---

export async function listAuditLogsFilteredPaginated(params: {
  page: number;
  pageSize: number;
  category?: AuditCategory | 'all';
  targetUid?: string;
  orderDirection?: SortDirection;
  afterCursor?: unknown | null;
}): Promise<PaginatedResult<AuditLog>> {
  const filters: FirestoreFilterSpec[] = [];
  if (params.category && params.category !== 'all') {
    filters.push({ field: 'category', op: '==', value: params.category });
  } else if (params.targetUid && params.targetUid.trim()) {
    filters.push({ field: 'targetUid', op: '==', value: params.targetUid.trim() });
  }
  return fetchPaginatedCollection<AuditLog>({
    collectionPath: 'auditLogs',
    page: params.page,
    pageSize: params.pageSize,
    filters,
    orderByField: 'createdAt',
    orderDirection: params.orderDirection ?? 'desc',
    afterCursor: params.afterCursor,
    mapDoc: (id, data) => ({ id, ...(data as Omit<AuditLog, 'id'>) }),
  });
}

// --- Section H: Governance Metadata & Safe Backup Tracking ---

export async function getPlatformGovernanceMeta(): Promise<PlatformGovernanceMeta | null> {
  try {
    const snap = await getDoc(doc(db, 'platformMeta', 'governance'));
    if (!snap.exists()) return null;
    return {
      id: snap.id,
      ...(snap.data() as Omit<PlatformGovernanceMeta, 'id'>),
    };
  } catch {
    return null;
  }
}

export async function recordBackupExportMeta(params: {
  actor: UserProfile;
  sha256: string;
}): Promise<void> {
  const path = 'platformMeta/governance';
  try {
    const allAdmins = await listAdminRecords();
    const saCount = Math.max(
      1,
      allAdmins.filter((a) => a.role === Role.SUPER_ADMIN && isActiveAdminRecord(a)).length,
    );
    await setDoc(doc(db, 'platformMeta', 'governance'), {
      activeSuperAdminCount: saCount,
      lastBackupExportAt: new Date().toISOString(),
      lastBackupChecksum: params.sha256.slice(0, 128),
      updatedBy: params.actor.uid,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.primaryRole,
      category: 'maintenance',
      action: 'governance_snapshot_exported',
      entityType: 'platformMeta',
      entityId: 'governance',
      summary: `Exported read-only JSON governance snapshot (SHA-256 prefix: ${params.sha256.slice(0, 12)}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Keep unused QueryConstraint import from triggering warnings if refactored
export type { QueryConstraint };
