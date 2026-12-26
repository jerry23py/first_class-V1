import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  academicProfileInputSchema,
  courseAssessmentInputSchema,
  courseInputSchema,
  missionInputSchema,
  semesterInputSchema,
  studySessionStartSchema,
} from '../domain/academicEngine.ts';
import { db, handleFirestoreError } from '../lib/firebase.ts';
import {
  OperationType,
  type AcademicCourse,
  type AcademicMission,
  type AcademicSemester,
  type CourseAssessment,
  type CourseTopic,
  type GoalHistoryEntry,
  type ParsedCourseDraft,
  type SemesterStatus,
  type StudentAcademicProfile,
  type StudySession,
} from '../types/domain.ts';

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export async function getAcademicProfile(userId: string): Promise<StudentAcademicProfile | null> {
  const path = `users/${userId}/academicProfile/current`;
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) return null;
    return snap.data() as StudentAcademicProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveAcademicProfileAndGoal(params: {
  userId: string;
  input: unknown;
  existingProfile: StudentAcademicProfile | null;
  originalGoalTarget?: number | null;
}): Promise<void> {
  const parsed = academicProfileInputSchema.parse(params.input);
  const profilePath = `users/${params.userId}/academicProfile/current`;

  try {
    const batch = writeBatch(db);
    // Preserve the original baseline ID once set (never allow profile edits to overwrite it)
    const preservedBaselineId =
      params.existingProfile?.originalBaselineId?.trim() || parsed.originalBaselineId?.trim() || '';

    const payload: Record<string, unknown> = {
      userId: params.userId,
      institution: parsed.institution,
      faculty: parsed.faculty ?? '',
      department: parsed.department,
      level: parsed.level,
      programmeName: parsed.programmeName,
      academicInterests: parsed.academicInterests ?? [],
      cgpaScale: parsed.cgpaScale,
      currentCgpa: parsed.currentCgpa ?? null,
      targetCgpa: parsed.targetCgpa ?? null,
      cgpaSource: params.existingProfile?.cgpaSource ?? 'self_reported',
      studyHabits: parsed.studyHabits ?? '',
      preferredStudyTime: parsed.preferredStudyTime ?? 'flexible',
      learningPreference: parsed.learningPreference ?? 'mixed',
      confidenceLevel: parsed.confidenceLevel ?? null,
      primaryChallenge: parsed.primaryChallenge ?? '',
      academicChallenges: parsed.academicChallenges ?? params.existingProfile?.academicChallenges ?? [],
      supportNeeds: parsed.supportNeeds ?? params.existingProfile?.supportNeeds ?? [],
      goalTitle: parsed.goalTitle ?? '',
      goalType: parsed.goalType ?? 'numeric',
      goalDirection: parsed.goalDirection ?? 'increasing',
      goalUnit: parsed.goalUnit ?? '',
      goalBaseline: parsed.goalBaseline ?? null,
      goalCurrent: parsed.goalCurrent ?? null,
      goalTarget: parsed.goalTarget ?? null,
      goalCompletedMilestones: parsed.goalCompletedMilestones ?? null,
      goalTotalMilestones: parsed.goalTotalMilestones ?? null,
      goalUpdatedReason: parsed.goalUpdatedReason ?? '',
      onboardingCompleted: parsed.onboardingCompleted,
      onboardingStep: parsed.onboardingStep ?? params.existingProfile?.onboardingStep ?? null,
      onboardingStartedAt:
        parsed.onboardingStartedAt ??
        params.existingProfile?.onboardingStartedAt ??
        new Date().toISOString(),
      onboardingCompletedAt:
        parsed.onboardingCompletedAt ??
        params.existingProfile?.onboardingCompletedAt ??
        (parsed.onboardingCompleted ? new Date().toISOString() : ''),
      originalBaselineId: preservedBaselineId,
      academicTarget: parsed.academicTarget ?? params.existingProfile?.academicTarget ?? '',
      createdAt: params.existingProfile?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    batch.set(doc(db, profilePath), payload);

    // Record immutable history snapshot ONLY when a goal title is configured and values actually changed
    const nextGoalTitle = (parsed.goalTitle ?? '').trim();
    const prevGoalTitle = (params.existingProfile?.goalTitle ?? '').trim();
    const goalChanged =
      Boolean(nextGoalTitle) &&
      (prevGoalTitle !== nextGoalTitle ||
        (params.existingProfile?.goalType ?? 'numeric') !== (parsed.goalType ?? 'numeric') ||
        (params.existingProfile?.goalDirection ?? 'increasing') !== (parsed.goalDirection ?? 'increasing') ||
        (params.existingProfile?.goalUnit ?? '') !== (parsed.goalUnit ?? '') ||
        (params.existingProfile?.goalBaseline ?? null) !== (parsed.goalBaseline ?? null) ||
        (params.existingProfile?.goalCurrent ?? null) !== (parsed.goalCurrent ?? null) ||
        (params.existingProfile?.goalTarget ?? null) !== (parsed.goalTarget ?? null) ||
        (params.existingProfile?.goalCompletedMilestones ?? null) !== (parsed.goalCompletedMilestones ?? null) ||
        (params.existingProfile?.goalTotalMilestones ?? null) !== (parsed.goalTotalMilestones ?? null));

    if (goalChanged && nextGoalTitle) {
      const historyId = generateId('gh');
      const previousTarget = params.existingProfile?.goalTarget ?? null;
      const originalTarget =
        params.originalGoalTarget !== undefined
          ? params.originalGoalTarget
          : previousTarget !== null
            ? previousTarget
            : (parsed.goalTarget ?? null);

      batch.set(doc(db, `users/${params.userId}/goalHistory/${historyId}`), {
        userId: params.userId,
        goalTitle: nextGoalTitle,
        previousTitle: prevGoalTitle,
        goalType: parsed.goalType ?? 'numeric',
        goalDirection: parsed.goalDirection ?? 'increasing',
        goalUnit: parsed.goalUnit ?? '',
        goalBaseline: parsed.goalBaseline ?? null,
        goalCurrent: parsed.goalCurrent ?? null,
        goalTarget: parsed.goalTarget ?? null,
        originalTarget,
        previousTarget,
        goalCompletedMilestones: parsed.goalCompletedMilestones ?? null,
        goalTotalMilestones: parsed.goalTotalMilestones ?? null,
        effectiveDate: new Date().toISOString().slice(0, 10),
        reason:
          parsed.goalUpdatedReason?.trim() ||
          (params.existingProfile ? 'Goal updated' : 'Initial onboarding goal'),
        recordedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
}

export async function listGoalHistory(userId: string): Promise<GoalHistoryEntry[]> {
  const path = `users/${userId}/goalHistory`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<GoalHistoryEntry, 'id'>),
    }));
    return items.sort((a, b) => {
      const aSec = (a.recordedAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const bSec = (b.recordedAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return bSec - aSec;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listAcademicSemesters(userId: string): Promise<AcademicSemester[]> {
  const path = `users/${userId}/semesters`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(40)));
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AcademicSemester, 'id'>),
    }));
    return items.sort((a, b) => {
      if (a.status === 'active' && b.status !== 'active') return -1;
      if (b.status === 'active' && a.status !== 'active') return 1;
      return b.academicYear.localeCompare(a.academicYear) || b.label.localeCompare(a.label);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createAcademicSemester(userId: string, input: unknown): Promise<AcademicSemester> {
  const parsed = semesterInputSchema.parse(input);
  const id = generateId('sem');
  const path = `users/${userId}/semesters/${id}`;
  try {
    await setDoc(doc(db, path), {
      userId,
      label: parsed.label,
      academicYear: parsed.academicYear,
      termName: parsed.termName,
      status: parsed.status,
      startDate: parsed.startDate ?? '',
      endDate: parsed.endDate ?? '',
      academicTarget: parsed.academicTarget ?? '',
      institution: parsed.institution ?? '',
      department: parsed.department ?? '',
      level: parsed.level ?? '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      userId,
      label: parsed.label,
      academicYear: parsed.academicYear,
      termName: parsed.termName,
      status: parsed.status,
      startDate: parsed.startDate ?? '',
      endDate: parsed.endDate ?? '',
      academicTarget: parsed.academicTarget ?? '',
      institution: parsed.institution ?? '',
      department: parsed.department ?? '',
      level: parsed.level ?? '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSemesterStatus(
  userId: string,
  semesterId: string,
  status: SemesterStatus,
): Promise<void> {
  const path = `users/${userId}/semesters/${semesterId}`;
  try {
    await updateDoc(doc(db, path), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listAcademicCourses(userId: string): Promise<AcademicCourse[]> {
  const path = `users/${userId}/courses`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AcademicCourse, 'id'>),
    }));
    return items.sort((a, b) => a.code.localeCompare(b.code));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createAcademicCourse(userId: string, input: unknown): Promise<string> {
  const parsed = courseInputSchema.parse(input);
  const id = generateId('crs');
  const path = `users/${userId}/courses/${id}`;
  try {
    await setDoc(doc(db, path), {
      userId,
      semesterId: parsed.semesterId,
      code: parsed.code.toUpperCase(),
      title: parsed.title,
      creditUnits: parsed.creditUnits,
      description: parsed.description ?? '',
      lecturerOrClass: parsed.lecturerOrClass ?? '',
      topicCount: parsed.topicCount ?? 0,
      sourceImportId: parsed.sourceImportId ?? '',
      selfConfidencePct: parsed.selfConfidencePct ?? null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listCourseTopics(userId: string): Promise<CourseTopic[]> {
  const path = `users/${userId}/courseTopics`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(500)));
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CourseTopic, 'id'>),
    }));
    return items.sort((a, b) => a.courseId.localeCompare(b.courseId) || a.orderIndex - b.orderIndex);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Atomically saves reviewed courses + nested structured CourseTopic records + original pasted outline archive.
 * Respects student duplicate decisions (`create_new`, `update_existing`, `skip_existing`, `create_duplicate`).
 * Course registration is context only — never writes verifiedMasteryPct or assessment evidence.
 */
export async function commitBulkCourseImport(params: {
  userId: string;
  semesterId: string;
  drafts: ParsedCourseDraft[];
  originalText: string;
  model: string;
  warnings: string[];
}): Promise<{ createdCourses: number; updatedCourses: number; createdTopics: number; importId: string }> {
  const importId = generateId('imp');
  const path = `users/${params.userId}/courseImports/${importId}`;
  let createdCourses = 0;
  let updatedCourses = 0;
  let createdTopics = 0;

  try {
    const batch = writeBatch(db);
    if (params.originalText.trim().length > 0) {
      batch.set(doc(db, path), {
        userId: params.userId,
        semesterId: params.semesterId,
        originalText: params.originalText.slice(0, 39000),
        model: params.model.slice(0, 80),
        extractedCount: params.drafts.length,
        warnings: params.warnings.slice(0, 12),
        createdAt: serverTimestamp(),
      });
    }

    for (const draft of params.drafts) {
      const action = draft.duplicateAction ?? 'create_new';
      if (action === 'skip_existing') continue;

      const isUpdate = action === 'update_existing' && Boolean(draft.duplicateMatchCourseId);
      const courseId = isUpdate ? draft.duplicateMatchCourseId! : generateId('crs');
      const courseRef = doc(db, `users/${params.userId}/courses/${courseId}`);
      const validTopics = draft.topics.filter((t) => t.title.trim().length > 0);

      if (isUpdate) {
        batch.update(courseRef, {
          code: draft.code.trim().toUpperCase().slice(0, 24),
          title: draft.title.trim().slice(0, 160),
          creditUnits: draft.creditUnits,
          description: draft.description.trim().slice(0, 1000),
          lecturerOrClass: draft.lecturerOrClass.trim().slice(0, 160),
          topicCount: validTopics.length,
          sourceImportId: importId,
          updatedAt: serverTimestamp(),
        });
        updatedCourses += 1;
      } else {
        batch.set(courseRef, {
          userId: params.userId,
          semesterId: params.semesterId,
          code: draft.code.trim().toUpperCase().slice(0, 24),
          title: draft.title.trim().slice(0, 160),
          creditUnits: draft.creditUnits,
          description: draft.description.trim().slice(0, 1000),
          lecturerOrClass: draft.lecturerOrClass.trim().slice(0, 160),
          topicCount: validTopics.length,
          sourceImportId: importId,
          selfConfidencePct: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdCourses += 1;
      }

      validTopics.forEach((topic, idx) => {
        const topicId = generateId('top');
        const topicRef = doc(db, `users/${params.userId}/courseTopics/${topicId}`);
        batch.set(topicRef, {
          userId: params.userId,
          semesterId: params.semesterId,
          courseId,
          title: topic.title.trim().slice(0, 240),
          numbering: (topic.numbering ?? '').trim().slice(0, 40),
          subtopics: topic.subtopics.map((s) => s.trim().slice(0, 200)).filter(Boolean).slice(0, 25),
          orderIndex: idx,
          confidence: topic.confidence,
          reviewRequired: topic.reviewRequired,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdTopics += 1;
      });
    }

    await batch.commit();
    return { createdCourses, updatedCourses, createdTopics, importId };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteAcademicCourse(userId: string, courseId: string): Promise<void> {
  const path = `users/${userId}/courses/${courseId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listCourseAssessments(userId: string): Promise<CourseAssessment[]> {
  const path = `users/${userId}/courseAssessments`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(200)));
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CourseAssessment, 'id'>),
    }));
    return items.sort((a, b) => b.takenAt.localeCompare(a.takenAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCourseAssessment(userId: string, input: unknown): Promise<void> {
  const parsed = courseAssessmentInputSchema.parse(input);
  const id = generateId('asmt');
  const path = `users/${userId}/courseAssessments/${id}`;
  try {
    await setDoc(doc(db, path), {
      userId,
      semesterId: parsed.semesterId,
      courseId: parsed.courseId,
      type: parsed.type,
      title: parsed.title,
      scorePct: parsed.scorePct,
      takenAt: parsed.takenAt,
      source: 'self_reported',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCourseAssessment(userId: string, assessmentId: string): Promise<void> {
  const path = `users/${userId}/courseAssessments/${assessmentId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listStudySessions(userId: string): Promise<StudySession[]> {
  const path = `users/${userId}/studySessions`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(200)));
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StudySession, 'id'>),
    }));
    return items.sort((a, b) => b.startedAtIso.localeCompare(a.startedAtIso));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function startStudySession(userId: string, input: unknown): Promise<StudySession> {
  const parsed = studySessionStartSchema.parse(input);
  const id = generateId('ses');
  const path = `users/${userId}/studySessions/${id}`;
  const startedAtIso = new Date().toISOString();
  try {
    await setDoc(doc(db, path), {
      userId,
      semesterId: parsed.semesterId ?? '',
      courseId: parsed.courseId ?? '',
      focusLabel: parsed.focusLabel,
      status: 'active',
      startedAtIso,
      durationMinutes: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      userId,
      semesterId: parsed.semesterId ?? '',
      courseId: parsed.courseId ?? '',
      focusLabel: parsed.focusLabel,
      status: 'active',
      startedAtIso,
      durationMinutes: 0,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function finishStudySession(params: {
  userId: string;
  session: StudySession;
  status: 'completed' | 'abandoned';
}): Promise<void> {
  const path = `users/${params.userId}/studySessions/${params.session.id}`;
  const endedAtIso = new Date().toISOString();
  const elapsedMs = Math.max(0, Date.parse(endedAtIso) - Date.parse(params.session.startedAtIso));
  const durationMinutes =
    params.status === 'completed'
      ? Math.min(1440, Math.max(1, Math.round(elapsedMs / 60_000)))
      : 0;

  try {
    await updateDoc(doc(db, path), {
      status: params.status,
      endedAtIso,
      durationMinutes,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listAcademicMissions(userId: string): Promise<AcademicMission[]> {
  const path = `users/${userId}/missions`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AcademicMission, 'id'>),
    }));
    return items.sort((a, b) => {
      if (a.status === 'active' && b.status !== 'active') return -1;
      if (b.status === 'active' && a.status !== 'active') return 1;
      return b.startedAtIso.localeCompare(a.startedAtIso);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createAcademicMission(userId: string, input: unknown): Promise<void> {
  const parsed = missionInputSchema.parse(input);
  const id = generateId('msn');
  const path = `users/${userId}/missions/${id}`;
  try {
    await setDoc(doc(db, path), {
      userId,
      courseId: parsed.courseId ?? '',
      title: parsed.title,
      objective: parsed.objective,
      targetMinutes: parsed.targetMinutes,
      source: parsed.source,
      status: 'active',
      startedAtIso: new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMissionStatus(
  userId: string,
  missionId: string,
  status: 'completed' | 'abandoned',
): Promise<void> {
  const path = `users/${userId}/missions/${missionId}`;
  try {
    await updateDoc(doc(db, path), {
      status,
      completedAtIso: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
