import {
  collection,
  doc,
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
  OperationType,
  type AttendanceRecord,
  type AttendanceStatus,
  type CommitmentStatus,
  type LiveSession,
  type PodCommitment,
  type PodMembership,
  type RecordingPolicy,
  type SessionFollowUp,
  type SessionType,
  type StudyPod,
  type UserPodIndex,
} from '../types/domain.ts';
import { db, handleFirestoreError } from '../lib/firebase.ts';
import { sanitizeId } from '../domain/engine.ts';
import { recordAuditLog } from './firestoreService.ts';

function genId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

// --- FIRST CLASS LIVE Sessions (AT-10) ---
export async function listLiveSessionsForCohort(
  cohortId: string,
  includeUnpublished = false,
): Promise<LiveSession[]> {
  const path = `cohorts/${cohortId}/liveSessions`;
  try {
    const q = includeUnpublished
      ? query(collection(db, path), orderBy('scheduledAt', 'asc'), limit(100))
      : query(
          collection(db, path),
          where('isPublished', '==', true),
          limit(100),
        );
    const snap = await getDocs(q);
    const sessions = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LiveSession, 'id'>) }));
    return sessions.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createLiveSession(params: {
  cohortId: string;
  weekId: string;
  moduleId?: string;
  topic?: string;
  sessionType: SessionType;
  title: string;
  description?: string;
  objectives?: string;
  facilitatorId: string;
  facilitatorName: string;
  scheduledAt: string;
  durationMinutes: number;
  materialsUrl?: string;
  meetingUrl?: string;
  recordingUrl?: string;
  venue?: string;
  prepNotes?: string;
  allowParticipantMic?: boolean;
  allowParticipantScreenShare?: boolean;
  recordingPolicy: RecordingPolicy;
  recordingConsentRequired: boolean;
  isPublished: boolean;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const sessionId = genId('live');
  const safeCohort = params.cohortId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const liveRoomName = `fc_${safeCohort}__${safeSession}`;
  const path = `cohorts/${params.cohortId}/liveSessions/${sessionId}`;
  try {
    await setDoc(doc(db, path), {
      cohortId: params.cohortId,
      weekId: params.weekId,
      ...(params.moduleId ? { moduleId: params.moduleId.trim().slice(0, 64) } : {}),
      ...(params.topic ? { topic: params.topic.trim().slice(0, 200) } : {}),
      sessionType: params.sessionType,
      title: params.title,
      description: params.description ?? '',
      objectives: params.objectives ?? '',
      facilitatorId: params.facilitatorId,
      facilitatorName: params.facilitatorName,
      scheduledAt: params.scheduledAt,
      durationMinutes: params.durationMinutes,
      liveRoomName,
      isLocked: false,
      allowParticipantMic: params.allowParticipantMic ?? true,
      allowParticipantScreenShare: params.allowParticipantScreenShare ?? false,
      ...(params.materialsUrl ? { materialsUrl: params.materialsUrl.trim() } : {}),
      meetingUrl: params.meetingUrl ?? '',
      recordingUrl: params.recordingUrl ?? '',
      venue: params.venue ?? '',
      prepNotes: params.prepNotes ?? '',
      recordingPolicy: params.recordingPolicy,
      recordingConsentRequired: params.recordingConsentRequired,
      status: 'scheduled',
      isPublished: params.isPublished,
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'live_session_created',
      entityType: 'live_session',
      entityId: sessionId,
      summary: `Scheduled ${params.sessionType} "${params.title}" (${params.scheduledAt}) with room ${liveRoomName}.`,
    });
    return sessionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLiveSessionStatus(params: {
  cohortId: string;
  sessionId: string;
  status?: LiveSession['status'];
  isPublished?: boolean;
  isLocked?: boolean;
  allowParticipantMic?: boolean;
  allowParticipantScreenShare?: boolean;
  hostStartedAt?: string;
  endedAt?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/liveSessions/${params.sessionId}`;
  try {
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (params.status !== undefined) patch.status = params.status;
    if (params.isPublished !== undefined) patch.isPublished = params.isPublished;
    if (params.isLocked !== undefined) patch.isLocked = params.isLocked;
    if (params.allowParticipantMic !== undefined) patch.allowParticipantMic = params.allowParticipantMic;
    if (params.allowParticipantScreenShare !== undefined) {
      patch.allowParticipantScreenShare = params.allowParticipantScreenShare;
    }
    if (params.hostStartedAt !== undefined) patch.hostStartedAt = params.hostStartedAt.slice(0, 40);
    if (params.endedAt !== undefined) patch.endedAt = params.endedAt.slice(0, 40);
    await updateDoc(doc(db, path), patch);
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'live_session_updated',
      entityType: 'live_session',
      entityId: params.sessionId,
      summary: `Updated live session ${params.sessionId}${params.status ? ` status=${params.status}` : ''}${params.isLocked !== undefined ? ` locked=${params.isLocked}` : ''}${params.isPublished !== undefined ? ` published=${params.isPublished}` : ''}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Session Attendance (AT-09, AT-10) ---
export async function listAttendanceForSession(
  cohortId: string,
  sessionId: string,
): Promise<AttendanceRecord[]> {
  const path = `cohorts/${cohortId}/liveSessions/${sessionId}/attendance`;
  try {
    const q = query(collection(db, path), limit(250));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listMyAttendanceForSession(
  cohortId: string,
  sessionId: string,
  userId: string,
): Promise<AttendanceRecord | null> {
  const path = `cohorts/${cohortId}/liveSessions/${sessionId}/attendance`;
  try {
    const q = query(collection(db, path), where('userId', '==', userId), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const d = snap.docs[0];
    return { id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordAttendance(params: {
  cohortId: string;
  sessionId: string;
  userId: string;
  displayName: string;
  status: AttendanceStatus;
  note?: string;
  joinCount?: number;
  rejoinCount?: number;
  totalDurationSeconds?: number;
  firstJoinedAt?: string;
  lastLeftAt?: string;
  actorUid: string;
  actorEmail?: string;
  skipAuditLog?: boolean;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/liveSessions/${params.sessionId}/attendance/${params.userId}`;
  try {
    await setDoc(doc(db, path), {
      cohortId: params.cohortId,
      sessionId: params.sessionId,
      userId: params.userId,
      displayName: params.displayName.slice(0, 120),
      status: params.status,
      note: (params.note ?? '').trim().slice(0, 500),
      ...(params.joinCount !== undefined ? { joinCount: Math.max(0, Math.floor(params.joinCount)) } : {}),
      ...(params.rejoinCount !== undefined ? { rejoinCount: Math.max(0, Math.floor(params.rejoinCount)) } : {}),
      ...(params.totalDurationSeconds !== undefined
        ? { totalDurationSeconds: Math.max(0, Math.floor(params.totalDurationSeconds)) }
        : {}),
      ...(params.firstJoinedAt ? { firstJoinedAt: params.firstJoinedAt.slice(0, 40) } : {}),
      ...(params.lastLeftAt ? { lastLeftAt: params.lastLeftAt.slice(0, 40) } : {}),
      recordedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    });
    if (!params.skipAuditLog && params.actorEmail) {
      await recordAuditLog({
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: 'attendance_recorded',
        entityType: 'attendance',
        entityId: `${params.sessionId}_${params.userId}`,
        summary: `Marked ${params.displayName} as ${params.status} for session ${params.sessionId} (does not affect mastery).`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Session Follow-Ups ---
export async function listSessionFollowUps(
  cohortId: string,
  sessionId: string,
): Promise<SessionFollowUp[]> {
  const path = `cohorts/${cohortId}/liveSessions/${sessionId}/followUps`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SessionFollowUp, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function addSessionFollowUp(params: {
  cohortId: string;
  sessionId: string;
  text: string;
  actorUid: string;
  actorName: string;
}): Promise<string> {
  const followUpId = genId('fup');
  const path = `cohorts/${params.cohortId}/liveSessions/${params.sessionId}/followUps/${followUpId}`;
  try {
    await setDoc(doc(db, path), {
      cohortId: params.cohortId,
      sessionId: params.sessionId,
      text: params.text.trim().slice(0, 500),
      createdBy: params.actorUid,
      createdByName: params.actorName.slice(0, 120),
      createdAt: serverTimestamp(),
    });
    return followUpId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// --- Study Pods & Memberships (AT-12 Privacy) ---
export async function listStudyPodsForCohort(cohortId: string): Promise<StudyPod[]> {
  const path = `cohorts/${cohortId}/studyPods`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyPod, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listMyPodMemberships(userId: string): Promise<UserPodIndex[]> {
  const path = `users/${userId}/podMemberships`;
  try {
    const q = query(collection(db, path), where('status', '==', 'active'), limit(20));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserPodIndex);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listPodMembers(
  cohortId: string,
  podId: string,
): Promise<PodMembership[]> {
  const path = `cohorts/${cohortId}/studyPods/${podId}/memberships`;
  try {
    const q = query(collection(db, path), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PodMembership, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createStudyPodWithLeader(params: {
  cohortId: string;
  name: string;
  description?: string;
  leaderUserId: string;
  leaderDisplayName: string;
  meetingSchedule?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const podId = sanitizeId(`pod_${params.name}_${Date.now().toString(36)}`, 'pod');
  const podPath = `cohorts/${params.cohortId}/studyPods/${podId}`;
  const memberPath = `${podPath}/memberships/${params.leaderUserId}`;
  const indexPath = `users/${params.leaderUserId}/podMemberships/${podId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, podPath), {
      cohortId: params.cohortId,
      name: params.name,
      description: params.description ?? '',
      leaderUserId: params.leaderUserId,
      leaderDisplayName: params.leaderDisplayName,
      meetingSchedule: params.meetingSchedule ?? '',
      status: 'active',
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, memberPath), {
      cohortId: params.cohortId,
      podId,
      userId: params.leaderUserId,
      displayName: params.leaderDisplayName,
      roleInPod: 'leader',
      status: 'active',
      assignedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, indexPath), {
      cohortId: params.cohortId,
      podId,
      podName: params.name,
      userId: params.leaderUserId,
      roleInPod: 'leader',
      status: 'active',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'study_pod_created',
      entityType: 'study_pod',
      entityId: podId,
      summary: `Created Study Pod "${params.name}" led by ${params.leaderDisplayName}.`,
    });
    return podId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, podPath);
  }
}

export async function assignUserToPod(params: {
  cohortId: string;
  pod: StudyPod;
  userId: string;
  displayName: string;
  roleInPod: 'member' | 'leader';
  status: 'active' | 'reassigned' | 'inactive';
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const memberPath = `cohorts/${params.cohortId}/studyPods/${params.pod.id}/memberships/${params.userId}`;
  const indexPath = `users/${params.userId}/podMemberships/${params.pod.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, memberPath), {
      cohortId: params.cohortId,
      podId: params.pod.id,
      userId: params.userId,
      displayName: params.displayName.slice(0, 120),
      roleInPod: params.roleInPod,
      status: params.status,
      assignedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, indexPath), {
      cohortId: params.cohortId,
      podId: params.pod.id,
      podName: params.pod.name,
      userId: params.userId,
      roleInPod: params.roleInPod,
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: params.status === 'reassigned' ? 'pod_member_reassigned' : 'pod_member_assigned',
      entityType: 'pod_membership',
      entityId: `${params.pod.id}_${params.userId}`,
      summary: `Set ${params.displayName} in "${params.pod.name}" as ${params.roleInPod} (${params.status}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, memberPath);
  }
}

// --- Study Pod Commitments ---
export async function listPodCommitments(
  cohortId: string,
  podId: string,
): Promise<PodCommitment[]> {
  const path = `cohorts/${cohortId}/studyPods/${podId}/commitments`;
  try {
    const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PodCommitment, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createPodCommitment(params: {
  cohortId: string;
  podId: string;
  weekId: string;
  userId: string;
  displayName: string;
  goalText: string;
  obstacleNote?: string;
  status: CommitmentStatus;
}): Promise<string> {
  const commitmentId = genId('cmt');
  const path = `cohorts/${params.cohortId}/studyPods/${params.podId}/commitments/${commitmentId}`;
  try {
    await setDoc(doc(db, path), {
      cohortId: params.cohortId,
      podId: params.podId,
      weekId: params.weekId,
      userId: params.userId,
      displayName: params.displayName.slice(0, 120),
      goalText: params.goalText.trim().slice(0, 500),
      obstacleNote: (params.obstacleNote ?? '').trim().slice(0, 500),
      status: params.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return commitmentId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMyPodCommitment(params: {
  cohortId: string;
  podId: string;
  commitmentId: string;
  goalText: string;
  obstacleNote?: string;
  status: CommitmentStatus;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/studyPods/${params.podId}/commitments/${params.commitmentId}`;
  try {
    await updateDoc(doc(db, path), {
      goalText: params.goalText.trim().slice(0, 500),
      obstacleNote: (params.obstacleNote ?? '').trim().slice(0, 500),
      status: params.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function savePodLeaderFollowUp(params: {
  cohortId: string;
  podId: string;
  commitmentId: string;
  followUpNote: string;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/studyPods/${params.podId}/commitments/${params.commitmentId}`;
  try {
    await updateDoc(doc(db, path), {
      followUpNote: params.followUpNote.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
