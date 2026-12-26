import { z } from 'zod';
import {
  type AcademicCourse,
  type AcademicPriorityBand,
  type AcademicRiskBand,
  type AssessmentTrendLabel,
  type CourseAssessment,
  type GoalDirection,
  type MeasurementStatus,
  type StudentAcademicProfile,
  type StudySession,
  type StudyTrendLabel,
} from '../types/domain.ts';
import { safeIdSchema } from './engine.ts';
import {
  METRIC_FRAMEWORK_VERSION,
  classifyAcademicPerformanceBand,
  computeAcademicPerformanceV1,
  computeBurnoutRiskV1,
  computeCompetencyMasteryV1,
  computeConsistencyV1,
  computeExaminationReadinessV1,
  computeFirstClassProbabilityV1,
  computeStudyDisciplineV1,
  computeTransformationScoreV1,
  weightedScoreWithRedistribution,
  type AcademicPerformanceBand,
  type AcademicPerformanceV1Result,
  type ConsistencyV1Band,
  type MetricV1Evaluation,
  type StudyDisciplineBand,
  type TransformationBand,
} from './metricFramework.ts';

export {
  METRIC_FRAMEWORK_VERSION,
  classifyAcademicPerformanceBand,
  computeAcademicPerformanceV1,
  computeBurnoutRiskV1,
  computeCompetencyMasteryV1,
  computeConsistencyV1,
  computeExaminationReadinessV1,
  computeFirstClassProbabilityV1,
  computeStudyDisciplineV1,
  computeTransformationScoreV1,
  weightedScoreWithRedistribution,
};

/**
 * FIRST CLASS — Canonical Deterministic Academic Intelligence Engine (Handover PDF Part E §§6–14, Part F §16)
 *
 * Dependency chain:
 * Database Evidence -> Measurement -> Academic State -> Risk -> Priority -> Recommendation -> Decision Engine -> Focus
 *
 * Non-negotiable invariants:
 * - Missing data is NEVER converted to zero.
 * - No assessments != failing; no usable risk evidence != safe.
 * - Legacy weekly self-report risk (0-3 / 4-7 / 8+) stays strictly separate from points-based Academic Risk.
 * - Transformation dimensions report evidence coverage (measured / 11 * 100); overall Transformation Score weights are NOT approved.
 * - Study sessions and content views never award verified mastery.
 */

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// --- Zod Validation Schemas (synchronized with firebase-blueprint.json & firestore.rules) ---

export const academicProfileInputSchema = z.object({
  institution: z.string().trim().min(2, 'Institution is required.').max(140),
  faculty: z.string().trim().max(120).optional(),
  department: z.string().trim().min(2, 'Department is required.').max(120),
  level: z.string().trim().min(1, 'Level is required.').max(40),
  programmeName: z.string().trim().min(2, 'Programme name is required.').max(140),
  academicInterests: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  cgpaScale: z.number().min(1).max(10),
  currentCgpa: z.number().min(0).max(10).nullable().optional(),
  targetCgpa: z.number().min(0).max(10).nullable().optional(),
  studyHabits: z.string().trim().max(400).optional(),
  preferredStudyTime: z.enum(['morning', 'afternoon', 'evening', 'night', 'flexible']).optional(),
  learningPreference: z.enum(['visual', 'reading', 'practice', 'discussion', 'mixed']).optional(),
  confidenceLevel: z.number().int().min(1).max(5).nullable().optional(),
  primaryChallenge: z.string().trim().max(400).optional(),
  academicChallenges: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
  supportNeeds: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
  goalTitle: z.string().trim().max(160).optional(),
  goalType: z.enum(['numeric', 'qualitative']).optional(),
  goalDirection: z.enum(['increasing', 'decreasing']).optional(),
  goalUnit: z.string().trim().max(32).optional(),
  goalBaseline: z.number().finite().nullable().optional(),
  goalCurrent: z.number().finite().nullable().optional(),
  goalTarget: z.number().finite().nullable().optional(),
  goalCompletedMilestones: z.number().int().min(0).max(1000).nullable().optional(),
  goalTotalMilestones: z.number().int().min(1).max(1000).nullable().optional(),
  goalUpdatedReason: z.string().trim().max(300).optional(),
  onboardingCompleted: z.boolean(),
  onboardingStep: z.number().int().min(0).max(10).nullable().optional(),
  onboardingStartedAt: z.string().trim().max(40).optional(),
  onboardingCompletedAt: z.string().trim().max(40).optional(),
  originalBaselineId: z.string().trim().max(128).optional(),
  academicTarget: z.string().trim().max(300).optional(),
}).refine(
  (v) => v.currentCgpa == null || v.currentCgpa <= v.cgpaScale,
  { message: 'Current CGPA cannot exceed the selected CGPA scale.', path: ['currentCgpa'] },
).refine(
  (v) => v.targetCgpa == null || v.targetCgpa <= v.cgpaScale,
  { message: 'Target CGPA cannot exceed the selected CGPA scale.', path: ['targetCgpa'] },
);

export const semesterInputSchema = z.object({
  label: z.string().trim().min(2, 'Semester label is required.').max(100),
  academicYear: z.string().trim().min(4, 'Academic year is required.').max(20),
  termName: z.string().trim().min(2, 'Term name is required.').max(60),
  status: z.enum(['active', 'completed', 'archived']),
  startDate: z.string().regex(ISO_DATE_PATTERN, 'Use YYYY-MM-DD format.').optional().or(z.literal('')),
  endDate: z.string().regex(ISO_DATE_PATTERN, 'Use YYYY-MM-DD format.').optional().or(z.literal('')),
  academicTarget: z.string().trim().max(300).optional(),
  institution: z.string().trim().max(140).optional(),
  department: z.string().trim().max(120).optional(),
  level: z.string().trim().max(40).optional(),
});

export const courseInputSchema = z.object({
  semesterId: safeIdSchema,
  code: z.string().trim().min(2, 'Course code is required.').max(24).regex(/^[a-zA-Z0-9_\-\s]+$/, 'Use letters, numbers, spaces, hyphens or underscores.'),
  title: z.string().trim().min(2, 'Course title is required.').max(160),
  creditUnits: z.number().min(0).max(20).nullable(),
  description: z.string().trim().max(1000).optional(),
  lecturerOrClass: z.string().trim().max(160).optional(),
  topicCount: z.number().int().min(0).max(500).nullable().optional(),
  sourceImportId: z.string().trim().max(128).optional(),
  selfConfidencePct: z.number().min(0).max(100).nullable().optional(),
});

export const courseAssessmentInputSchema = z.object({
  semesterId: safeIdSchema,
  courseId: safeIdSchema,
  type: z.enum(['test', 'exam', 'assignment']),
  title: z.string().trim().min(2, 'Assessment title is required.').max(120),
  scorePct: z.number().min(0).max(100),
  takenAt: z.string().regex(ISO_DATE_PATTERN, 'Use YYYY-MM-DD format.'),
});

export const studySessionStartSchema = z.object({
  semesterId: z.string().trim().max(128).optional(),
  courseId: z.string().trim().max(128).optional(),
  focusLabel: z.string().trim().min(2, 'Focus label must be at least 2 characters.').max(160),
});

export const missionInputSchema = z.object({
  courseId: z.string().trim().max(128).optional(),
  title: z.string().trim().min(3, 'Mission title must be at least 3 characters.').max(140),
  objective: z.string().trim().min(3, 'Mission objective must be at least 3 characters.').max(400),
  targetMinutes: z.number().int().min(5).max(600),
  source: z.enum(['focus_engine', 'student_created']),
});

// --- Utility Helpers ---

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// --- §7 Academic Performance Measurements ---

export interface CourseMeasurement {
  courseId: string;
  code: string;
  title: string;
  creditUnits: number | null;
  status: MeasurementStatus;
  scorePct: number | null;
  scoreBasis: 'latest_exam' | 'average_test' | 'none';
  performanceBand?: AcademicPerformanceBand;
  performanceV1?: AcademicPerformanceV1Result;
  testCount: number;
  examCount: number;
  assignmentCount?: number;
  trend: AssessmentTrendLabel;
  trendDeltaPp: number | null;
  verifiedMasteryPct: number | null;
  selfConfidencePct: number | null;
  explanation: string;
}

export function computeAssessmentTrend(assessments: CourseAssessment[]): {
  trend: AssessmentTrendLabel;
  deltaPp: number | null;
} {
  const ordered = [...assessments]
    .filter((a) => a.type === 'test' || a.type === 'exam')
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt));

  if (ordered.length === 0) return { trend: 'No Data', deltaPp: null };
  if (ordered.length === 1) return { trend: 'Baseline', deltaPp: null };

  const previous = ordered[ordered.length - 2];
  const latest = ordered[ordered.length - 1];
  const delta = round1(latest.scorePct - previous.scorePct);
  if (delta >= 5) return { trend: 'Improving', deltaPp: delta };
  if (delta <= -5) return { trend: 'Declining', deltaPp: delta };
  return { trend: 'Steady', deltaPp: delta };
}

export function measureCourse(
  course: AcademicCourse,
  assessments: CourseAssessment[],
): CourseMeasurement {
  const courseAssessments = assessments.filter((a) => a.courseId === course.id);
  const exams = courseAssessments
    .filter((a) => a.type === 'exam')
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt));
  const tests = courseAssessments
    .filter((a) => a.type === 'test')
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt));

  const { trend, deltaPp } = computeAssessmentTrend(courseAssessments);

  let scorePct: number | null = null;
  let scoreBasis: CourseMeasurement['scoreBasis'] = 'none';
  let status: MeasurementStatus = 'NOT_MEASURED';
  let explanation = 'No exam or test scores recorded yet. Missing data is not treated as failing.';

  if (exams.length > 0) {
    scorePct = round1(clamp(exams[exams.length - 1].scorePct, 0, 100));
    scoreBasis = 'latest_exam';
    status = 'MEASURED';
    explanation = `Based on latest exam score (${scorePct}%).`;
  } else if (tests.length > 0) {
    const avg = tests.reduce((acc, t) => acc + clamp(t.scorePct, 0, 100), 0) / tests.length;
    scorePct = round1(avg);
    scoreBasis = 'average_test';
    status = tests.length >= 2 ? 'MEASURED' : 'PARTIAL_EVIDENCE';
    explanation = `Based on average of ${tests.length} test score(s) (${scorePct}%).`;
  }

  const assignments = courseAssessments
    .filter((a) => a.type === 'assignment')
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt));

  const latestExamPct = exams.length > 0 ? round1(clamp(exams[exams.length - 1].scorePct, 0, 100)) : null;
  const avgTestPct =
    tests.length > 0
      ? round1(tests.reduce((acc, t) => acc + clamp(t.scorePct, 0, 100), 0) / tests.length)
      : null;
  const avgAssignmentPct =
    assignments.length > 0
      ? round1(assignments.reduce((acc, a) => acc + clamp(a.scorePct, 0, 100), 0) / assignments.length)
      : null;

  const performanceV1 = computeAcademicPerformanceV1({
    examinationsPct: latestExamPct,
    testsAndQuizzesPct: avgTestPct,
    gradedAssignmentsPct: avgAssignmentPct,
    fallbackLatestExamPct: latestExamPct,
    fallbackAverageTestPct: avgTestPct,
  });

  return {
    courseId: course.id,
    code: course.code,
    title: course.title,
    creditUnits: course.creditUnits,
    status,
    scorePct,
    scoreBasis,
    performanceBand: classifyAcademicPerformanceBand(scorePct),
    performanceV1,
    testCount: tests.length,
    examCount: exams.length,
    assignmentCount: assignments.length,
    trend,
    trendDeltaPp: deltaPp,
    verifiedMasteryPct: course.verifiedMasteryPct ?? null,
    selfConfidencePct: course.selfConfidencePct ?? null,
    explanation,
  };
}

export interface SemesterPerformanceMeasurement {
  status: MeasurementStatus;
  scorePct: number | null;
  aggregationMethod: 'credit_weighted' | 'unweighted_fallback' | 'none';
  measuredCoursesCount: number;
  totalCoursesCount: number;
  assessmentCoveragePct: number | null;
  explanation: string;
}

export function measureSemesterPerformance(
  courseMeasurements: CourseMeasurement[],
): SemesterPerformanceMeasurement {
  const total = courseMeasurements.length;
  if (total === 0) {
    return {
      status: 'NOT_MEASURED',
      scorePct: null,
      aggregationMethod: 'none',
      measuredCoursesCount: 0,
      totalCoursesCount: 0,
      assessmentCoveragePct: null,
      explanation: 'No courses enrolled in this semester yet.',
    };
  }

  const measured = courseMeasurements.filter((c) => c.scorePct !== null);
  const coverage = round1((measured.length / total) * 100);

  if (measured.length === 0) {
    return {
      status: 'NOT_MEASURED',
      scorePct: null,
      aggregationMethod: 'none',
      measuredCoursesCount: 0,
      totalCoursesCount: total,
      assessmentCoveragePct: 0,
      explanation: `0 of ${total} course(s) have measured test or exam outcomes.`,
    };
  }

  const allHaveValidCredits = measured.every(
    (c) => typeof c.creditUnits === 'number' && Number.isFinite(c.creditUnits) && c.creditUnits > 0,
  );
  const status: MeasurementStatus = measured.length === total ? 'MEASURED' : 'PARTIAL_EVIDENCE';

  if (allHaveValidCredits) {
    const totalCredits = measured.reduce((acc, c) => acc + (c.creditUnits as number), 0);
    const weightedSum = measured.reduce(
      (acc, c) => acc + (c.scorePct as number) * (c.creditUnits as number),
      0,
    );
    const score = round1(weightedSum / totalCredits);
    return {
      status,
      scorePct: score,
      aggregationMethod: 'credit_weighted',
      measuredCoursesCount: measured.length,
      totalCoursesCount: total,
      assessmentCoveragePct: coverage,
      explanation: `Credit-weighted average across ${measured.length} of ${total} course(s) (${totalCredits} credit units).`,
    };
  }

  const unweighted = round1(
    measured.reduce((acc, c) => acc + (c.scorePct as number), 0) / measured.length,
  );
  return {
    status,
    scorePct: unweighted,
    aggregationMethod: 'unweighted_fallback',
    measuredCoursesCount: measured.length,
    totalCoursesCount: total,
    assessmentCoveragePct: coverage,
    explanation: `Unweighted fallback across ${measured.length} of ${total} course(s) because credit units are incomplete.`,
  };
}

// --- §8 Study Behaviour Measurements ---

export interface StudyBehaviourMeasurement {
  status: MeasurementStatus;
  weeklyConsistencyPct: number | null;
  studyTrend: StudyTrendLabel;
  distinctStudyDaysLast7d: number;
  completedSessionsCount: number;
  studyMinutesLast7d: number;
  studyMinutesLast30d: number;
  averageSessionMinutes: number | null;
  currentStreakDays: number;
  longestStreakDays: number;
  explanation: string;
}

export function measureStudyBehaviour(
  sessions: StudySession[],
  nowDate: Date = new Date(),
): StudyBehaviourMeasurement {
  const completed = sessions.filter((s) => s.status === 'completed' && s.durationMinutes > 0);
  if (completed.length === 0) {
    return {
      status: 'NO_ACTIVITY',
      weeklyConsistencyPct: null,
      studyTrend: 'No Activity',
      distinctStudyDaysLast7d: 0,
      completedSessionsCount: 0,
      studyMinutesLast7d: 0,
      studyMinutesLast30d: 0,
      averageSessionMinutes: null,
      currentStreakDays: 0,
      longestStreakDays: 0,
      explanation: 'No completed study sessions recorded yet. Only completed sessions count toward consistency.',
    };
  }

  const nowMs = nowDate.getTime();
  const sevenDaysAgoMs = nowMs - 7 * 86_400_000;
  const thirtyDaysAgoMs = nowMs - 30 * 86_400_000;

  const daysLast7 = new Set<string>();
  const allDays = new Set<string>();
  let minutes7 = 0;
  let minutes30 = 0;
  let totalMinutes = 0;

  for (const s of completed) {
    const startMs = Date.parse(s.startedAtIso);
    if (!Number.isFinite(startMs)) continue;
    const dayKey = utcDayKey(new Date(startMs));
    allDays.add(dayKey);
    totalMinutes += s.durationMinutes;
    if (startMs >= sevenDaysAgoMs && startMs <= nowMs + 86_400_000) {
      daysLast7.add(dayKey);
      minutes7 += s.durationMinutes;
    }
    if (startMs >= thirtyDaysAgoMs && startMs <= nowMs + 86_400_000) {
      minutes30 += s.durationMinutes;
    }
  }

  const distinct7 = daysLast7.size;
  const consistency = round1(Math.min((distinct7 / 5) * 100, 100));
  const studyTrend: StudyTrendLabel =
    distinct7 >= 5 ? 'Strong' : distinct7 >= 3 ? 'Steady' : 'Needs Attention';

  // Longest streak across all completed UTC days
  const sortedDays = [...allDays].sort();
  let longest = 0;
  let run = 0;
  let prevDayMs: number | null = null;
  for (const dayStr of sortedDays) {
    const curMs = Date.parse(`${dayStr}T00:00:00.000Z`);
    if (prevDayMs !== null && curMs - prevDayMs === 86_400_000) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longest) longest = run;
    prevDayMs = curMs;
  }

  // Current streak ending today or yesterday (UTC)
  let currentStreak = 0;
  const todayUtc = new Date(`${utcDayKey(nowDate)}T00:00:00.000Z`);
  let checkMs = todayUtc.getTime();
  if (!allDays.has(utcDayKey(new Date(checkMs)))) {
    checkMs -= 86_400_000;
  }
  while (allDays.has(utcDayKey(new Date(checkMs)))) {
    currentStreak += 1;
    checkMs -= 86_400_000;
  }

  const avgDuration = round1(totalMinutes / completed.length);

  return {
    status: 'MEASURED',
    weeklyConsistencyPct: consistency,
    studyTrend,
    distinctStudyDaysLast7d: distinct7,
    completedSessionsCount: completed.length,
    studyMinutesLast7d: Math.round(minutes7),
    studyMinutesLast30d: Math.round(minutes30),
    averageSessionMinutes: avgDuration,
    currentStreakDays: currentStreak,
    longestStreakDays: longest,
    explanation: `${distinct7} distinct study day(s) in the last 7 days (${consistency}% of 5-day target).`,
  };
}

// --- §9 Course Readiness (Presentation Metric, NOT Authoritative Priority) ---

export type WeeklyReportRiskLabel = 'safe' | 'warning' | 'danger' | 'none';

export interface CourseReadinessResult {
  status: MeasurementStatus;
  readinessPct: number | null;
  availableWeightPct: number;
  components: {
    testPerformance: number | null;
    studyInvestment: number | null;
    consistency: number | null;
    studyStreak: number | null;
    wellbeing: number | null;
  };
  explanation: string;
}

export function computeCourseReadiness(params: {
  courseScorePct: number | null;
  studyMinutesLast30d: number;
  hasStudyActivity: boolean;
  weeklyConsistencyPct: number | null;
  currentStreakDays: number;
  weeklyWellbeing: WeeklyReportRiskLabel;
}): CourseReadinessResult {
  const testPerformance = params.courseScorePct;
  const studyInvestment = params.hasStudyActivity
    ? round1(Math.min((params.studyMinutesLast30d / 600) * 100, 100))
    : null;
  const consistency = params.weeklyConsistencyPct;
  const studyStreak = params.hasStudyActivity
    ? round1(Math.min(params.currentStreakDays * 10, 100))
    : null;

  const wellbeingMap: Record<WeeklyReportRiskLabel, number> = {
    safe: 100,
    warning: 60,
    danger: 20,
    none: 70,
  };
  const wellbeing = params.weeklyWellbeing === 'none' ? null : wellbeingMap[params.weeklyWellbeing];

  const entries: Array<{ weight: number; value: number | null }> = [
    { weight: 40, value: testPerformance },
    { weight: 25, value: studyInvestment },
    { weight: 20, value: consistency },
    { weight: 10, value: studyStreak },
    { weight: 5, value: wellbeing },
  ];

  const available = entries.filter((e) => e.value !== null);
  if (available.length === 0) {
    return {
      status: 'NOT_MEASURED',
      readinessPct: null,
      availableWeightPct: 0,
      components: { testPerformance, studyInvestment, consistency, studyStreak, wellbeing },
      explanation: 'No readiness inputs available yet. Presentation metric only; not authoritative priority.',
    };
  }

  const weightSum = available.reduce((acc, e) => acc + e.weight, 0);
  const weighted = available.reduce((acc, e) => acc + (e.value as number) * e.weight, 0) / weightSum;
  const readiness = round1(clamp(weighted, 0, 100));

  return {
    status: weightSum === 100 ? 'MEASURED' : 'PARTIAL_EVIDENCE',
    readinessPct: readiness,
    availableWeightPct: weightSum,
    components: { testPerformance, studyInvestment, consistency, studyStreak, wellbeing },
    explanation: `Redistributed over ${weightSum}% available evidence weight (presentation metric only).`,
  };
}

// --- §10 Academic Risk (Points-Based; Distinct from Legacy Weekly Self-Report Risk) ---

export interface LegacyWeeklyReportRiskResult {
  score: number | null;
  band: 'SAFE' | 'WARNING' | 'DANGER' | 'NOT_MEASURED';
  note: string;
}

export function classifyLegacyWeeklyReportRisk(score: number | null | undefined): LegacyWeeklyReportRiskResult {
  if (score == null || !Number.isFinite(score)) {
    return {
      score: null,
      band: 'NOT_MEASURED',
      note: 'No legacy weekly self-report score supplied. Kept separate from points-based Academic Risk.',
    };
  }
  const s = Math.max(0, score);
  const band = s <= 3 ? 'SAFE' : s <= 7 ? 'WARNING' : 'DANGER';
  return {
    score: s,
    band,
    note: `Legacy weekly self-report band (${band}: 0–3 Safe, 4–7 Warning, 8+ Danger).`,
  };
}

export interface AcademicRiskResult {
  status: MeasurementStatus;
  points: number | null;
  band: AcademicRiskBand;
  signals: Array<{ source: string; condition: string; points: number }>;
  explanation: string;
}

export function computeAcademicRisk(params: {
  performancePct: number | null;
  weeklyConsistencyPct: number | null;
  verifiedMasteryPct: number | null;
  weeklyReportRisk: WeeklyReportRiskLabel;
}): AcademicRiskResult {
  const signals: Array<{ source: string; condition: string; points: number }> = [];
  let usableEvidenceCount = 0;

  // Performance signal (evaluated once — avoids double-counting correlated assessments)
  if (params.performancePct !== null) {
    usableEvidenceCount += 1;
    if (params.performancePct < 50) {
      signals.push({ source: 'Performance', condition: `Below 50% (${params.performancePct}%)`, points: 40 });
    } else if (params.performancePct < 70) {
      signals.push({ source: 'Performance', condition: `50%–69.9% (${params.performancePct}%)`, points: 20 });
    }
  }

  // Consistency signal
  if (params.weeklyConsistencyPct !== null) {
    usableEvidenceCount += 1;
    if (params.weeklyConsistencyPct < 60) {
      signals.push({ source: 'Consistency', condition: `Below 60% (${params.weeklyConsistencyPct}%)`, points: 25 });
    }
  }

  // Verified Mastery signal (never derived from content views or study time)
  if (params.verifiedMasteryPct !== null) {
    usableEvidenceCount += 1;
    if (params.verifiedMasteryPct < 50) {
      signals.push({ source: 'Mastery', condition: `Below 50% (${params.verifiedMasteryPct}%)`, points: 25 });
    } else if (params.verifiedMasteryPct < 70) {
      signals.push({ source: 'Mastery', condition: `50%–69.9% (${params.verifiedMasteryPct}%)`, points: 10 });
    }
  }

  // Weekly report risk signal (separate input; NOT merged with legacy numeric scale)
  if (params.weeklyReportRisk !== 'none') {
    usableEvidenceCount += 1;
    if (params.weeklyReportRisk === 'danger') {
      signals.push({ source: 'Weekly report', condition: 'Danger', points: 60 });
    } else if (params.weeklyReportRisk === 'warning') {
      signals.push({ source: 'Weekly report', condition: 'Warning', points: 30 });
    } else {
      signals.push({ source: 'Weekly report', condition: 'Safe', points: 0 });
    }
  }

  if (usableEvidenceCount === 0) {
    return {
      status: 'NOT_MEASURED',
      points: null,
      band: 'NOT_MEASURED',
      signals: [],
      explanation: 'No usable risk evidence available yet. Missing evidence does not automatically mean safe.',
    };
  }

  const rawPoints = signals.reduce((acc, s) => acc + s.points, 0);
  const points = Math.min(100, rawPoints);
  const band: AcademicRiskBand = points >= 60 ? 'DANGER' : points >= 30 ? 'WARNING' : 'SAFE';
  const cappedNote = rawPoints > 100 ? ` (raw ${rawPoints} capped at 100)` : '';

  return {
    status: usableEvidenceCount >= 2 ? 'MEASURED' : 'PARTIAL_EVIDENCE',
    points,
    band,
    signals,
    explanation: `Points-based Academic Risk: ${points} pt(s)${cappedNote} -> ${band} (0–29 SAFE, 30–59 WARNING, 60–100 DANGER).`,
  };
}

// --- §11 Academic Priority (Independent Factors; Risk Is Context Only) ---

export interface AcademicPriorityResult {
  status: MeasurementStatus;
  score: number | null;
  band: AcademicPriorityBand;
  availableWeightPct: number;
  explanation: string;
}

export function computeCoursePriority(params: {
  courseScorePct: number | null;
  verifiedMasteryPct: number | null;
  trend: AssessmentTrendLabel;
}): AcademicPriorityResult {
  const factors: Array<{ weight: number; value: number; label: string }> = [];

  if (params.courseScorePct !== null) {
    const gapScore = (Math.max(0, 70 - params.courseScorePct) / 70) * 100;
    factors.push({ weight: 60, value: gapScore, label: 'performance gap to 70%' });
  }

  if (params.verifiedMasteryPct !== null) {
    const masteryGap = clamp(100 - params.verifiedMasteryPct, 0, 100);
    factors.push({ weight: 30, value: masteryGap, label: 'mastery gap' });
  }

  if (params.trend === 'Improving' || params.trend === 'Steady' || params.trend === 'Declining') {
    factors.push({
      weight: 10,
      value: params.trend === 'Declining' ? 100 : 0,
      label: 'declining assessment trend',
    });
  }

  if (factors.length === 0) {
    return {
      status: 'NOT_MEASURED',
      score: null,
      band: 'NO_PRIORITY_EVIDENCE',
      availableWeightPct: 0,
      explanation: 'No usable course evidence yet for priority scoring.',
    };
  }

  const weightSum = factors.reduce((acc, f) => acc + f.weight, 0);
  const rawScore = factors.reduce((acc, f) => acc + f.value * f.weight, 0) / weightSum;
  const score = round1(clamp(rawScore, 0, 100));
  const band: AcademicPriorityBand =
    score >= 70 ? 'URGENT' : score >= 40 ? 'ACTIONABLE' : 'NORMAL';

  return {
    status: weightSum === 100 ? 'MEASURED' : 'PARTIAL_EVIDENCE',
    score,
    band,
    availableWeightPct: weightSum,
    explanation: `Priority ${score}/100 (${band}) across ${factors.map((f) => f.label).join(', ')}. Risk remains contextual.`,
  };
}

// --- §14 Baseline-Aware Goal Progress ---

export interface GoalProgressResult {
  status: MeasurementStatus;
  progressPct: number | null;
  goalTitle: string;
  direction: GoalDirection;
  explanation: string;
}

export function computeGoalProgress(
  profile: Partial<StudentAcademicProfile> | null,
): GoalProgressResult {
  if (!profile || !profile.goalTitle?.trim()) {
    return {
      status: 'NOT_MEASURED',
      progressPct: null,
      goalTitle: 'No onboarding goal set',
      direction: 'increasing',
      explanation: 'Set your academic goal during onboarding to track baseline-aware progress.',
    };
  }

  const direction: GoalDirection = profile.goalDirection ?? 'increasing';
  if (profile.goalType === 'qualitative') {
    const total = profile.goalTotalMilestones;
    const done = profile.goalCompletedMilestones;
    if (total == null || !Number.isFinite(total) || total <= 0 || done == null || !Number.isFinite(done)) {
      return {
        status: 'INSUFFICIENT_EVIDENCE',
        progressPct: null,
        goalTitle: profile.goalTitle,
        direction,
        explanation: 'Add completed and total milestones to compute qualitative goal progress.',
      };
    }
    const pct = round1(clamp((done / total) * 100, 0, 100));
    return {
      status: 'MEASURED',
      progressPct: pct,
      goalTitle: profile.goalTitle,
      direction,
      explanation: `${done} of ${total} configured milestone(s) completed.`,
    };
  }

  const baseline = profile.goalBaseline;
  const current = profile.goalCurrent;
  const target = profile.goalTarget;

  if (
    baseline == null || !Number.isFinite(baseline) ||
    current == null || !Number.isFinite(current) ||
    target == null || !Number.isFinite(target)
  ) {
    return {
      status: 'INSUFFICIENT_EVIDENCE',
      progressPct: null,
      goalTitle: profile.goalTitle,
      direction,
      explanation: 'Baseline, current, and target numeric values are all required for baseline-aware progress.',
    };
  }

  if (baseline === target) {
    return {
      status: 'INSUFFICIENT_EVIDENCE',
      progressPct: null,
      goalTitle: profile.goalTitle,
      direction,
      explanation: 'Baseline equals target — update your target value to measure progress meaningfully.',
    };
  }

  if (direction === 'increasing' && target < baseline) {
    return {
      status: 'INSUFFICIENT_EVIDENCE',
      progressPct: null,
      goalTitle: profile.goalTitle,
      direction,
      explanation: 'Target must be greater than baseline for an increasing goal.',
    };
  }

  if (direction === 'decreasing' && target > baseline) {
    return {
      status: 'INSUFFICIENT_EVIDENCE',
      progressPct: null,
      goalTitle: profile.goalTitle,
      direction,
      explanation: 'Target must be less than baseline for a decreasing goal.',
    };
  }

  const raw =
    direction === 'increasing'
      ? ((current - baseline) / (target - baseline)) * 100
      : ((baseline - current) / (baseline - target)) * 100;
  const pct = round1(clamp(raw, 0, 100));
  const unitSuffix = profile.goalUnit ? ` ${profile.goalUnit}` : '';

  return {
    status: 'MEASURED',
    progressPct: pct,
    goalTitle: profile.goalTitle,
    direction,
    explanation: `Baseline ${baseline}${unitSuffix} → Current ${current}${unitSuffix} → Target ${target}${unitSuffix}.`,
  };
}

// --- §13 Transformation Dimensions (11 Dimensions; NO Fabricated Composite Score!) ---

export interface TransformationDimensionEntry {
  key: string;
  label: string;
  status: MeasurementStatus;
  valueLabel: string;
  note: string;
}

export interface TransformationCoverageResult {
  dimensions: TransformationDimensionEntry[];
  measuredCount: number;
  totalDimensions: 11;
  evidenceCoveragePct: number;
  overallScoreStatus: 'NOT_APPROVED';
  disclosure: string;
}

export function computeTransformationDimensions(params: {
  study: StudyBehaviourMeasurement;
  semester: SemesterPerformanceMeasurement;
  goal: GoalProgressResult;
  verifiedMasteryAvgPct: number | null;
  attendanceRecordedCount: number;
  confidenceLevel?: number | null;
  courseReadinessAvgPct: number | null;
  openInterventionsCount: number;
  resolvedInterventionsCount: number;
}): TransformationCoverageResult {
  const dimensions: TransformationDimensionEntry[] = [
    {
      key: 'consistency',
      label: 'Consistency',
      status: params.study.weeklyConsistencyPct !== null ? 'MEASURED' : 'NO_ACTIVITY',
      valueLabel: params.study.weeklyConsistencyPct !== null ? `${params.study.weeklyConsistencyPct}%` : 'No activity',
      note: 'Weekly distinct completed study days / 5 target.',
    },
    {
      key: 'mastery_development',
      label: 'Mastery development',
      status: params.verifiedMasteryAvgPct !== null ? 'MEASURED' : 'NOT_MEASURED',
      valueLabel: params.verifiedMasteryAvgPct !== null ? `${params.verifiedMasteryAvgPct}%` : 'Not assessed',
      note: 'Strictly assessor-verified rubric evaluations.',
    },
    {
      key: 'study_discipline',
      label: 'Study discipline',
      status: params.study.completedSessionsCount > 0 ? 'PARTIAL_EVIDENCE' : 'NO_ACTIVITY',
      valueLabel: params.study.completedSessionsCount > 0 ? `${params.study.currentStreakDays}d streak` : 'No activity',
      note: 'Derived from completed study-session streaks.',
    },
    {
      key: 'attendance',
      label: 'Attendance',
      status: params.attendanceRecordedCount > 0 ? 'MEASURED' : 'NOT_MEASURED',
      valueLabel: params.attendanceRecordedCount > 0 ? `${params.attendanceRecordedCount} recorded` : 'Not measured',
      note: 'Recorded FIRST CLASS LIVE attendance.',
    },
    {
      key: 'goal_execution',
      label: 'Goal execution',
      status: params.goal.status,
      valueLabel: params.goal.progressPct !== null ? `${params.goal.progressPct}%` : 'Not measured',
      note: 'Baseline-aware onboarding goal progress.',
    },
    {
      key: 'intervention_response',
      label: 'Intervention response',
      status:
        params.openInterventionsCount + params.resolvedInterventionsCount > 0
          ? 'PARTIAL_EVIDENCE'
          : 'NOT_MEASURED',
      valueLabel:
        params.openInterventionsCount + params.resolvedInterventionsCount > 0
          ? `${params.resolvedInterventionsCount} resolved / ${params.openInterventionsCount} open`
          : 'Not measured',
      note: 'Human-reviewed intervention outcome tracking.',
    },
    {
      key: 'learning_efficiency',
      label: 'Learning efficiency',
      status: 'NOT_MEASURED',
      valueLabel: 'Not yet available',
      note: 'Awaiting approved formula linking study time to verified mastery.',
    },
    {
      key: 'academic_growth',
      label: 'Academic growth',
      status: params.semester.status === 'MEASURED' ? 'PARTIAL_EVIDENCE' : 'NOT_MEASURED',
      valueLabel: params.semester.scorePct !== null ? `${params.semester.scorePct}%` : 'Not measured',
      note: 'Multi-semester growth trajectory requires archived baseline.',
    },
    {
      key: 'academic_confidence',
      label: 'Academic confidence',
      status: params.confidenceLevel != null ? 'MEASURED' : 'NOT_MEASURED',
      valueLabel: params.confidenceLevel != null ? `${params.confidenceLevel}/5 (self-reported)` : 'Not measured',
      note: 'Self-reported onboarding confidence rating.',
    },
    {
      key: 'examination_readiness',
      label: 'Examination readiness',
      status: params.courseReadinessAvgPct !== null ? 'PARTIAL_EVIDENCE' : 'NOT_MEASURED',
      valueLabel: params.courseReadinessAvgPct !== null ? `${params.courseReadinessAvgPct}%` : 'Not measured',
      note: 'Evidence-weighted readiness presentation metric.',
    },
    {
      key: 'burnout_risk',
      label: 'Burnout risk',
      status: 'NOT_MEASURED',
      valueLabel: 'Insufficient evidence',
      note: 'Awaiting validated workload/wellbeing threshold instrument.',
    },
  ];

  const measuredCount = dimensions.filter((d) => d.status === 'MEASURED').length;
  const coverage = round1((measuredCount / 11) * 100);

  return {
    dimensions,
    measuredCount,
    totalDimensions: 11,
    evidenceCoveragePct: coverage,
    overallScoreStatus: 'NOT_APPROVED',
    disclosure: `Evidence coverage: ${measuredCount}/11 dimensions fully measured (${coverage}%). Overall Transformation Score weights are not approved and intentionally omitted.`,
  };
}

// --- §16 Canonical Academic State -> Recommendations -> Decision Engine -> Today's Focus ---

export interface CourseIntelligence {
  measurement: CourseMeasurement;
  readiness: CourseReadinessResult;
  priority: AcademicPriorityResult;
}

export interface DeterministicRecommendation {
  id: string;
  severity: 'urgent' | 'actionable' | 'normal';
  category: 'onboarding' | 'course' | 'study' | 'goal' | 'assessment';
  title: string;
  action: string;
  evidenceNote: string;
}

export interface AcademicStateSnapshot {
  metricFrameworkVersion?: string;
  cgpa: {
    current: number | null;
    target: number | null;
    gap: number | null;
    scale: number;
    source: StudentAcademicProfile['cgpaSource'];
    status: MeasurementStatus;
  };
  semester: SemesterPerformanceMeasurement;
  academicPerformanceV1?: AcademicPerformanceV1Result;
  study: StudyBehaviourMeasurement;
  consistencyV1?: MetricV1Evaluation<ConsistencyV1Band> & { measurementPeriod: string };
  studyDisciplineV1?: MetricV1Evaluation<StudyDisciplineBand>;
  risk: AcademicRiskResult;
  goal: GoalProgressResult;
  courses: CourseIntelligence[];
  topPriorityCourse: CourseIntelligence | null;
  transformation: TransformationCoverageResult;
  transformationProvisionalV1?: MetricV1Evaluation<TransformationBand> & { causalClaimAllowed: false };
  recommendations: DeterministicRecommendation[];
  todaysFocus: {
    headline: string;
    nextBestAction: string;
    rationale: string;
  };
}

export function buildAcademicState(params: {
  profile: StudentAcademicProfile | null;
  courses: AcademicCourse[];
  assessments: CourseAssessment[];
  sessions: StudySession[];
  weeklyReportRisk?: WeeklyReportRiskLabel;
  attendanceRecordedCount?: number;
  openInterventionsCount?: number;
  resolvedInterventionsCount?: number;
  nowDate?: Date;
}): AcademicStateSnapshot {
  const nowDate = params.nowDate ?? new Date();
  const weeklyRisk: WeeklyReportRiskLabel = params.weeklyReportRisk ?? 'none';

  // 1. Measurements
  const courseMeasurements = params.courses.map((c) => measureCourse(c, params.assessments));
  const semester = measureSemesterPerformance(courseMeasurements);
  const study = measureStudyBehaviour(params.sessions, nowDate);
  const goal = computeGoalProgress(params.profile);

  // Compute CGPA gap
  const scale = params.profile?.cgpaScale ?? 5;
  const currentCgpa = params.profile?.currentCgpa ?? null;
  const targetCgpa = params.profile?.targetCgpa ?? null;
  const cgpaGap =
    currentCgpa !== null && targetCgpa !== null ? round1(targetCgpa - currentCgpa) : null;

  // Per-course readiness & priority
  const courses: CourseIntelligence[] = courseMeasurements.map((m) => {
    const courseSessions30d = params.sessions
      .filter((s) => s.courseId === m.courseId && s.status === 'completed' && s.durationMinutes > 0)
      .reduce((acc, s) => acc + s.durationMinutes, 0);
    const hasCourseStudy = courseSessions30d > 0 || study.completedSessionsCount > 0;
    const effectiveMinutes30d = courseSessions30d > 0 ? courseSessions30d : study.studyMinutesLast30d;

    const readiness = computeCourseReadiness({
      courseScorePct: m.scorePct,
      studyMinutesLast30d: effectiveMinutes30d,
      hasStudyActivity: hasCourseStudy,
      weeklyConsistencyPct: study.weeklyConsistencyPct,
      currentStreakDays: study.currentStreakDays,
      weeklyWellbeing: weeklyRisk,
    });

    const priority = computeCoursePriority({
      courseScorePct: m.scorePct,
      verifiedMasteryPct: m.verifiedMasteryPct,
      trend: m.trend,
    });

    return { measurement: m, readiness, priority };
  });

  // Sort courses by priority descending (nulls last)
  const rankedCourses = [...courses].sort(
    (a, b) => (b.priority.score ?? -1) - (a.priority.score ?? -1),
  );
  const topPriorityCourse =
    rankedCourses.find((c) => c.priority.score !== null) ?? null;

  // Verified mastery average across courses that actually have verified mastery
  const masteryValues = courseMeasurements
    .map((m) => m.verifiedMasteryPct)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const verifiedMasteryAvgPct =
    masteryValues.length > 0
      ? round1(masteryValues.reduce((a, b) => a + b, 0) / masteryValues.length)
      : null;

  const readinessValues = courses
    .map((c) => c.readiness.readinessPct)
    .filter((v): v is number => v !== null);
  const courseReadinessAvgPct =
    readinessValues.length > 0
      ? round1(readinessValues.reduce((a, b) => a + b, 0) / readinessValues.length)
      : null;

  // 2. Academic Risk (points-based)
  const risk = computeAcademicRisk({
    performancePct: semester.scorePct,
    weeklyConsistencyPct: study.weeklyConsistencyPct,
    verifiedMasteryPct: verifiedMasteryAvgPct,
    weeklyReportRisk: weeklyRisk,
  });

  // 3. 11 Transformation Dimensions Coverage (no fabricated composite score)
  const transformation = computeTransformationDimensions({
    study,
    semester,
    goal,
    verifiedMasteryAvgPct,
    attendanceRecordedCount: params.attendanceRecordedCount ?? 0,
    confidenceLevel: params.profile?.confidenceLevel ?? null,
    courseReadinessAvgPct,
    openInterventionsCount: params.openInterventionsCount ?? 0,
    resolvedInterventionsCount: params.resolvedInterventionsCount ?? 0,
  });

  // 4. Deterministic Recommendations
  const recommendations: DeterministicRecommendation[] = [];

  if (!params.profile || !params.profile.onboardingCompleted) {
    recommendations.push({
      id: 'rec_onboarding',
      severity: 'actionable',
      category: 'onboarding',
      title: 'Complete your academic profile and goal',
      action: 'Record your institution, CGPA target, and baseline goal so progress can be tracked honestly.',
      evidenceNote: 'Onboarding profile is incomplete.',
    });
  }

  if (params.courses.length === 0) {
    recommendations.push({
      id: 'rec_courses',
      severity: 'actionable',
      category: 'assessment',
      title: 'Add your active semester courses',
      action: 'Create your current semester and add each course with its credit units.',
      evidenceNote: '0 courses recorded in active semester.',
    });
  } else if (semester.measuredCoursesCount === 0) {
    recommendations.push({
      id: 'rec_assessments',
      severity: 'normal',
      category: 'assessment',
      title: 'Log your first test or exam score',
      action: 'Add completed test or exam scores so course performance, trends, and priorities can compute.',
      evidenceNote: `${params.courses.length} course(s) registered with 0 measured outcomes.`,
    });
  }

  if (topPriorityCourse && topPriorityCourse.priority.score !== null) {
    const band = topPriorityCourse.priority.band;
    recommendations.push({
      id: `rec_course_${topPriorityCourse.measurement.courseId}`,
      severity: band === 'URGENT' ? 'urgent' : band === 'ACTIONABLE' ? 'actionable' : 'normal',
      category: 'course',
      title: `Prioritise ${topPriorityCourse.measurement.code}: ${topPriorityCourse.measurement.title}`,
      action:
        topPriorityCourse.measurement.trend === 'Declining'
          ? 'Review recent errors from the declining assessment and schedule a focused study session.'
          : 'Run a focused retrieval session targeting the largest gap below 70%.',
      evidenceNote: topPriorityCourse.priority.explanation,
    });
  }

  if (study.completedSessionsCount === 0 || (study.weeklyConsistencyPct !== null && study.weeklyConsistencyPct < 60)) {
    recommendations.push({
      id: 'rec_study_consistency',
      severity: study.weeklyConsistencyPct !== null && study.weeklyConsistencyPct < 40 ? 'urgent' : 'actionable',
      category: 'study',
      title: 'Build your 5-day weekly study cadence',
      action: 'Start and complete at least one timed study session today to advance your weekly consistency.',
      evidenceNote: study.explanation,
    });
  }

  if (goal.status === 'INSUFFICIENT_EVIDENCE') {
    recommendations.push({
      id: 'rec_goal_baseline',
      severity: 'normal',
      category: 'goal',
      title: 'Complete your goal baseline values',
      action: 'Ensure baseline, current, and target values are filled in so progress is not distorted.',
      evidenceNote: goal.explanation,
    });
  }

  // Sort recommendations urgent -> actionable -> normal
  const severityOrder = { urgent: 0, actionable: 1, normal: 2 };
  recommendations.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  // 5. Decision Engine -> Today's Academic Focus
  const primary = recommendations[0];
  const todaysFocus = primary
    ? {
        headline: primary.title,
        nextBestAction: primary.action,
        rationale: primary.evidenceNote,
      }
    : {
        headline: 'Maintain steady academic momentum',
        nextBestAction: 'Complete one focused study session and review your upcoming assessment dates.',
        rationale: 'No urgent performance, consistency, or evidence gaps detected right now.',
      };

  // Official Metric Framework v1.0 additive composite snapshots
  const consistencyV1 = computeConsistencyV1({
    distinctStudyDaysInWeek: study.completedSessionsCount > 0 ? study.distinctStudyDaysLast7d : 0,
    currentStreakDays: study.completedSessionsCount > 0 ? study.currentStreakDays : null,
    hasAnyRecordedActivity: study.completedSessionsCount > 0,
  });

  const studyDisciplineV1 = computeStudyDisciplineV1({});

  const academicPerformanceV1 = computeAcademicPerformanceV1({
    officialOutcomePct: semester.status === 'MEASURED' ? semester.scorePct : null,
    fallbackLatestExamPct: semester.scorePct,
  });

  const transformationProvisionalV1 = computeTransformationScoreV1({
    academicGrowthPct: semester.status === 'MEASURED' ? semester.scorePct : null,
    masteryDevelopmentPct: verifiedMasteryAvgPct,
    consistencyPct: consistencyV1.score,
    studyDisciplinePct: studyDisciplineV1.score,
    goalExecutionPct: goal.progressPct,
    interventionResponsePct: null,
  });

  return {
    metricFrameworkVersion: METRIC_FRAMEWORK_VERSION,
    cgpa: {
      current: currentCgpa,
      target: targetCgpa,
      gap: cgpaGap,
      scale,
      source: params.profile?.cgpaSource ?? 'self_reported',
      status: currentCgpa !== null ? 'MEASURED' : 'NOT_MEASURED',
    },
    semester,
    academicPerformanceV1,
    study,
    consistencyV1,
    studyDisciplineV1,
    risk,
    goal,
    courses: rankedCourses,
    topPriorityCourse,
    transformation,
    transformationProvisionalV1,
    recommendations,
    todaysFocus,
  };
}

export interface DiagnosticDomainDelta {
  key: keyof import('../types/domain.ts').DiagnosticResponseMap;
  label: string;
  original: number | null;
  latest: number | null;
  delta: number | null;
}

export interface DiagnosticComparisonResult {
  original: import('../types/domain.ts').AcademicDiagnostic | null;
  latest: import('../types/domain.ts').AcademicDiagnostic | null;
  hasMultipleSnapshots: boolean;
  domains: DiagnosticDomainDelta[];
}

const DIAGNOSTIC_DOMAIN_LABELS: Array<{
  key: keyof import('../types/domain.ts').DiagnosticResponseMap;
  label: string;
}> = [
  { key: 'performance_readiness', label: 'Performance readiness' },
  { key: 'study_discipline', label: 'Study discipline' },
  { key: 'consistency', label: 'Study consistency' },
  { key: 'time_management', label: 'Time management' },
  { key: 'exam_preparation', label: 'Exam preparation' },
  { key: 'academic_confidence', label: 'Academic confidence' },
  { key: 'goal_alignment', label: 'Goal alignment' },
];

function diagnosticSortSeconds(d: import('../types/domain.ts').AcademicDiagnostic): number {
  const raw = d.createdAt;
  if (!raw) return 0;
  if (typeof raw === 'object' && 'seconds' in raw && typeof raw.seconds === 'number') {
    return raw.seconds;
  }
  if (raw instanceof Date) return Math.floor(raw.getTime() / 1000);
  if (typeof raw === 'string') return Math.floor(Date.parse(raw) / 1000) || 0;
  return 0;
}

/**
 * Separates the student's immutable original baseline (earliest record or matching originalBaselineId)
 * from the latest dated diagnostic snapshot and computes honest domain-level changes.
 * Never fabricates composite scores or fills missing domains with zero.
 */
export function compareDiagnosticSnapshots(
  diagnostics: import('../types/domain.ts').AcademicDiagnostic[],
  originalBaselineId?: string | null,
): DiagnosticComparisonResult {
  if (diagnostics.length === 0) {
    return {
      original: null,
      latest: null,
      hasMultipleSnapshots: false,
      domains: DIAGNOSTIC_DOMAIN_LABELS.map((d) => ({
        key: d.key,
        label: d.label,
        original: null,
        latest: null,
        delta: null,
      })),
    };
  }

  const orderedAsc = [...diagnostics].sort(
    (a, b) => diagnosticSortSeconds(a) - diagnosticSortSeconds(b),
  );
  const matchedOriginal = originalBaselineId
    ? orderedAsc.find((d) => d.id === originalBaselineId) ?? null
    : null;
  const original = matchedOriginal ?? orderedAsc[0];
  const latest = orderedAsc[orderedAsc.length - 1];

  const domains: DiagnosticDomainDelta[] = DIAGNOSTIC_DOMAIN_LABELS.map(({ key, label }) => {
    const origVal = original.responses?.[key] ?? null;
    const latestVal = latest.responses?.[key] ?? null;
    const delta =
      typeof origVal === 'number' && typeof latestVal === 'number' ? latestVal - origVal : null;
    return { key, label, original: origVal, latest: latestVal, delta };
  });

  return {
    original,
    latest,
    hasMultipleSnapshots: orderedAsc.length > 1 && original.id !== latest.id,
    domains,
  };
}
