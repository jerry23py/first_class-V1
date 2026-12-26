import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  buildRevisionSnapshot,
  checkWeekPublishGate,
  sanitizeId,
  type PublishGateResult,
} from '../domain/engine.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  CANDIDATE_METRICS,
  CompletionKind,
  OperationType,
  PublishStatus,
  Role,
  SectionKey,
  BlockType,
  type AdminPermission,
  type AdminRecord,
  type AuditCategory,
  type AuditLog,
  type Cohort,
  type CohortMembership,
  type CompletionRecord,
  type ContentBlock,
  type ContentRevision,
  type CurriculumWeek,
  type DeliveredBlock,
  type DeliveredWeek,
  type MasteryRecord,
  type MetricDefinition,
  type Programme,
  type ProgrammeVersion,
  type UserEnrollment,
  type UserProfile,
  type WeekModule,
} from '../types/domain.ts';
import { isActiveAdminRecord, isSuperAdminRole } from '../domain/superAdminEngine.ts';
import { db, handleFirestoreError } from '../lib/firebase.ts';
import { resolveProviderAdapterForUrl } from '../lib/storageAdapter.ts';

function genId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export async function recordAuditLog(params: {
  actorUid: string;
  actorEmail: string;
  actorRole?: string;
  action: string;
  category?: AuditCategory;
  entityType: string;
  entityId: string;
  targetUid?: string;
  summary: string;
  beforeSummary?: string;
  afterSummary?: string;
  reason?: string;
}): Promise<void> {
  const logId = genId('log');
  const path = `auditLogs/${logId}`;
  try {
    const payload: Record<string, unknown> = {
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: params.action.slice(0, 80),
      entityType: params.entityType.slice(0, 64),
      entityId: params.entityId.slice(0, 128),
      summary: params.summary.slice(0, 500),
      createdAt: serverTimestamp(),
    };
    if (params.actorRole) payload.actorRole = params.actorRole.slice(0, 64);
    if (params.category) payload.category = params.category;
    if (params.targetUid) payload.targetUid = params.targetUid.slice(0, 128);
    if (params.beforeSummary) payload.beforeSummary = params.beforeSummary.slice(0, 500);
    if (params.afterSummary) payload.afterSummary = params.afterSummary.slice(0, 500);
    if (params.reason) payload.reason = params.reason.slice(0, 400);
    await setDoc(doc(db, 'auditLogs', logId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export interface ResolvedAuthContext {
  profile: UserProfile;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isSuspended: boolean;
  adminRecord: AdminRecord | null;
  permissions: AdminPermission[];
}

export async function ensureUserProfile(user: {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
}): Promise<ResolvedAuthContext> {
  const email = user.email ?? '';
  const path = `users/${user.uid}`;
  try {
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);

    const isBootstrapped =
      user.emailVerified && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

    if (!snap.exists()) {
      const profile: UserProfile = {
        uid: user.uid,
        email,
        displayName: (user.displayName || email.split('@')[0] || 'User').slice(0, 120),
        primaryRole: isBootstrapped ? Role.SUPER_ADMIN : Role.STUDENT,
        status: 'active',
      };
      await setDoc(userRef, {
        ...profile,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        profile,
        isAdmin: isBootstrapped,
        isSuperAdmin: isBootstrapped,
        isSuspended: false,
        adminRecord: null,
        permissions: [],
      };
    }

    const data = snap.data() as UserProfile;
    const isSuspended = data.status === 'suspended' && !isBootstrapped;
    let adminRecord: AdminRecord | null = null;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      if (adminSnap.exists()) {
        adminRecord = adminSnap.data() as AdminRecord;
      }
    } catch {
      adminRecord = null;
    }

    const isSuperAdmin = isSuperAdminRole(email, user.emailVerified, adminRecord);
    const isActiveAdmin =
      isSuperAdmin || (user.emailVerified && !isSuspended && isActiveAdminRecord(adminRecord));
    const permissions: AdminPermission[] = isSuperAdmin
      ? []
      : isActiveAdmin && Array.isArray(adminRecord?.permissions)
        ? adminRecord.permissions
        : [];

    return {
      profile: data,
      isAdmin: isActiveAdmin,
      isSuperAdmin,
      isSuspended,
      adminRecord,
      permissions,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserThemePreference(
  uid: string,
  themePreference: 'signature' | 'light' | 'dark',
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      themePreference,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markUserTourCompleted(
  uid: string,
  tourId: string,
  existingTours: string[] = [],
): Promise<string[]> {
  const next = Array.from(new Set([...existingTours, tourId])).slice(0, 10);
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      completedTours: next,
      updatedAt: serverTimestamp(),
    });
    return next;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Programmes & Versions ---
export async function listProgrammes(): Promise<Programme[]> {
  try {
    const q = query(collection(db, 'programmes'), orderBy('createdAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Programme, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'programmes');
  }
}

export async function createProgrammeWithInitialVersion(params: {
  code: string;
  title: string;
  description: string;
  durationWeeks: number;
  objectives?: string;
  targetAudience?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<{ programmeId: string; versionId: string }> {
  const programmeId = sanitizeId(`prog_${params.code}`, 'prog');
  const versionId = `${programmeId}_v1`;
  const progPath = `programmes/${programmeId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'programmes', programmeId), {
      code: params.code,
      title: params.title,
      description: params.description,
      durationWeeks: params.durationWeeks,
      objectives: params.objectives ?? '',
      targetAudience: params.targetAudience ?? '',
      status: PublishStatus.DRAFT,
      activeVersionId: versionId,
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'programmes', programmeId, 'versions', versionId), {
      programmeId,
      versionNumber: 1,
      label: 'v1.0',
      status: PublishStatus.DRAFT,
      notes: 'Initial programme curriculum version.',
      mandatorySectionKeys: [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'programme_created',
      entityType: 'programme',
      entityId: programmeId,
      summary: `Created programme "${params.title}" (${params.durationWeeks} weeks) with version v1.0.`,
    });
    return { programmeId, versionId };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, progPath);
  }
}

export async function listProgrammeVersions(programmeId: string): Promise<ProgrammeVersion[]> {
  const path = `programmes/${programmeId}/versions`;
  try {
    const q = query(collection(db, path), orderBy('versionNumber', 'desc'), limit(20));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProgrammeVersion, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createProgrammeVersion(params: {
  programmeId: string;
  versionNumber: number;
  label: string;
  notes?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const versionId = sanitizeId(`${params.programmeId}_v${params.versionNumber}`, 'ver');
  const path = `programmes/${params.programmeId}/versions/${versionId}`;
  try {
    await setDoc(doc(db, path), {
      programmeId: params.programmeId,
      versionNumber: params.versionNumber,
      label: params.label,
      status: PublishStatus.DRAFT,
      notes: params.notes ?? '',
      mandatorySectionKeys: [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'version_created',
      entityType: 'programme_version',
      entityId: versionId,
      summary: `Created version ${params.label} for programme ${params.programmeId}.`,
    });
    return versionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// --- Curriculum Weeks ---
export async function listWeeks(programmeId: string, versionId: string): Promise<CurriculumWeek[]> {
  const path = `programmes/${programmeId}/versions/${versionId}/weeks`;
  try {
    const q = query(collection(db, path), orderBy('weekNumber', 'asc'), limit(104));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CurriculumWeek, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveWeek(params: {
  weekId?: string;
  programmeId: string;
  versionId: string;
  weekNumber: number;
  title: string;
  theme?: string;
  centralQuestion?: string;
  programmeStage?: string;
  primaryOutcome?: string;
  description?: string;
  whyItMatters?: string;
  estimatedMinutes?: number;
  visibleSectionKeys: SectionKey[];
  learningObjectives: string[];
  competencies: string[];
  modules?: WeekModule[];
  previousWeekHint?: string;
  nextWeekHint?: string;
  status?: PublishStatus;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const isNew = !params.weekId;
  const weekId = params.weekId || sanitizeId(`wk_${params.weekNumber}_${Date.now().toString(36)}`, 'wk');
  const path = `programmes/${params.programmeId}/versions/${params.versionId}/weeks/${weekId}`;
  const cleanModules = params.modules
    ? params.modules.map((m, idx) => ({
        id: m.id,
        orderIndex: Number.isFinite(m.orderIndex) ? m.orderIndex : idx,
        title: m.title.trim(),
        description: (m.description ?? '').trim(),
        estimatedMinutes: Math.max(0, Math.round(Number(m.estimatedMinutes ?? 0))),
        requiresAssessment: Boolean(m.requiresAssessment),
        minPassPct: Math.max(0, Math.min(100, Math.round(Number(m.minPassPct ?? 60)))),
        sequentialUnlock: m.sequentialUnlock !== false,
      }))
    : undefined;
  try {
    if (isNew) {
      const payload: Record<string, unknown> = {
        programmeId: params.programmeId,
        versionId: params.versionId,
        weekNumber: params.weekNumber,
        title: params.title,
        theme: params.theme ?? '',
        centralQuestion: params.centralQuestion ?? '',
        programmeStage: params.programmeStage ?? '',
        primaryOutcome: params.primaryOutcome ?? '',
        description: params.description ?? '',
        whyItMatters: params.whyItMatters ?? '',
        estimatedMinutes: params.estimatedMinutes ?? 0,
        status: PublishStatus.DRAFT,
        visibleSectionKeys: params.visibleSectionKeys,
        learningObjectives: params.learningObjectives,
        competencies: params.competencies,
        previousWeekHint: params.previousWeekHint ?? '',
        nextWeekHint: params.nextWeekHint ?? '',
        updatedBy: params.actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanModules) {
        payload.modules = cleanModules;
      }
      await setDoc(doc(db, path), payload);
      await recordAuditLog({
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: 'week_created',
        entityType: 'week',
        entityId: weekId,
        summary: `Created Week ${params.weekNumber}: "${params.title}".`,
      });
    } else {
      const updatePayload: Record<string, unknown> = {
        weekNumber: params.weekNumber,
        title: params.title,
        theme: params.theme ?? '',
        centralQuestion: params.centralQuestion ?? '',
        programmeStage: params.programmeStage ?? '',
        primaryOutcome: params.primaryOutcome ?? '',
        description: params.description ?? '',
        whyItMatters: params.whyItMatters ?? '',
        estimatedMinutes: params.estimatedMinutes ?? 0,
        status: params.status ?? PublishStatus.DRAFT,
        visibleSectionKeys: params.visibleSectionKeys,
        learningObjectives: params.learningObjectives,
        competencies: params.competencies,
        previousWeekHint: params.previousWeekHint ?? '',
        nextWeekHint: params.nextWeekHint ?? '',
        updatedBy: params.actorUid,
        updatedAt: serverTimestamp(),
      };
      if (cleanModules) {
        updatePayload.modules = cleanModules;
      }
      await updateDoc(doc(db, path), updatePayload);
    }
    return weekId;
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

// --- Content Blocks & Revision History (AT-03, AT-04, AT-15) ---
export async function listBlocks(
  programmeId: string,
  versionId: string,
  weekId: string,
): Promise<ContentBlock[]> {
  const path = `programmes/${programmeId}/versions/${versionId}/weeks/${weekId}/blocks`;
  try {
    const q = query(collection(db, path), orderBy('orderIndex', 'asc'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ContentBlock, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listBlockRevisions(
  programmeId: string,
  versionId: string,
  weekId: string,
  blockId: string,
): Promise<ContentRevision[]> {
  const path = `programmes/${programmeId}/versions/${versionId}/weeks/${weekId}/blocks/${blockId}/revisions`;
  try {
    const q = query(collection(db, path), orderBy('contentVersion', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ContentRevision, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createContentBlock(params: {
  programmeId: string;
  versionId: string;
  weekId: string;
  sectionKey: SectionKey;
  moduleId?: string;
  orderIndex: number;
  blockType: BlockType;
  title: string;
  subtitle?: string;
  summary?: string;
  body?: string;
  resourceUrl?: string;
  promptText?: string;
  keyTakeaways?: string[];
  estimatedMinutes?: number;
  videoCompletionPercent?: number;
  required: boolean;
  downloadAllowed: boolean;
  actorUid: string;
}): Promise<string> {
  const blockId = genId('blk');
  const path = `programmes/${params.programmeId}/versions/${params.versionId}/weeks/${params.weekId}/blocks/${blockId}`;
  const providerAdapter = resolveProviderAdapterForUrl(params.resourceUrl ?? '', params.blockType);

  try {
    const payload: Record<string, unknown> = {
      programmeId: params.programmeId,
      versionId: params.versionId,
      weekId: params.weekId,
      sectionKey: params.sectionKey,
      moduleId: params.moduleId ?? '',
      orderIndex: params.orderIndex,
      blockType: params.blockType,
      title: params.title,
      subtitle: params.subtitle ?? '',
      summary: params.summary ?? '',
      body: params.body ?? '',
      resourceUrl: params.resourceUrl ?? '',
      providerAdapter,
      promptText: params.promptText ?? '',
      keyTakeaways: params.keyTakeaways ?? [],
      estimatedMinutes: params.estimatedMinutes ?? 0,
      required: params.required,
      downloadAllowed: params.downloadAllowed,
      status: PublishStatus.DRAFT,
      contentVersion: 1,
      updatedBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.blockType === BlockType.VIDEO && typeof params.videoCompletionPercent === 'number') {
      payload.videoCompletionPercent = Math.max(10, Math.min(100, Math.round(params.videoCompletionPercent)));
    }
    await setDoc(doc(db, path), payload);
    return blockId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Spec §4.1 & AT-15: Editing a block archives its prior version in /revisions and increments contentVersion.
 */
export async function updateContentBlockWithRevision(params: {
  existing: ContentBlock;
  updates: Partial<
    Pick<
      ContentBlock,
      | 'sectionKey'
      | 'moduleId'
      | 'orderIndex'
      | 'blockType'
      | 'title'
      | 'subtitle'
      | 'summary'
      | 'body'
      | 'resourceUrl'
      | 'promptText'
      | 'keyTakeaways'
      | 'estimatedMinutes'
      | 'videoCompletionPercent'
      | 'required'
      | 'downloadAllowed'
      | 'status'
    >
  >;
  actorUid: string;
  actorEmail: string;
}): Promise<number> {
  const { existing, updates, actorUid, actorEmail } = params;
  const blockPath = `programmes/${existing.programmeId}/versions/${existing.versionId}/weeks/${existing.weekId}/blocks/${existing.id}`;
  const nextVersion = existing.contentVersion + 1;
  const revisionId = `rev_v${existing.contentVersion}_${Date.now().toString(36)}`;
  const revisionPath = `${blockPath}/revisions/${revisionId}`;

  const nextResourceUrl = updates.resourceUrl ?? existing.resourceUrl ?? '';
  const nextType = updates.blockType ?? existing.blockType;
  const providerAdapter = resolveProviderAdapterForUrl(nextResourceUrl, nextType);
  const nextCompletionPercent = updates.videoCompletionPercent ?? existing.videoCompletionPercent;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, revisionPath), {
      ...buildRevisionSnapshot(existing, actorUid),
      createdAt: serverTimestamp(),
    });
    const updatePayload: Record<string, unknown> = {
      sectionKey: updates.sectionKey ?? existing.sectionKey,
      moduleId: updates.moduleId ?? existing.moduleId ?? '',
      orderIndex: updates.orderIndex ?? existing.orderIndex,
      blockType: nextType,
      title: updates.title ?? existing.title,
      subtitle: updates.subtitle ?? existing.subtitle ?? '',
      summary: updates.summary ?? existing.summary ?? '',
      body: updates.body ?? existing.body ?? '',
      resourceUrl: nextResourceUrl,
      providerAdapter,
      promptText: updates.promptText ?? existing.promptText ?? '',
      keyTakeaways: updates.keyTakeaways ?? existing.keyTakeaways ?? [],
      estimatedMinutes: updates.estimatedMinutes ?? existing.estimatedMinutes ?? 0,
      required: updates.required ?? existing.required,
      downloadAllowed: updates.downloadAllowed ?? existing.downloadAllowed,
      status: updates.status ?? existing.status,
      contentVersion: nextVersion,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    };
    if (nextType === BlockType.VIDEO && typeof nextCompletionPercent === 'number') {
      updatePayload.videoCompletionPercent = Math.max(10, Math.min(100, Math.round(nextCompletionPercent)));
    }
    batch.update(doc(db, blockPath), updatePayload);
    await batch.commit();

    await recordAuditLog({
      actorUid,
      actorEmail,
      action: 'block_versioned',
      entityType: 'content_block',
      entityId: existing.id,
      summary: `Updated "${updates.title ?? existing.title}" to v${nextVersion} (archived v${existing.contentVersion}).`,
    });
    return nextVersion;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, blockPath);
  }
}

export async function reorderBlocksBatch(
  programmeId: string,
  versionId: string,
  weekId: string,
  orderedBlocks: Array<{ id: string; orderIndex: number }>,
  actorUid: string,
): Promise<void> {
  const basePath = `programmes/${programmeId}/versions/${versionId}/weeks/${weekId}/blocks`;
  try {
    const batch = writeBatch(db);
    for (const item of orderedBlocks) {
      batch.update(doc(db, basePath, item.id), {
        orderIndex: item.orderIndex,
        updatedBy: actorUid,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, basePath);
  }
}

export async function deleteContentBlock(
  programmeId: string,
  versionId: string,
  weekId: string,
  blockId: string,
): Promise<void> {
  const path = `programmes/${programmeId}/versions/${versionId}/weeks/${weekId}/blocks/${blockId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Cohorts, Memberships & Per-Cohort Publishing (AT-01, AT-05, AT-11) ---
export async function listCohorts(): Promise<Cohort[]> {
  try {
    const q = query(collection(db, 'cohorts'), orderBy('createdAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Cohort, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'cohorts');
  }
}

export async function createCohort(params: {
  code: string;
  name: string;
  programmeId: string;
  versionId: string;
  startDate: string;
  endDate: string;
  capacity?: number;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const cohortId = sanitizeId(`coh_${params.code}`, 'coh');
  const path = `cohorts/${cohortId}`;
  try {
    await setDoc(doc(db, path), {
      code: params.code,
      name: params.name,
      programmeId: params.programmeId,
      versionId: params.versionId,
      startDate: params.startDate,
      endDate: params.endDate,
      capacity: params.capacity ?? 100,
      status: 'active',
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'cohort_created',
      entityType: 'cohort',
      entityId: cohortId,
      summary: `Created cohort "${params.name}" on programme ${params.programmeId} (${params.versionId}).`,
    });
    return cohortId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function getCohortById(cohortId: string): Promise<Cohort | null> {
  const path = `cohorts/${cohortId}`;
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<Cohort, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function updateCohort(params: {
  cohortId: string;
  name: string;
  startDate: string;
  endDate: string;
  capacity: number;
  status: Cohort['status'];
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}`;
  try {
    await updateDoc(doc(db, path), {
      name: params.name.trim().slice(0, 140),
      startDate: params.startDate,
      endDate: params.endDate,
      capacity: Math.max(1, Math.min(5000, Math.round(params.capacity))),
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'cohort_updated',
      entityType: 'cohort',
      entityId: params.cohortId,
      summary: `Updated cohort "${params.name}" (${params.status}, ${params.startDate} to ${params.endDate}, capacity ${params.capacity}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Lists active Academic Coach assignments for a cohort.
 * Strictly constrained to roleInCohort == 'coach' and status == 'active'
 * to align with firestore.rules privacy isolation for student members.
 */
export async function listCohortCoaches(cohortId: string): Promise<CohortMembership[]> {
  const path = `cohorts/${cohortId}/memberships`;
  try {
    const q = query(
      collection(db, path),
      where('roleInCohort', '==', 'coach'),
      where('status', '==', 'active'),
      limit(20),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CohortMembership, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listAllUsers(): Promise<UserProfile[]> {
  try {
    const q = query(collection(db, 'users'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function listCohortMemberships(cohortId: string): Promise<CohortMembership[]> {
  const path = `cohorts/${cohortId}/memberships`;
  try {
    const q = query(collection(db, path), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CohortMembership, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function enrollUserInCohort(params: {
  cohort: Cohort;
  programmeTitle: string;
  userId: string;
  displayName: string;
  roleInCohort: CohortMembership['roleInCohort'];
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const memberPath = `cohorts/${params.cohort.id}/memberships/${params.userId}`;
  const indexPath = `users/${params.userId}/enrollments/${params.cohort.id}`;
  const memberRef = doc(db, memberPath);
  const indexRef = doc(db, indexPath);
  const safeDisplayName = params.displayName.trim().slice(0, 120) || 'User';
  const safeCohortName = params.cohort.name.trim().slice(0, 140) || params.cohort.id;
  const safeProgrammeTitle = params.programmeTitle.trim().slice(0, 160) || params.cohort.programmeId;

  try {
    const [memberSnap, indexSnap] = await Promise.all([getDoc(memberRef), getDoc(indexRef)]);
    const isUpdate = memberSnap.exists();
    const batch = writeBatch(db);

    if (memberSnap.exists()) {
      batch.update(memberRef, {
        displayName: safeDisplayName,
        roleInCohort: params.roleInCohort,
        status: 'active',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(memberRef, {
        cohortId: params.cohort.id,
        userId: params.userId,
        displayName: safeDisplayName,
        roleInCohort: params.roleInCohort,
        status: 'active',
        enrolledBy: params.actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (indexSnap.exists()) {
      batch.update(indexRef, {
        cohortName: safeCohortName,
        programmeTitle: safeProgrammeTitle,
        status: 'active',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(indexRef, {
        userId: params.userId,
        cohortId: params.cohort.id,
        cohortName: safeCohortName,
        programmeId: params.cohort.programmeId,
        programmeTitle: safeProgrammeTitle,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: isUpdate ? 'member_role_updated' : 'member_enrolled',
      entityType: 'cohort_membership',
      entityId: `${params.cohort.id}_${params.userId}`,
      summary: isUpdate
        ? `Updated ${safeDisplayName} (${params.roleInCohort}, active) in "${safeCohortName}".`
        : `Enrolled ${safeDisplayName} (${params.roleInCohort}) into "${safeCohortName}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, memberPath);
  }
}

/**
 * Spec §4.7 & AT-05/AT-11: Publishes an isolated delivered snapshot of a week & its blocks to one specific cohort.
 */
export async function publishWeekToCohort(params: {
  cohort: Cohort;
  week: CurriculumWeek;
  blocks: ContentBlock[];
  mandatorySectionKeys: string[];
  releaseAtIso: string;
  dueAtIso?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<PublishGateResult> {
  const gate = checkWeekPublishGate(params.week, params.blocks, params.mandatorySectionKeys);
  if (!gate.allowed) {
    return gate;
  }

  const deliveredWeekPath = `cohorts/${params.cohort.id}/deliveredWeeks/${params.week.id}`;
  try {
    const existingSnap = await getDoc(doc(db, deliveredWeekPath));
    const existingReleaseVer = existingSnap.exists()
      ? Number((existingSnap.data() as DeliveredWeek).releaseVersion || 0)
      : 0;
    const nextReleaseVer = existingReleaseVer + 1;

    const batch = writeBatch(db);

    if (existingSnap.exists()) {
      const updateWeekPayload: Record<string, unknown> = {
        weekNumber: params.week.weekNumber,
        title: params.week.title,
        theme: params.week.theme ?? '',
        centralQuestion: params.week.centralQuestion ?? '',
        programmeStage: params.week.programmeStage ?? '',
        primaryOutcome: params.week.primaryOutcome ?? '',
        description: params.week.description ?? '',
        whyItMatters: params.week.whyItMatters ?? '',
        estimatedMinutes: params.week.estimatedMinutes ?? 0,
        visibleSectionKeys: params.week.visibleSectionKeys,
        learningObjectives: params.week.learningObjectives,
        competencies: params.week.competencies,
        previousWeekHint: params.week.previousWeekHint ?? '',
        nextWeekHint: params.week.nextWeekHint ?? '',
        isReleased: true,
        releaseAt: params.releaseAtIso,
        dueAt: params.dueAtIso ?? '',
        releaseVersion: nextReleaseVer,
        releasedBy: params.actorUid,
        updatedAt: serverTimestamp(),
      };
      if (params.week.modules && params.week.modules.length > 0) {
        updateWeekPayload.modules = params.week.modules;
      }
      batch.update(doc(db, deliveredWeekPath), updateWeekPayload);
    } else {
      const newWeekPayload: Record<string, unknown> = {
        cohortId: params.cohort.id,
        programmeId: params.week.programmeId,
        versionId: params.week.versionId,
        weekId: params.week.id,
        weekNumber: params.week.weekNumber,
        title: params.week.title,
        theme: params.week.theme ?? '',
        centralQuestion: params.week.centralQuestion ?? '',
        programmeStage: params.week.programmeStage ?? '',
        primaryOutcome: params.week.primaryOutcome ?? '',
        description: params.week.description ?? '',
        whyItMatters: params.week.whyItMatters ?? '',
        estimatedMinutes: params.week.estimatedMinutes ?? 0,
        visibleSectionKeys: params.week.visibleSectionKeys,
        learningObjectives: params.week.learningObjectives,
        competencies: params.week.competencies,
        previousWeekHint: params.week.previousWeekHint ?? '',
        nextWeekHint: params.week.nextWeekHint ?? '',
        isReleased: true,
        releaseAt: params.releaseAtIso,
        dueAt: params.dueAtIso ?? '',
        releaseVersion: nextReleaseVer,
        releasedBy: params.actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (params.week.modules && params.week.modules.length > 0) {
        newWeekPayload.modules = params.week.modules;
      }
      batch.set(doc(db, deliveredWeekPath), newWeekPayload);
    }

    for (const block of params.blocks) {
      const deliveredPayload: Record<string, unknown> = {
        cohortId: params.cohort.id,
        weekId: params.week.id,
        blockId: block.id,
        sectionKey: block.sectionKey,
        moduleId: block.moduleId ?? '',
        orderIndex: block.orderIndex,
        blockType: block.blockType,
        title: block.title,
        subtitle: block.subtitle ?? '',
        summary: block.summary ?? '',
        body: block.body ?? '',
        resourceUrl: block.resourceUrl ?? '',
        promptText: block.promptText ?? '',
        keyTakeaways: block.keyTakeaways ?? [],
        estimatedMinutes: block.estimatedMinutes ?? 0,
        required: block.required,
        downloadAllowed: block.downloadAllowed,
        contentVersion: block.contentVersion,
        isReleased: true,
        releasedBy: params.actorUid,
        updatedAt: serverTimestamp(),
      };
      if (block.blockType === BlockType.VIDEO && typeof block.videoCompletionPercent === 'number') {
        deliveredPayload.videoCompletionPercent = Math.max(10, Math.min(100, Math.round(block.videoCompletionPercent)));
      }
      batch.set(doc(db, deliveredWeekPath, 'blocks', block.id), deliveredPayload);
      batch.update(
        doc(
          db,
          'programmes',
          params.week.programmeId,
          'versions',
          params.week.versionId,
          'weeks',
          params.week.id,
          'blocks',
          block.id,
        ),
        {
          status: PublishStatus.PUBLISHED,
          updatedBy: params.actorUid,
          updatedAt: serverTimestamp(),
        },
      );
    }

    batch.update(
      doc(
        db,
        'programmes',
        params.week.programmeId,
        'versions',
        params.week.versionId,
        'weeks',
        params.week.id,
      ),
      {
        status: PublishStatus.PUBLISHED,
        updatedBy: params.actorUid,
        updatedAt: serverTimestamp(),
      },
    );

    await batch.commit();

    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'week_published_to_cohort',
      entityType: 'delivered_week',
      entityId: `${params.cohort.id}_${params.week.id}`,
      summary: `Published Week ${params.week.weekNumber} ("${params.week.title}") v${nextReleaseVer} to cohort "${params.cohort.name}" (release: ${params.releaseAtIso}).`,
    });

    return { allowed: true, reasons: [] };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, deliveredWeekPath);
  }
}

export async function listDeliveredWeeksForCohort(
  cohortId: string,
  includeUnreleased = false,
): Promise<DeliveredWeek[]> {
  const path = `cohorts/${cohortId}/deliveredWeeks`;
  try {
    const q = includeUnreleased
      ? query(collection(db, path), orderBy('weekNumber', 'asc'), limit(104))
      : query(collection(db, path), where('isReleased', '==', true), limit(104));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DeliveredWeek, 'id'>) }));
    return items.sort((a, b) => a.weekNumber - b.weekNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listDeliveredBlocks(
  cohortId: string,
  weekId: string,
  includeUnreleased = false,
): Promise<DeliveredBlock[]> {
  const path = `cohorts/${cohortId}/deliveredWeeks/${weekId}/blocks`;
  try {
    const q = includeUnreleased
      ? query(collection(db, path), orderBy('orderIndex', 'asc'), limit(200))
      : query(collection(db, path), where('isReleased', '==', true), limit(200));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DeliveredBlock, 'id'>) }));
    return items.sort((a, b) => a.orderIndex - b.orderIndex);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function toggleDeliveredWeekRelease(params: {
  cohortId: string;
  weekId: string;
  isReleased: boolean;
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/deliveredWeeks/${params.weekId}`;
  try {
    await updateDoc(doc(db, path), {
      isReleased: params.isReleased,
      releasedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: params.isReleased ? 'week_released' : 'week_unreleased',
      entityType: 'delivered_week',
      entityId: `${params.cohortId}_${params.weekId}`,
      summary: `${params.isReleased ? 'Released' : 'Unpublished'} week ${params.weekId} for cohort ${params.cohortId}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateDeliveredWeekProgressionPolicy(params: {
  cohortId: string;
  weekId: string;
  progressionPolicy: NonNullable<DeliveredWeek['progressionPolicy']>;
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/deliveredWeeks/${params.weekId}`;
  try {
    await updateDoc(doc(db, path), {
      progressionPolicy: params.progressionPolicy,
      releasedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'week_progression_policy_updated',
      entityType: 'delivered_week',
      entityId: `${params.cohortId}_${params.weekId}`,
      summary: `Updated progression policy (sequential=${params.progressionPolicy.sequentialUnlock}, minQuizPassPct=${params.progressionPolicy.minQuizPassPct}%) for week ${params.weekId}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateDeliveredWeekSchedule(params: {
  cohortId: string;
  weekId: string;
  releaseAt: string;
  dueAt?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/deliveredWeeks/${params.weekId}`;
  try {
    const payload: Record<string, unknown> = {
      releaseAt: params.releaseAt,
      releasedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    };
    if (params.dueAt !== undefined) {
      payload.dueAt = params.dueAt;
    }
    await updateDoc(doc(db, path), payload);
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'week_schedule_updated',
      entityType: 'delivered_week',
      entityId: `${params.cohortId}_${params.weekId}`,
      summary: `Updated schedule for week ${params.weekId} (releaseAt=${params.releaseAt}${params.dueAt ? `, dueAt=${params.dueAt}` : ''}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Student Enrollments, Completion Records & Mastery (AT-06, AT-09) ---
export async function listMyEnrollments(userId: string): Promise<UserEnrollment[]> {
  const path = `users/${userId}/enrollments`;
  try {
    const q = query(collection(db, path), where('status', '==', 'active'), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserEnrollment);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listMyCompletionRecords(
  userId: string,
  cohortId: string,
): Promise<CompletionRecord[]> {
  try {
    const q = query(
      collection(db, 'completionRecords'),
      where('userId', '==', userId),
      where('cohortId', '==', cohortId),
      limit(300),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CompletionRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'completionRecords');
  }
}

export async function upsertCompletionRecord(params: {
  userId: string;
  cohortId: string;
  programmeId: string;
  versionId: string;
  weekId: string;
  blockId: string;
  blockType: BlockType;
  contentVersion: number;
  recordKind: CompletionKind;
  reflectionText?: string;
}): Promise<string> {
  const recordId = sanitizeId(`${params.userId}_${params.cohortId}_${params.blockId}`, 'cmp');
  const path = `completionRecords/${recordId}`;
  try {
    const existingSnap = await getDoc(doc(db, path));
    if (existingSnap.exists()) {
      await updateDoc(doc(db, path), {
        contentVersion: params.contentVersion,
        recordKind: params.recordKind,
        reflectionText: params.reflectionText ?? '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        userId: params.userId,
        cohortId: params.cohortId,
        programmeId: params.programmeId,
        versionId: params.versionId,
        weekId: params.weekId,
        blockId: params.blockId,
        blockType: params.blockType,
        contentVersion: params.contentVersion,
        recordKind: params.recordKind,
        reflectionText: params.reflectionText ?? '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return recordId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listMyMasteryRecords(userId: string): Promise<MasteryRecord[]> {
  try {
    const q = query(collection(db, 'masteryRecords'), where('userId', '==', userId), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MasteryRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'masteryRecords');
  }
}

// --- Metric Registry & Audit Logs ---
export async function listMetricDefinitions(): Promise<MetricDefinition[]> {
  try {
    const q = query(collection(db, 'metricDefinitions'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MetricDefinition, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'metricDefinitions');
  }
}

export async function initializeMetricRegistry(actorUid: string, actorEmail: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const metric of CANDIDATE_METRICS) {
      batch.set(doc(db, 'metricDefinitions', metric.code), {
        ...metric,
        updatedBy: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    await recordAuditLog({
      actorUid,
      actorEmail,
      action: 'metric_registry_initialized',
      entityType: 'metric_registry',
      entityId: 'phase1_defaults',
      summary: `Registered ${CANDIDATE_METRICS.length} unconfigured candidate metrics (no formulas invented).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'metricDefinitions');
  }
}

export async function listAuditLogs(): Promise<AuditLog[]> {
  try {
    const q = query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'auditLogs');
  }
}

export async function listAuditLogsPaginated(params: {
  page: number;
  pageSize: number;
  orderDirection?: 'asc' | 'desc';
  afterCursor?: unknown | null;
}) {
  const { fetchPaginatedCollection } = await import('./paginationService.ts');
  return fetchPaginatedCollection<AuditLog>({
    collectionPath: 'auditLogs',
    page: params.page,
    pageSize: params.pageSize,
    orderByField: 'createdAt',
    orderDirection: params.orderDirection ?? 'desc',
    afterCursor: params.afterCursor,
    mapDoc: (id, data) => ({ id, ...(data as Omit<AuditLog, 'id'>) }),
  });
}

/**
 * Explicit admin action to seed the initial 12-week Academic Transformation Programme starter structure.
 * Idempotent by fixed IDs and strictly triggered by user click (never on mount).
 */
export async function seedInitialProgrammeTemplate(actorUid: string, actorEmail: string): Promise<{
  programmeId: string;
  versionId: string;
  cohortId: string;
}> {
  const programmeId = 'prog_fc_transformation';
  const versionId = 'prog_fc_transformation_v1';
  const weekId = 'wk_1_foundation';
  const cohortId = 'coh_2027_alpha';

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'programmes', programmeId), {
      code: 'FC-ATJ-12',
      title: 'Academic Transformation Journey',
      description: 'Configurable 12-week flagship academic transformation curriculum covering systems, study discipline, mastery habits, and exam readiness.',
      durationWeeks: 12,
      objectives: 'Build repeatable weekly learning systems grounded in evidence and assessed mastery.',
      targetAudience: 'Undergraduate and postgraduate students seeking structured academic excellence.',
      status: PublishStatus.DRAFT,
      activeVersionId: versionId,
      createdBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'programmes', programmeId, 'versions', versionId), {
      programmeId,
      versionNumber: 1,
      label: 'v1.0',
      status: PublishStatus.DRAFT,
      notes: 'Baseline 12-week configurable template. Duration and weeks may be expanded without code changes.',
      mandatorySectionKeys: [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
      createdBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'programmes', programmeId, 'versions', versionId, 'weeks', weekId), {
      programmeId,
      versionId,
      weekNumber: 1,
      title: 'Academic Systems & Baseline Clarity',
      theme: 'Establishing your operating environment',
      centralQuestion: 'What evidence actually defines my current academic state?',
      programmeStage: 'Foundation',
      primaryOutcome: 'Map current courses, deadlines, and baseline learning routines before optimizing.',
      description: 'Replace vague intentions with a structured weekly academic operating rhythm grounded in honest baseline evidence.',
      whyItMatters: 'Academic excellence is developed through measurable systems rather than guesswork or cramming.',
      estimatedMinutes: 90,
      status: PublishStatus.DRAFT,
      visibleSectionKeys: [
        SectionKey.WEEK_OVERVIEW,
        SectionKey.LEARN,
        SectionKey.PRACTISE,
        SectionKey.REVIEW,
      ],
      learningObjectives: [
        'Distinguish content completion from assessed competency mastery.',
        'Document a clear weekly study structure and deadline inventory.',
        'Reflect on current academic bottlenecks without guessing metrics.',
      ],
      competencies: ['comp_baseline_clarity', 'comp_weekly_system'],
      previousWeekHint: 'Entry week — no prior week required.',
      nextWeekHint: 'Week 2 extends your baseline map into focused deep-work scheduling.',
      updatedBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const blocksPath = `programmes/${programmeId}/versions/${versionId}/weeks/${weekId}/blocks`;
    batch.set(doc(db, blocksPath, 'blk_w1_overview'), {
      programmeId,
      versionId,
      weekId,
      sectionKey: SectionKey.WEEK_OVERVIEW,
      orderIndex: 0,
      blockType: BlockType.TEXT_LESSON,
      title: 'How FIRST CLASS Measures Progress',
      subtitle: 'Understanding distinct evidence records',
      summary: 'Why viewing content, submitting work, and demonstrating mastery are tracked separately.',
      body: 'In FIRST CLASS, progress is never collapsed into a single vanity percentage.\n\n1. Content completion records show which lessons or resources you opened and marked finished.\n2. Activity and assignment records capture work you produced and feedback received.\n3. Competency mastery is reserved strictly for assessor-verified rubric evaluations.\n\nUse this week to build honest baseline visibility before chasing scores.',
      resourceUrl: '',
      providerAdapter: 'inline_content',
      promptText: '',
      keyTakeaways: [
        'Watching a lesson never alone proves mastery.',
        'Every metric requires an approved definition before it shows a live score.',
      ],
      estimatedMinutes: 10,
      required: true,
      downloadAllowed: false,
      status: PublishStatus.DRAFT,
      contentVersion: 1,
      updatedBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, blocksPath, 'blk_w1_lesson'), {
      programmeId,
      versionId,
      weekId,
      sectionKey: SectionKey.LEARN,
      orderIndex: 1,
      blockType: BlockType.TEXT_LESSON,
      title: 'Designing a Repeatable Weekly Academic Rhythm',
      subtitle: 'From reactive cramming to structured execution',
      summary: 'Core architecture for balancing lectures, deep study, retrieval practice, and rest.',
      body: 'A reliable weekly system starts by protecting fixed academic commitments first, then allocating deliberate blocks for active recall and problem-solving.\n\nDuring this lesson, audit your current week:\n- List every course and credit load you are carrying.\n- Identify assessment dates already confirmed by your institution.\n- Separate passive review (re-reading notes) from active practice (solving questions from memory).\n\nKeep your plan realistic so consistency survives high-pressure weeks.',
      resourceUrl: '',
      providerAdapter: 'inline_content',
      promptText: '',
      keyTakeaways: [
        'Anchor fixed deadlines before scheduling study blocks.',
        'Favor active retrieval over passive re-reading.',
      ],
      estimatedMinutes: 25,
      required: true,
      downloadAllowed: false,
      status: PublishStatus.DRAFT,
      contentVersion: 1,
      updatedBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, blocksPath, 'blk_w1_reflection'), {
      programmeId,
      versionId,
      weekId,
      sectionKey: SectionKey.REVIEW,
      orderIndex: 2,
      blockType: BlockType.REFLECTION,
      title: 'Baseline Academic Reflection',
      subtitle: 'Private student reflection evidence',
      summary: 'Capture your honest starting point; stored separately from competency mastery.',
      body: '',
      resourceUrl: '',
      providerAdapter: 'inline_content',
      promptText: 'Which single habit or environment factor most often disrupts your weekly study plan today, and what is one concrete adjustment you will test next week?',
      keyTakeaways: [],
      estimatedMinutes: 15,
      required: true,
      downloadAllowed: false,
      status: PublishStatus.DRAFT,
      contentVersion: 1,
      updatedBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'cohorts', cohortId), {
      code: '2027-ALPHA',
      name: 'Cohort Alpha — Spring 2027',
      programmeId,
      versionId,
      startDate: '2027-01-11',
      endDate: '2027-04-04',
      capacity: 60,
      status: 'active',
      createdBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const metric of CANDIDATE_METRICS) {
      batch.set(doc(db, 'metricDefinitions', metric.code), {
        ...metric,
        updatedBy: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    await recordAuditLog({
      actorUid,
      actorEmail,
      action: 'starter_template_initialized',
      entityType: 'programme',
      entityId: programmeId,
      summary: 'Initialized starter 12-week programme template (Week 1 Draft), Cohort Alpha, and unconfigured Metric Registry.',
    });

    return { programmeId, versionId, cohortId };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `programmes/${programmeId}`);
  }
}
