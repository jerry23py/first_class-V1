import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError } from '../lib/firebase.ts';
import {
  OperationType,
  type AssignmentSubmission,
  type AttendanceStatus,
  type CohortMembership,
  type InterventionRecord,
  type InterventionStatus,
  type LiveSession,
  type SubmissionStatus,
  type WeeklyReport,
} from '../types/domain.ts';
import {
  listSubmissionsForCohort,
  reviewSubmissionByAssessor,
} from './assessmentService.ts';
import { listCohortMemberships } from './firestoreService.ts';
import {
  listInterventionsForCohort,
  updateInterventionRecord,
} from './intelligenceService.ts';
import {
  addSessionFollowUp,
  listLiveSessionsForCohort,
  recordAttendance,
} from './livePodsService.ts';

/**
 * Thin role-scoped facade for StaffWorkspace.
 * Delegates every read/write to its single authoritative domain service
 * (firestoreService, intelligenceService, assessmentService, livePodsService)
 * so validation limits, ID formats, and business rules live in one place.
 *
 * Non-admin cohort staff pass `skipAuditLog: true` because firestore.rules
 * restricts `auditLogs` creation strictly to active administrators.
 */

export async function getMyCohortMembership(
  cohortId: string,
  userId: string,
): Promise<CohortMembership | null> {
  const path = `cohorts/${cohortId}/memberships/${userId}`;
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<CohortMembership, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listCohortRosterForStaff(cohortId: string): Promise<CohortMembership[]> {
  const items = await listCohortMemberships(cohortId);
  return items.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export async function listCoachInterventionsForCohort(cohortId: string): Promise<InterventionRecord[]> {
  return listInterventionsForCohort(cohortId);
}

export async function updateCoachIntervention(params: {
  interventionId: string;
  status: InterventionStatus;
  reviewNote: string;
  recommendedAction: string;
  requiresHumanReview: boolean;
  actorUid: string;
}): Promise<void> {
  return updateInterventionRecord({
    interventionId: params.interventionId,
    status: params.status,
    reviewNote: params.reviewNote,
    recommendedAction: params.recommendedAction,
    requiresHumanReview: params.requiresHumanReview,
    actorUid: params.actorUid,
    skipAuditLog: true,
  });
}

export async function listCoachWeeklyReportsForCohort(cohortId: string): Promise<WeeklyReport[]> {
  const path = 'weeklyReports';
  try {
    const q = query(collection(db, path), where('cohortId', '==', cohortId), limit(100));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WeeklyReport, 'id'>) }));
    return items.sort((a, b) => b.weekLabel.localeCompare(a.weekLabel));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listAssessorSubmissionsForCohort(cohortId: string): Promise<AssignmentSubmission[]> {
  return listSubmissionsForCohort(cohortId);
}

export async function reviewSubmissionAsAssessor(params: {
  submissionId: string;
  status: SubmissionStatus;
  feedbackSummary: string;
  assessorUid: string;
}): Promise<void> {
  return reviewSubmissionByAssessor(params);
}

export async function listPublishedSessionsForStaff(cohortId: string): Promise<LiveSession[]> {
  const items = await listLiveSessionsForCohort(cohortId, false);
  return items.sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));
}

export async function recordStaffAttendance(params: {
  cohortId: string;
  sessionId: string;
  userId: string;
  displayName: string;
  status: AttendanceStatus;
  note?: string;
  actorUid: string;
}): Promise<void> {
  return recordAttendance({
    cohortId: params.cohortId,
    sessionId: params.sessionId,
    userId: params.userId,
    displayName: params.displayName,
    status: params.status,
    note: params.note,
    actorUid: params.actorUid,
    skipAuditLog: true,
  });
}

export async function appendStaffSessionFollowUp(params: {
  cohortId: string;
  sessionId: string;
  text: string;
  actorUid: string;
  actorDisplayName: string;
}): Promise<void> {
  await addSessionFollowUp({
    cohortId: params.cohortId,
    sessionId: params.sessionId,
    text: params.text,
    actorUid: params.actorUid,
    actorName: params.actorDisplayName,
  });
}
