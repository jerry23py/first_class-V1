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
} from 'firebase/firestore';
import {
  DIAGNOSTIC_INSTRUMENT_VERSION,
  evaluateCohortInterventions,
  summarizeDiagnosticBaseline,
  type CohortStudentEvidence,
} from '../domain/modulesEngine.ts';
import { auth, db, handleFirestoreError } from '../lib/firebase.ts';
import {
  OperationType,
  type AcademicDiagnostic,
  type AlumniEvent,
  type AlumniEventType,
  type AlumniProfile,
  type AttendanceRecord,
  type AssignmentSubmission,
  type CohortMembership,
  type DiagnosticResponseMap,
  type InterventionRecord,
  type InterventionRule,
  type LiveMessageKind,
  type LivePoll,
  type LivePollVote,
  type LiveSessionMessage,
  type MasteryRecord,
  type OpsTelemetrySnapshot,
  type PodCalendarEvent,
  type PodDiscussionPost,
} from '../types/domain.ts';
import { recordAuditLog } from './firestoreService.ts';
import { createInterventionRecord } from './intelligenceService.ts';

function genId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ============================================================
// Module 04: Academic Intelligence Diagnostic Baseline
// ============================================================

export async function listMyDiagnostics(userId: string): Promise<AcademicDiagnostic[]> {
  const path = `users/${userId}/diagnostics`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(20));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AcademicDiagnostic, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createAcademicDiagnostic(params: {
  userId: string;
  responses: DiagnosticResponseMap;
  learningPreference: AcademicDiagnostic['learningPreference'];
  selfReportedStrengths: string[];
  selfReportedChallenges: string[];
  priorityGoalSummary: string;
}): Promise<string> {
  const diagnosticId = genId('diag');
  const path = `users/${params.userId}/diagnostics/${diagnosticId}`;
  const summary = summarizeDiagnosticBaseline(params.responses);
  try {
    await setDoc(doc(db, path), {
      userId: params.userId,
      instrumentVersion: DIAGNOSTIC_INSTRUMENT_VERSION,
      responses: params.responses,
      learningPreference: params.learningPreference,
      selfReportedStrengths: params.selfReportedStrengths.slice(0, 8),
      selfReportedChallenges: params.selfReportedChallenges.slice(0, 8),
      priorityGoalSummary: params.priorityGoalSummary.trim().slice(0, 400),
      evidenceCoveragePct: summary.evidenceCoveragePct,
      scoreStatus: 'NO_APPROVED_DIAGNOSTIC_SCORE',
      createdAt: serverTimestamp(),
    });
    return diagnosticId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================
// Module 09: FIRST CLASS LIVE Chat, Q&A & Polls
// ============================================================

export async function listLiveSessionMessages(
  cohortId: string,
  sessionId: string,
): Promise<LiveSessionMessage[]> {
  const path = `cohorts/${cohortId}/liveSessions/${sessionId}/messages`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<LiveSessionMessage, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function postLiveSessionMessage(params: {
  cohortId: string;
  sessionId: string;
  userId: string;
  authorName: string;
  kind: LiveMessageKind;
  body: string;
}): Promise<string> {
  const messageId = genId('lmsg');
  const path = `cohorts/${params.cohortId}/liveSessions/${params.sessionId}/messages/${messageId}`;
  try {
    await setDoc(doc(db, path), {
      cohortId: params.cohortId,
      sessionId: params.sessionId,
      userId: params.userId,
      authorName: params.authorName.trim().slice(0, 120) || 'Participant',
      kind: params.kind,
      body: params.body.trim().slice(0, 800),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return messageId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function answerLiveQuestion(params: {
  cohortId: string;
  sessionId: string;
  messageId: string;
  answerText: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/liveSessions/${params.sessionId}/messages/${params.messageId}`;
  try {
    await updateDoc(doc(db, path), {
      answerText: params.answerText.trim().slice(0, 1000),
      answeredBy: params.actorUid,
      answeredByName: params.actorName.trim().slice(0, 120) || 'Academic Coach',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listLivePolls(
  cohortId: string,
  sessionId: string,
): Promise<Array<{ poll: LivePoll; votes: LivePollVote[] }>> {
  const path = `cohorts/${cohortId}/liveSessions/${sessionId}/polls`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(20));
    const snap = await getDocs(q);
    const polls = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<LivePoll, 'id'>),
    }));
    const withVotes = await Promise.all(
      polls.map(async (poll) => {
        const voteSnap = await getDocs(
          query(collection(db, `${path}/${poll.id}/votes`), limit(300)),
        );
        const votes = voteSnap.docs.map((v) => ({
          id: v.id,
          ...(v.data() as Omit<LivePollVote, 'id'>),
        }));
        return { poll, votes };
      }),
    );
    return withVotes;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createLivePoll(params: {
  cohortId: string;
  sessionId: string;
  question: string;
  options: string[];
  actorUid: string;
  actorName: string;
}): Promise<string> {
  const pollId = genId('poll');
  const path = `cohorts/${params.cohortId}/liveSessions/${params.sessionId}/polls/${pollId}`;
  try {
    await setDoc(doc(db, path), {
      cohortId: params.cohortId,
      sessionId: params.sessionId,
      question: params.question.trim().slice(0, 240),
      options: params.options.map((o) => o.trim().slice(0, 120)).slice(0, 6),
      status: 'open',
      createdBy: params.actorUid,
      createdByName: params.actorName.trim().slice(0, 120) || 'Facilitator',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return pollId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function closeLivePoll(params: {
  cohortId: string;
  sessionId: string;
  pollId: string;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/liveSessions/${params.sessionId}/polls/${params.pollId}`;
  try {
    await updateDoc(doc(db, path), {
      status: 'closed',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function castLivePollVote(params: {
  cohortId: string;
  sessionId: string;
  pollId: string;
  userId: string;
  optionIndex: number;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/liveSessions/${params.sessionId}/polls/${params.pollId}/votes/${params.userId}`;
  try {
    await setDoc(doc(db, path), {
      cohortId: params.cohortId,
      sessionId: params.sessionId,
      pollId: params.pollId,
      userId: params.userId,
      optionIndex: params.optionIndex,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================
// Module 08: Study Pod Discussions & Calendar Events
// ============================================================

export async function listPodDiscussions(
  cohortId: string,
  podId: string,
): Promise<PodDiscussionPost[]> {
  const path = `cohorts/${cohortId}/studyPods/${podId}/discussions`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PodDiscussionPost, 'id'>) }))
      .sort((a, b) => Number(b.isPinned) - Number(a.isPinned));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createPodDiscussionPost(params: {
  cohortId: string;
  podId: string;
  userId: string;
  authorName: string;
  topic: string;
  body: string;
}): Promise<string> {
  const postId = genId('pdisc');
  const path = `cohorts/${params.cohortId}/studyPods/${params.podId}/discussions/${postId}`;
  try {
    await setDoc(doc(db, path), {
      cohortId: params.cohortId,
      podId: params.podId,
      userId: params.userId,
      authorName: params.authorName.trim().slice(0, 120) || 'Pod Member',
      topic: params.topic.trim().slice(0, 120),
      body: params.body.trim().slice(0, 1200),
      isPinned: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return postId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function togglePodDiscussionPin(params: {
  cohortId: string;
  podId: string;
  postId: string;
  isPinned: boolean;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/studyPods/${params.podId}/discussions/${params.postId}`;
  try {
    await updateDoc(doc(db, path), {
      isPinned: params.isPinned,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listPodCalendarEvents(
  cohortId: string,
  podId: string,
): Promise<PodCalendarEvent[]> {
  const path = `cohorts/${cohortId}/studyPods/${podId}/events`;
  try {
    const q = query(collection(db, path), orderBy('scheduledAt', 'asc'), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PodCalendarEvent, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createPodCalendarEvent(params: {
  cohortId: string;
  podId: string;
  title: string;
  scheduledAt: string;
  durationMinutes: number;
  meetingUrl?: string;
  notes?: string;
  actorUid: string;
  actorName: string;
}): Promise<string> {
  const eventId = genId('pevt');
  const path = `cohorts/${params.cohortId}/studyPods/${params.podId}/events/${eventId}`;
  try {
    await setDoc(doc(db, path), {
      cohortId: params.cohortId,
      podId: params.podId,
      title: params.title.trim().slice(0, 140),
      scheduledAt: params.scheduledAt.trim().slice(0, 40),
      durationMinutes: params.durationMinutes,
      meetingUrl: (params.meetingUrl ?? '').trim().slice(0, 1000),
      notes: (params.notes ?? '').trim().slice(0, 600),
      createdBy: params.actorUid,
      createdByName: params.actorName.trim().slice(0, 120) || 'Pod Leader',
      createdAt: serverTimestamp(),
    });
    return eventId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================
// Module 12: Automated Cohort Intervention Evaluator
// ============================================================

export interface CohortEvaluatorRunResult {
  evaluatedRulesCount: number;
  evaluatedStudentsCount: number;
  createdCount: number;
  skippedCooldownCount: number;
  skippedOpenCount: number;
}

export async function runCohortInterventionEvaluator(params: {
  cohortId: string;
  rules: InterventionRule[];
  existingInterventions: InterventionRecord[];
  actorUid: string;
  actorEmail: string;
}): Promise<CohortEvaluatorRunResult> {
  const membersSnap = await getDocs(
    query(collection(db, `cohorts/${params.cohortId}/memberships`), where('status', '==', 'active'), limit(150)),
  );
  const students = membersSnap.docs
    .map((d) => d.data() as CohortMembership)
    .filter((m) => m.roleInCohort === 'student');

  const [subsSnap, masterySnap, liveSnap] = await Promise.all([
    getDocs(query(collection(db, 'submissions'), where('cohortId', '==', params.cohortId), limit(500))),
    getDocs(query(collection(db, 'masteryRecords'), where('cohortId', '==', params.cohortId), limit(500))),
    getDocs(query(collection(db, `cohorts/${params.cohortId}/liveSessions`), limit(30))),
  ]);

  const submissions = subsSnap.docs.map((d) => d.data() as AssignmentSubmission);
  const masteryRecords = masterySnap.docs.map((d) => d.data() as MasteryRecord);

  const attendanceByStudent = new Map<string, AttendanceRecord[]>();
  await Promise.all(
    liveSnap.docs.map(async (sessionDoc) => {
      const attSnap = await getDocs(
        query(collection(db, `cohorts/${params.cohortId}/liveSessions/${sessionDoc.id}/attendance`), limit(200)),
      );
      attSnap.docs.forEach((ad) => {
        const rec = ad.data() as AttendanceRecord;
        const arr = attendanceByStudent.get(rec.userId) ?? [];
        arr.push(rec);
        attendanceByStudent.set(rec.userId, arr);
      });
    }),
  );

  const evidenceList: CohortStudentEvidence[] = students.map((m) => ({
    userId: m.userId,
    studentName: m.displayName || 'Student',
    submissions: submissions.filter((s) => s.userId === m.userId),
    masteryRecords: masteryRecords.filter((mr) => mr.userId === m.userId),
    attendanceRecords: attendanceByStudent.get(m.userId) ?? [],
  }));

  const evaluation = evaluateCohortInterventions({
    rules: params.rules,
    students: evidenceList,
    existingInterventions: params.existingInterventions,
  });

  let createdCount = 0;
  for (const candidate of evaluation.candidates) {
    await createInterventionRecord({
      userId: candidate.userId,
      studentName: candidate.studentName,
      cohortId: params.cohortId,
      ruleId: candidate.ruleId,
      signalType: candidate.signalType,
      detectionOutcome: candidate.detectionOutcome,
      interventionType: 'coaching',
      evidenceSummary: candidate.evidenceSummary,
      recommendedAction: candidate.recommendedAction,
      requiresHumanReview: candidate.requiresHumanReview,
      status: 'open',
      reviewNote: 'Auto-flagged by deterministic cohort evaluator.',
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
    });
    createdCount += 1;
  }

  await recordAuditLog({
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'intervention_evaluator_ran',
    entityType: 'cohort',
    entityId: params.cohortId,
    summary: `Evaluated ${evaluation.evaluatedRulesCount} active rule(s) across ${students.length} student(s): created=${createdCount}, skippedOpen=${evaluation.skippedOpenCount}, skippedCooldown=${evaluation.skippedCooldownCount}.`,
  });

  return {
    evaluatedRulesCount: evaluation.evaluatedRulesCount,
    evaluatedStudentsCount: students.length,
    createdCount,
    skippedCooldownCount: evaluation.skippedCooldownCount,
    skippedOpenCount: evaluation.skippedOpenCount,
  };
}

// ============================================================
// Module 18: Alumni Directory (non-PII) & Events Hub
// ============================================================

export async function listPublicAlumniProfiles(): Promise<AlumniProfile[]> {
  const path = 'alumniProfiles';
  try {
    const q = query(
      collection(db, path),
      where('optInPublic', '==', true),
      orderBy('updatedAt', 'desc'),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AlumniProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getMyAlumniProfile(userId: string): Promise<AlumniProfile | null> {
  const path = 'alumniProfiles';
  try {
    const q = query(collection(db, path), where('userId', '==', userId), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return snap.docs[0].data() as AlumniProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${path}/${userId}`);
  }
}

export async function saveMyAlumniProfile(params: {
  userId: string;
  displayName: string;
  programmeTitle: string;
  graduationCohortName: string;
  department: string;
  headline: string;
  interests: string[];
  availableForMentoring: boolean;
  optInPublic: boolean;
}): Promise<void> {
  const path = `alumniProfiles/${params.userId}`;
  try {
    await setDoc(doc(db, path), {
      userId: params.userId,
      displayName: params.displayName.trim().slice(0, 120),
      programmeTitle: params.programmeTitle.trim().slice(0, 160),
      graduationCohortName: params.graduationCohortName.trim().slice(0, 140),
      department: params.department.trim().slice(0, 120),
      headline: params.headline.trim().slice(0, 240),
      interests: params.interests.map((s) => s.trim().slice(0, 60)).filter(Boolean).slice(0, 8),
      availableForMentoring: params.availableForMentoring,
      optInPublic: params.optInPublic,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listAlumniEvents(includeDrafts = false): Promise<AlumniEvent[]> {
  const path = 'alumniEvents';
  try {
    const q = includeDrafts
      ? query(collection(db, path), orderBy('scheduledAt', 'asc'), limit(100))
      : query(
          collection(db, path),
          where('status', '==', 'published'),
          orderBy('scheduledAt', 'asc'),
          limit(100),
        );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AlumniEvent, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createAlumniEvent(params: {
  title: string;
  eventType: AlumniEventType;
  scheduledAt: string;
  durationMinutes: number;
  locationOrRemote: string;
  registrationUrl?: string;
  description: string;
  status: AlumniEvent['status'];
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const eventId = genId('aevt');
  const path = `alumniEvents/${eventId}`;
  try {
    await setDoc(doc(db, path), {
      title: params.title.trim().slice(0, 160),
      eventType: params.eventType,
      scheduledAt: params.scheduledAt.trim().slice(0, 40),
      durationMinutes: params.durationMinutes,
      locationOrRemote: params.locationOrRemote.trim().slice(0, 180),
      registrationUrl: (params.registrationUrl ?? '').trim().slice(0, 1000),
      description: params.description.trim().slice(0, 1200),
      status: params.status,
      createdBy: params.actorUid,
      updatedBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'alumni_event_created',
      entityType: 'alumni_event',
      entityId: eventId,
      summary: `Created Alumni event "${params.title}" (${params.status}).`,
    });
    return eventId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAlumniEventStatus(params: {
  eventId: string;
  status: AlumniEvent['status'];
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const path = `alumniEvents/${params.eventId}`;
  try {
    await updateDoc(doc(db, path), {
      status: params.status,
      updatedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'alumni_event_updated',
      entityType: 'alumni_event',
      entityId: params.eventId,
      summary: `Set Alumni event ${params.eventId} status to ${params.status}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================
// Module 20: Ops Telemetry & Read-Only Governance Backup Export
// ============================================================

export async function fetchOpsTelemetry(): Promise<OpsTelemetrySnapshot> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in as an administrator.');
  const token = await user.getIdToken();
  const res = await fetch('/api/ops/telemetry', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json()) as OpsTelemetrySnapshot & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || 'Unable to load server telemetry.');
  }
  return body;
}

export async function buildGovernanceExportSnapshot(): Promise<{
  filename: string;
  json: string;
  sha256: string;
  collectionCounts: Record<string, number>;
}> {
  const targetCollections = [
    'programmes',
    'cohorts',
    'metricDefinitions',
    'interventionRules',
    'opportunities',
    'graduationCriteria',
    'alumniEvents',
    'auditLogs',
  ];

  const payload: Record<string, Array<{ id: string; data: unknown }>> = {};
  const collectionCounts: Record<string, number> = {};

  for (const colName of targetCollections) {
    const snap = await getDocs(query(collection(db, colName), limit(250)));
    payload[colName] = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
    collectionCounts[colName] = snap.size;
  }

  const envelope = {
    schema: 'first-class-governance-export-v1',
    exportedAt: new Date().toISOString(),
    readOnly: true,
    note: 'Excludes student PII collections (users, submissions, diagnostics). Capped at 250 records per collection.',
    collectionCounts,
    collections: payload,
  };

  const json = JSON.stringify(envelope, null, 2);
  const digestBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  const sha256 = Array.from(new Uint8Array(digestBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const stamp = new Date().toISOString().slice(0, 10);
  return {
    filename: `first-class-governance-export-${stamp}.json`,
    json,
    sha256,
    collectionCounts,
  };
}
