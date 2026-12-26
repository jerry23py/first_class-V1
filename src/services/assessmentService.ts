import {
  collection,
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
  computeRubricMaxScore,
  scoreQuizAttempt,
} from '../domain/assessmentEngine.ts';
import { sanitizeId } from '../domain/engine.ts';
import { db, handleFirestoreError } from '../lib/firebase.ts';
import {
  ActivityType,
  MasteryStatus,
  OperationType,
  SubmissionStatus,
  type AssignmentSubmission,
  type CriterionScoreEntry,
  type EvaluationOutcome,
  type LearningActivity,
  type QuizAttempt,
  type QuizQuestion,
  type Rubric,
  type RubricCriterion,
  type RubricEvaluation,
  type SubmissionHistoryEntry,
  type WorksheetField,
  type WorksheetResponse,
} from '../types/domain.ts';
import { recordAuditLog } from './firestoreService.ts';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// --- Rubrics ---
export async function listRubrics(includeDrafts = false): Promise<Rubric[]> {
  try {
    const q = includeDrafts
      ? query(collection(db, 'rubrics'), limit(50))
      : query(collection(db, 'rubrics'), where('status', '==', 'published'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Rubric, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'rubrics');
  }
}

export async function createRubric(params: {
  title: string;
  description?: string;
  competencyCode: string;
  passScore: number;
  criteria: RubricCriterion[];
  status: 'draft' | 'published';
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const rubricId = sanitizeId(`rub_${params.title.slice(0, 24)}_${Date.now().toString(36)}`, 'rub');
  const maxScore = computeRubricMaxScore(params.criteria);
  const passScore = Math.min(params.passScore, maxScore);
  const path = `rubrics/${rubricId}`;

  try {
    await setDoc(doc(db, path), {
      title: params.title,
      description: params.description ?? '',
      competencyCode: sanitizeId(params.competencyCode, 'comp'),
      passScore,
      maxScore,
      criteria: params.criteria,
      status: params.status,
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'rubric_created',
      entityType: 'rubric',
      entityId: rubricId,
      summary: `Created rubric "${params.title}" (pass ${passScore}/${maxScore}, competency ${params.competencyCode}).`,
    });
    return rubricId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// --- Cohort Activities (Assignments, Worksheets, Quizzes) ---
export async function listCohortActivities(
  cohortId: string,
  includeUnpublished = false,
): Promise<LearningActivity[]> {
  const path = `cohorts/${cohortId}/activities`;
  try {
    const q = includeUnpublished
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('isPublished', '==', true), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LearningActivity, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCohortActivity(params: {
  cohortId: string;
  weekId: string;
  moduleId?: string;
  activityType: ActivityType;
  title: string;
  instructions: string;
  purpose?: string;
  competencyCode?: string;
  rubricId?: string;
  dueAt?: string;
  maxAttempts: number;
  passScore?: number;
  allowResubmission: boolean;
  worksheetFields?: WorksheetField[];
  quizQuestions?: QuizQuestion[];
  isPublished: boolean;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const activityId = genId('act');
  const path = `cohorts/${params.cohortId}/activities/${activityId}`;

  try {
    await setDoc(doc(db, path), {
      cohortId: params.cohortId,
      weekId: params.weekId,
      moduleId: params.moduleId ?? '',
      activityType: params.activityType,
      title: params.title,
      instructions: params.instructions,
      purpose: params.purpose ?? '',
      competencyCode: params.competencyCode ?? '',
      rubricId: params.rubricId ?? '',
      dueAt: params.dueAt ?? '',
      maxAttempts: params.maxAttempts,
      passScore: params.passScore ?? 0,
      allowResubmission: params.allowResubmission,
      worksheetFields: params.worksheetFields ?? [],
      quizQuestions: params.quizQuestions ?? [],
      isPublished: params.isPublished,
      contentVersion: 1,
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'activity_created',
      entityType: 'learning_activity',
      entityId: activityId,
      summary: `Created ${params.activityType} "${params.title}" in cohort ${params.cohortId}.`,
    });
    return activityId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function toggleActivityPublish(params: {
  cohortId: string;
  activityId: string;
  isPublished: boolean;
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const path = `cohorts/${params.cohortId}/activities/${params.activityId}`;
  try {
    await updateDoc(doc(db, path), {
      isPublished: params.isPublished,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: params.isPublished ? 'activity_published' : 'activity_unpublished',
      entityType: 'learning_activity',
      entityId: params.activityId,
      summary: `${params.isPublished ? 'Published' : 'Unpublished'} activity ${params.activityId}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Assignment Submissions & Immutable History (AT-07) ---
export async function listSubmissionsForCohort(cohortId: string): Promise<AssignmentSubmission[]> {
  try {
    const q = query(
      collection(db, 'submissions'),
      where('cohortId', '==', cohortId),
      limit(150),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AssignmentSubmission, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'submissions');
  }
}

export async function listMySubmissions(userId: string, cohortId: string): Promise<AssignmentSubmission[]> {
  try {
    const q = query(
      collection(db, 'submissions'),
      where('userId', '==', userId),
      where('cohortId', '==', cohortId),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AssignmentSubmission, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'submissions');
  }
}

export async function listSubmissionHistory(submissionId: string): Promise<SubmissionHistoryEntry[]> {
  const path = `submissions/${submissionId}/history`;
  try {
    const q = query(collection(db, path), orderBy('attemptNumber', 'desc'), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubmissionHistoryEntry, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveStudentSubmission(params: {
  cohortId: string;
  activityId: string;
  weekId: string;
  userId: string;
  studentName: string;
  textResponse: string;
  artifactUrl: string;
  contentVersion: number;
  targetStatus: 'draft' | 'submitted' | 'resubmitted';
}): Promise<string> {
  const submissionId = sanitizeId(`${params.userId}_${params.activityId}`, 'sub');
  const subPath = `submissions/${submissionId}`;
  try {
    const existingSnap = await getDoc(doc(db, subPath));
    const batch = writeBatch(db);

    if (!existingSnap.exists()) {
      batch.set(doc(db, subPath), {
        cohortId: params.cohortId,
        activityId: params.activityId,
        weekId: params.weekId,
        userId: params.userId,
        studentName: params.studentName.slice(0, 120),
        status: params.targetStatus === 'resubmitted' ? 'submitted' : params.targetStatus,
        textResponse: params.textResponse.slice(0, 12000),
        artifactUrl: params.artifactUrl.trim(),
        attemptNumber: 1,
        contentVersion: params.contentVersion,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (params.targetStatus !== 'draft') {
        const histId = `att_1_${Date.now().toString(36)}`;
        batch.set(doc(db, subPath, 'history', histId), {
          submissionId,
          userId: params.userId,
          attemptNumber: 1,
          status: 'submitted',
          textResponse: params.textResponse.slice(0, 12000),
          artifactUrl: params.artifactUrl.trim(),
          contentVersion: params.contentVersion,
          createdAt: serverTimestamp(),
        });
      }
    } else {
      const existing = existingSnap.data() as AssignmentSubmission;
      const nextAttempt =
        params.targetStatus === 'resubmitted' ? existing.attemptNumber + 1 : existing.attemptNumber;
      batch.update(doc(db, subPath), {
        status: params.targetStatus,
        textResponse: params.textResponse.slice(0, 12000),
        artifactUrl: params.artifactUrl.trim(),
        attemptNumber: nextAttempt,
        contentVersion: params.contentVersion,
        updatedAt: serverTimestamp(),
      });
      if (params.targetStatus !== 'draft') {
        const histId = `att_${nextAttempt}_${Date.now().toString(36)}`;
        batch.set(doc(db, subPath, 'history', histId), {
          submissionId,
          userId: params.userId,
          attemptNumber: nextAttempt,
          status: params.targetStatus,
          textResponse: params.textResponse.slice(0, 12000),
          artifactUrl: params.artifactUrl.trim(),
          contentVersion: params.contentVersion,
          createdAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    return submissionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, subPath);
  }
}

// --- Rubric Evaluation & Explicit Mastery Decision (AT-08, AT-09) ---
export async function listEvaluationsForStudent(studentUserId: string): Promise<RubricEvaluation[]> {
  try {
    const q = query(
      collection(db, 'rubricEvaluations'),
      where('studentUserId', '==', studentUserId),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RubricEvaluation, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'rubricEvaluations');
  }
}

export async function submitRubricEvaluation(params: {
  submission: AssignmentSubmission;
  rubric: Rubric;
  criteriaScores: CriterionScoreEntry[];
  totalScore: number;
  maxScore: number;
  outcome: EvaluationOutcome;
  feedback: string;
  masteryStatus: MasteryStatus;
  assessorUid: string;
  assessorEmail: string;
}): Promise<string> {
  const evalId = genId('eval');
  const evalPath = `rubricEvaluations/${evalId}`;
  const subPath = `submissions/${params.submission.id}`;
  const competencyCode = sanitizeId(params.rubric.competencyCode, 'comp');
  const masteryId = sanitizeId(`${params.submission.userId}_${params.submission.cohortId}_${competencyCode}`, 'mas');
  const masteryPath = `masteryRecords/${masteryId}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, evalPath), {
      submissionId: params.submission.id,
      cohortId: params.submission.cohortId,
      activityId: params.submission.activityId,
      rubricId: params.rubric.id,
      studentUserId: params.submission.userId,
      assessorId: params.assessorUid,
      totalScore: params.totalScore,
      maxScore: params.maxScore,
      criteriaScores: params.criteriaScores,
      outcome: params.outcome,
      feedback: params.feedback.slice(0, 4000),
      competencyCode,
      masteryStatus: params.masteryStatus,
      createdAt: serverTimestamp(),
    });

    batch.update(doc(db, subPath), {
      status: params.outcome,
      assessorId: params.assessorUid,
      feedbackSummary: params.feedback.slice(0, 4000),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, masteryPath), {
      userId: params.submission.userId,
      cohortId: params.submission.cohortId,
      competencyCode,
      status: params.masteryStatus,
      evidenceNote: `Evaluated via rubric "${params.rubric.title}" (${params.totalScore}/${params.maxScore}). Outcome: ${params.outcome}.`,
      assessedBy: params.assessorUid,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    await recordAuditLog({
      actorUid: params.assessorUid,
      actorEmail: params.assessorEmail,
      action: 'rubric_evaluated',
      entityType: 'rubric_evaluation',
      entityId: evalId,
      summary: `Evaluated ${params.submission.studentName} (${params.totalScore}/${params.maxScore}), outcome ${params.outcome}, mastery ${params.masteryStatus}.`,
    });

    return evalId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, evalPath);
  }
}

export async function markSubmissionUnderReview(params: {
  submissionId: string;
  assessorUid: string;
}): Promise<void> {
  const path = `submissions/${params.submissionId}`;
  try {
    await updateDoc(doc(db, path), {
      status: SubmissionStatus.UNDER_REVIEW,
      assessorId: params.assessorUid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reviewSubmissionByAssessor(params: {
  submissionId: string;
  status: SubmissionStatus;
  feedbackSummary: string;
  assessorUid: string;
}): Promise<void> {
  const path = `submissions/${params.submissionId}`;
  try {
    await updateDoc(doc(db, path), {
      status: params.status,
      assessorId: params.assessorUid,
      feedbackSummary: params.feedbackSummary.trim().slice(0, 1500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Interactive Worksheets ---
export async function listMyWorksheetResponses(
  userId: string,
  cohortId: string,
): Promise<WorksheetResponse[]> {
  try {
    const q = query(
      collection(db, 'worksheetResponses'),
      where('userId', '==', userId),
      where('cohortId', '==', cohortId),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorksheetResponse, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'worksheetResponses');
  }
}

export async function saveWorksheetResponse(params: {
  cohortId: string;
  activityId: string;
  weekId: string;
  userId: string;
  status: 'draft' | 'submitted';
  answers: Record<string, string | boolean | number>;
  contentVersion: number;
}): Promise<string> {
  const responseId = sanitizeId(`${params.userId}_${params.activityId}`, 'ws');
  const path = `worksheetResponses/${responseId}`;
  try {
    const existing = await getDoc(doc(db, path));
    if (existing.exists()) {
      await updateDoc(doc(db, path), {
        status: params.status,
        answers: params.answers,
        contentVersion: params.contentVersion,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        cohortId: params.cohortId,
        activityId: params.activityId,
        weekId: params.weekId,
        userId: params.userId,
        status: params.status,
        answers: params.answers,
        contentVersion: params.contentVersion,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return responseId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Quiz Attempts (Immutable; separate from mastery) ---
export async function listMyQuizAttempts(userId: string, cohortId: string): Promise<QuizAttempt[]> {
  try {
    const q = query(
      collection(db, 'quizAttempts'),
      where('userId', '==', userId),
      where('cohortId', '==', cohortId),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<QuizAttempt, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'quizAttempts');
  }
}

export async function submitQuizAttempt(params: {
  activity: LearningActivity;
  userId: string;
  attemptNumber: number;
  answers: Record<string, string>;
}): Promise<{ attemptId: string; autoScore: number; maxScore: number; passed: boolean; requiresManualReview: boolean }> {
  const result = scoreQuizAttempt(
    params.activity.quizQuestions ?? [],
    params.answers,
    params.activity.passScore ?? 1,
  );
  const attemptId = genId('qa');
  const path = `quizAttempts/${attemptId}`;
  try {
    await setDoc(doc(db, path), {
      cohortId: params.activity.cohortId,
      activityId: params.activity.id,
      weekId: params.activity.weekId,
      userId: params.userId,
      attemptNumber: params.attemptNumber,
      answers: params.answers,
      autoScore: result.autoScore,
      maxScore: Math.max(1, result.maxScore),
      passed: result.passed,
      requiresManualReview: result.requiresManualReview,
      contentVersion: params.activity.contentVersion,
      createdAt: serverTimestamp(),
    });
    return { attemptId, ...result };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
