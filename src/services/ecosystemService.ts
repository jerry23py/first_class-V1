import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  OperationType,
  type BillingCycle,
  type GraduationCriteria,
  type GraduationRecord,
  type GraduationStatus,
  type NotificationCategory,
  type NotificationItem,
  type NotificationPreference,
  type Opportunity,
  type OpportunityCategory,
  type PaymentStatus,
  type SubscriptionPlan,
  type SubscriptionRecord,
  type SubscriptionStatus,
} from '../types/domain.ts';
import { buildNotificationDedupKey } from '../domain/ecosystemEngine.ts';
import { db, handleFirestoreError } from '../lib/firebase.ts';
import { recordAuditLog } from './firestoreService.ts';

function genId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

// --- Opportunity Hub (§8.1) ---
export async function listOpportunities(includeDrafts = false): Promise<Opportunity[]> {
  try {
    const q = includeDrafts
      ? query(collection(db, 'opportunities'), limit(120))
      : query(collection(db, 'opportunities'), where('status', '==', 'published'), limit(120));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Opportunity, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'opportunities');
  }
}

export async function createOpportunity(params: {
  title: string;
  category: OpportunityCategory;
  source: string;
  eligibilitySummary: string;
  locationOrRemote: string;
  deadline?: string;
  applicationUrl: string;
  verificationDate: string;
  matchingRationale?: string;
  status: Opportunity['status'];
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const oppId = genId('opp');
  const path = `opportunities/${oppId}`;
  try {
    await setDoc(doc(db, path), {
      title: params.title,
      category: params.category,
      source: params.source,
      eligibilitySummary: params.eligibilitySummary,
      locationOrRemote: params.locationOrRemote,
      deadline: params.deadline ?? '',
      applicationUrl: params.applicationUrl,
      verificationDate: params.verificationDate,
      matchingRationale: params.matchingRationale ?? '',
      status: params.status,
      createdBy: params.actorUid,
      updatedBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'opportunity_created',
      entityType: 'opportunity',
      entityId: oppId,
      summary: `Created opportunity "${params.title}" (${params.category}, status: ${params.status}).`,
    });
    return oppId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateOpportunityStatus(params: {
  opportunityId: string;
  status: Opportunity['status'];
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const path = `opportunities/${params.opportunityId}`;
  try {
    await updateDoc(doc(db, path), {
      status: params.status,
      updatedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'opportunity_status_updated',
      entityType: 'opportunity',
      entityId: params.opportunityId,
      summary: `Set opportunity ${params.opportunityId} status to ${params.status}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function notificationTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof value === 'object') {
    const maybe = value as { toMillis?: () => number; seconds?: number };
    if (typeof maybe.toMillis === 'function') return maybe.toMillis();
    if (typeof maybe.seconds === 'number') return maybe.seconds * 1000;
  }
  return 0;
}

function sortNotificationsNewestFirst(items: NotificationItem[]): NotificationItem[] {
  return [...items].sort(
    (a, b) => notificationTimestampMs(b.createdAt) - notificationTimestampMs(a.createdAt),
  );
}

// --- Notifications & Preferences (§8.3) ---
export async function listMyNotifications(userId: string): Promise<NotificationItem[]> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', userId),
      limit(100),
    );
    const snap = await getDocs(q);
    return sortNotificationsNewestFirst(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) })),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'notifications');
  }
}

export async function listRecentNotificationsAdmin(): Promise<NotificationItem[]> {
  try {
    const q = query(collection(db, 'notifications'), limit(100));
    const snap = await getDocs(q);
    return sortNotificationsNewestFirst(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) })),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'notifications');
  }
}

export async function createNotification(params: {
  userId: string;
  cohortId?: string;
  category: NotificationCategory;
  title: string;
  body: string;
  actionLabel?: string;
  actionTarget?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const dedupKey = buildNotificationDedupKey({
    userId: params.userId,
    category: params.category,
    title: params.title,
  });
  // Use deterministic ID keyed by dedupKey to prevent duplicate same-day alerts.
  const notifId = `ntf_${dedupKey}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const path = `notifications/${notifId}`;
  try {
    const existing = await getDoc(doc(db, path));
    if (existing.exists()) {
      return notifId;
    }
    await setDoc(doc(db, path), {
      userId: params.userId,
      cohortId: params.cohortId ?? '',
      category: params.category,
      title: params.title,
      body: params.body,
      actionLabel: params.actionLabel ?? '',
      actionTarget: params.actionTarget ?? '',
      dedupKey,
      isRead: false,
      deliveryStatus: 'in_app_delivered',
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'notification_sent',
      entityType: 'notification',
      entityId: notifId,
      summary: `Sent in-app ${params.category} notification "${params.title}" to user ${params.userId}.`,
    });
    return notifId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markNotificationRead(notificationId: string, isRead: boolean): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, path), {
      isRead,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function getMyNotificationPreferences(
  userId: string,
): Promise<NotificationPreference | null> {
  const path = `users/${userId}/notificationPreferences/default`;
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) return null;
    return snap.data() as NotificationPreference;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveMyNotificationPreferences(params: {
  userId: string;
  inAppEnabled: boolean;
  emailEnabled?: boolean;
  pushEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  timezone: string;
  mutedCategories: NotificationCategory[];
}): Promise<void> {
  const path = `users/${params.userId}/notificationPreferences/default`;
  try {
    await setDoc(doc(db, path), {
      userId: params.userId,
      inAppEnabled: params.inAppEnabled,
      emailEnabled: params.emailEnabled ?? false,
      pushEnabled: params.pushEnabled ?? false,
      quietHoursStart: params.quietHoursStart ?? '',
      quietHoursEnd: params.quietHoursEnd ?? '',
      timezone: params.timezone,
      mutedCategories: params.mutedCategories,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Configurable Subscription Plans & Entitlements (§8.4) ---
export async function listSubscriptionPlans(includeDrafts = false): Promise<SubscriptionPlan[]> {
  try {
    const q = includeDrafts
      ? query(collection(db, 'subscriptionPlans'), limit(60))
      : query(collection(db, 'subscriptionPlans'), where('status', '==', 'active'), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPlan, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'subscriptionPlans');
  }
}

export async function saveSubscriptionPlan(params: {
  code: string;
  name: string;
  description: string;
  billingCycle: BillingCycle;
  priceLabel?: string;
  currency?: string;
  entitlements: string[];
  status: SubscriptionPlan['status'];
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const path = `subscriptionPlans/${params.code}`;
  try {
    const existing = await getDoc(doc(db, path));
    if (existing.exists()) {
      await updateDoc(doc(db, path), {
        name: params.name,
        description: params.description,
        billingCycle: params.billingCycle,
        priceLabel: params.priceLabel ?? '',
        currency: params.currency ?? '',
        entitlements: params.entitlements,
        status: params.status,
        providerStatus: 'pending_product_owner_confirmation',
        updatedBy: params.actorUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        code: params.code,
        name: params.name,
        description: params.description,
        billingCycle: params.billingCycle,
        priceLabel: params.priceLabel ?? '',
        currency: params.currency ?? '',
        entitlements: params.entitlements,
        status: params.status,
        providerStatus: 'pending_product_owner_confirmation',
        createdBy: params.actorUid,
        updatedBy: params.actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'subscription_plan_saved',
      entityType: 'subscription_plan',
      entityId: params.code,
      summary: `Saved configurable plan "${params.name}" (${params.status}; provider pending approval).`,
    });
    return params.code;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listSubscriptionsAdmin(): Promise<SubscriptionRecord[]> {
  try {
    const q = query(collection(db, 'subscriptions'), limit(150));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'subscriptions');
  }
}

export async function listMySubscriptions(userId: string): Promise<SubscriptionRecord[]> {
  try {
    const q = query(
      collection(db, 'subscriptions'),
      where('userId', '==', userId),
      limit(30),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'subscriptions');
  }
}

export async function createSubscriptionRecord(params: {
  userId: string;
  studentName: string;
  planId: string;
  planName: string;
  cohortId?: string;
  status: SubscriptionStatus;
  paymentStatus: PaymentStatus;
  notes?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const subId = genId('subscr');
  const path = `subscriptions/${subId}`;
  try {
    await setDoc(doc(db, path), {
      userId: params.userId,
      studentName: params.studentName,
      planId: params.planId,
      planName: params.planName,
      cohortId: params.cohortId ?? '',
      status: params.status,
      paymentStatus: params.paymentStatus,
      notes: params.notes ?? '',
      createdBy: params.actorUid,
      updatedBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'subscription_assigned',
      entityType: 'subscription',
      entityId: subId,
      summary: `Assigned plan "${params.planName}" to ${params.studentName} (${params.status}, payment: ${params.paymentStatus}).`,
    });
    return subId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// --- Graduation Criteria & Alumni Records (§8.2) ---
export async function listGraduationCriteria(includeDrafts = false): Promise<GraduationCriteria[]> {
  try {
    const q = includeDrafts
      ? query(collection(db, 'graduationCriteria'), limit(60))
      : query(collection(db, 'graduationCriteria'), where('status', '==', 'active'), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GraduationCriteria, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'graduationCriteria');
  }
}

export async function createGraduationCriteria(params: {
  programmeId: string;
  title: string;
  minRequiredBlocksCount: number;
  minSubmittedAssignmentsCount: number;
  minDemonstratedMasteryCount: number;
  minAttendancePresentCount: number;
  alumniAccessSummary?: string;
  certificateEnabled: boolean;
  status: GraduationCriteria['status'];
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const criteriaId = genId('gcrit');
  const path = `graduationCriteria/${criteriaId}`;
  try {
    await setDoc(doc(db, path), {
      programmeId: params.programmeId,
      title: params.title,
      minRequiredBlocksCount: params.minRequiredBlocksCount,
      minSubmittedAssignmentsCount: params.minSubmittedAssignmentsCount,
      minDemonstratedMasteryCount: params.minDemonstratedMasteryCount,
      minAttendancePresentCount: params.minAttendancePresentCount,
      alumniAccessSummary: params.alumniAccessSummary ?? '',
      certificateEnabled: params.certificateEnabled,
      status: params.status,
      createdBy: params.actorUid,
      updatedBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'graduation_criteria_created',
      entityType: 'graduation_criteria',
      entityId: criteriaId,
      summary: `Created graduation criteria "${params.title}" for programme ${params.programmeId}.`,
    });
    return criteriaId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listGraduationRecordsAdmin(): Promise<GraduationRecord[]> {
  try {
    const q = query(collection(db, 'graduationRecords'), limit(150));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GraduationRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'graduationRecords');
  }
}

export async function listMyGraduationRecords(userId: string): Promise<GraduationRecord[]> {
  try {
    const q = query(
      collection(db, 'graduationRecords'),
      where('userId', '==', userId),
      limit(20),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GraduationRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'graduationRecords');
  }
}

export async function saveGraduationRecord(params: {
  recordId?: string;
  userId: string;
  studentName: string;
  cohortId: string;
  programmeId: string;
  criteriaId: string;
  status: GraduationStatus;
  observedBlocksCount: number;
  observedAssignmentsCount: number;
  observedMasteryCount: number;
  observedAttendanceCount: number;
  coachRecommendation?: string;
  nextSteps?: string;
  alumniAccessEnabled: boolean;
  certificateIssued: boolean;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const id = params.recordId ?? genId('grad');
  const path = `graduationRecords/${id}`;
  try {
    if (params.recordId) {
      await updateDoc(doc(db, path), {
        status: params.status,
        observedBlocksCount: params.observedBlocksCount,
        observedAssignmentsCount: params.observedAssignmentsCount,
        observedMasteryCount: params.observedMasteryCount,
        observedAttendanceCount: params.observedAttendanceCount,
        coachRecommendation: params.coachRecommendation ?? '',
        nextSteps: params.nextSteps ?? '',
        alumniAccessEnabled: params.alumniAccessEnabled,
        certificateIssued: params.certificateIssued,
        reviewedBy: params.actorUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        userId: params.userId,
        studentName: params.studentName,
        cohortId: params.cohortId,
        programmeId: params.programmeId,
        criteriaId: params.criteriaId,
        status: params.status,
        observedBlocksCount: params.observedBlocksCount,
        observedAssignmentsCount: params.observedAssignmentsCount,
        observedMasteryCount: params.observedMasteryCount,
        observedAttendanceCount: params.observedAttendanceCount,
        coachRecommendation: params.coachRecommendation ?? '',
        nextSteps: params.nextSteps ?? '',
        alumniAccessEnabled: params.alumniAccessEnabled,
        certificateIssued: params.certificateIssued,
        reviewedBy: params.actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'graduation_record_saved',
      entityType: 'graduation_record',
      entityId: id,
      summary: `Set graduation status for ${params.studentName} to ${params.status} (alumni: ${params.alumniAccessEnabled}).`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Phase D: Server-Side Paginated Ecosystem Lists ---

export async function listOpportunitiesPaginatedAdmin(params: {
  page: number;
  pageSize: number;
  orderDirection?: 'asc' | 'desc';
  statusFilter?: Opportunity['status'] | 'all';
  afterCursor?: unknown | null;
}) {
  const { fetchPaginatedCollection } = await import('./paginationService.ts');
  const hasFilter = params.statusFilter && params.statusFilter !== 'all';
  return fetchPaginatedCollection<Opportunity>({
    collectionPath: 'opportunities',
    page: params.page,
    pageSize: params.pageSize,
    // Omit orderBy when filtering on a different field to stay compatible with built-in indexes
    orderByField: hasFilter ? undefined : 'createdAt',
    orderDirection: params.orderDirection ?? 'desc',
    filters: hasFilter ? [{ field: 'status', op: '==', value: params.statusFilter! }] : [],
    afterCursor: params.afterCursor,
    mapDoc: (id, data) => ({ id, ...(data as Omit<Opportunity, 'id'>) }),
  });
}

export async function listNotificationsPaginatedAdmin(params: {
  page: number;
  pageSize: number;
  orderDirection?: 'asc' | 'desc';
  afterCursor?: unknown | null;
}) {
  const { fetchPaginatedCollection } = await import('./paginationService.ts');
  return fetchPaginatedCollection<NotificationItem>({
    collectionPath: 'notifications',
    page: params.page,
    pageSize: params.pageSize,
    orderByField: 'createdAt',
    orderDirection: params.orderDirection ?? 'desc',
    afterCursor: params.afterCursor,
    mapDoc: (id, data) => ({ id, ...(data as Omit<NotificationItem, 'id'>) }),
  });
}

export async function listGraduationRecordsPaginatedAdmin(params: {
  page: number;
  pageSize: number;
  orderDirection?: 'asc' | 'desc';
  afterCursor?: unknown | null;
}) {
  const { fetchPaginatedCollection } = await import('./paginationService.ts');
  return fetchPaginatedCollection<GraduationRecord>({
    collectionPath: 'graduationRecords',
    page: params.page,
    pageSize: params.pageSize,
    orderByField: 'updatedAt',
    orderDirection: params.orderDirection ?? 'desc',
    afterCursor: params.afterCursor,
    mapDoc: (id, data) => ({ id, ...(data as Omit<GraduationRecord, 'id'>) }),
  });
}
