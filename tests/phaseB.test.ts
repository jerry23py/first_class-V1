import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  academicProfileInputSchema,
  buildAcademicState,
  classifyLegacyWeeklyReportRisk,
  computeAcademicRisk,
  computeAssessmentTrend,
  computeCoursePriority,
  computeCourseReadiness,
  computeGoalProgress,
  computeTransformationDimensions,
  measureCourse,
  measureSemesterPerformance,
  measureStudyBehaviour,
} from '../src/domain/academicEngine.ts';
import type { AcademicCourse, CourseAssessment, StudySession } from '../src/types/domain.ts';

test('Part E §6 & §7: course score prefers latest exam, handles missing data, and computes ±5pp trends', () => {
  const course: AcademicCourse = {
    id: 'c1',
    userId: 'u1',
    semesterId: 's1',
    code: 'CSC201',
    title: 'Data Structures',
    creditUnits: 3,
  };

  // No assessments -> NOT_MEASURED (never zero)
  const empty = measureCourse(course, []);
  assert.equal(empty.status, 'NOT_MEASURED');
  assert.equal(empty.scorePct, null);
  assert.equal(empty.trend, 'No Data');

  // Single test -> Baseline
  const t1: CourseAssessment = {
    id: 'a1',
    userId: 'u1',
    semesterId: 's1',
    courseId: 'c1',
    type: 'test',
    title: 'Test 1',
    scorePct: 60,
    takenAt: '2026-10-01',
    source: 'self_reported',
  };
  assert.equal(computeAssessmentTrend([t1]).trend, 'Baseline');
  const oneTest = measureCourse(course, [t1]);
  assert.equal(oneTest.scorePct, 60);
  assert.equal(oneTest.scoreBasis, 'average_test');
  assert.equal(oneTest.status, 'PARTIAL_EVIDENCE');

  // +5pp -> Improving; -5pp -> Declining; within -5..+5 -> Steady
  const t2: CourseAssessment = { ...t1, id: 'a2', scorePct: 65, takenAt: '2026-10-10' };
  assert.equal(computeAssessmentTrend([t1, t2]).trend, 'Improving');
  const t3: CourseAssessment = { ...t1, id: 'a3', scorePct: 60, takenAt: '2026-10-20' };
  assert.equal(computeAssessmentTrend([t2, t3]).trend, 'Declining');
  const t4: CourseAssessment = { ...t1, id: 'a4', scorePct: 63, takenAt: '2026-10-25' };
  assert.equal(computeAssessmentTrend([t3, t4]).trend, 'Steady');

  // Exam overrides average test
  const exam: CourseAssessment = {
    ...t1,
    id: 'e1',
    type: 'exam',
    title: 'Final Exam',
    scorePct: 78,
    takenAt: '2026-11-15',
  };
  const withExam = measureCourse(course, [t1, t2, exam]);
  assert.equal(withExam.scorePct, 78);
  assert.equal(withExam.scoreBasis, 'latest_exam');
  assert.equal(withExam.status, 'MEASURED');
});

test('Part E §7: semester performance uses credit-weighted average and falls back when credits missing', () => {
  const c1 = measureCourse(
    { id: 'c1', userId: 'u1', semesterId: 's1', code: 'MTH101', title: 'Calculus', creditUnits: 4 },
    [{ id: 'e1', userId: 'u1', semesterId: 's1', courseId: 'c1', type: 'exam', title: 'Exam', scorePct: 80, takenAt: '2026-11-01', source: 'self_reported' }],
  );
  const c2 = measureCourse(
    { id: 'c2', userId: 'u1', semesterId: 's1', code: 'GST101', title: 'Logic', creditUnits: 2 },
    [{ id: 'e2', userId: 'u1', semesterId: 's1', courseId: 'c2', type: 'exam', title: 'Exam', scorePct: 50, takenAt: '2026-11-02', source: 'self_reported' }],
  );
  const weighted = measureSemesterPerformance([c1, c2]);
  assert.equal(weighted.aggregationMethod, 'credit_weighted');
  assert.equal(weighted.scorePct, 70); // (80*4 + 50*2) / 6 = 420 / 6 = 70
  assert.equal(weighted.assessmentCoveragePct, 100);

  const cNoCred = measureCourse(
    { id: 'c3', userId: 'u1', semesterId: 's1', code: 'ELE101', title: 'Elective', creditUnits: 0 },
    [{ id: 'e3', userId: 'u1', semesterId: 's1', courseId: 'c3', type: 'exam', title: 'Exam', scorePct: 60, takenAt: '2026-11-03', source: 'self_reported' }],
  );
  const fallback = measureSemesterPerformance([c1, cNoCred]);
  assert.equal(fallback.aggregationMethod, 'unweighted_fallback');
  assert.equal(fallback.scorePct, 70); // (80 + 60) / 2
});

test('Part E §8: study behaviour counts only completed sessions and computes consistency & streak', () => {
  const now = new Date('2026-12-20T12:00:00.000Z');
  const makeSession = (id: string, iso: string, mins: number, status: StudySession['status']): StudySession => ({
    id,
    userId: 'u1',
    focusLabel: 'Study',
    status,
    startedAtIso: iso,
    durationMinutes: mins,
  });

  // Only active/abandoned -> NO_ACTIVITY
  const empty = measureStudyBehaviour(
    [
      makeSession('s1', '2026-12-20T09:00:00.000Z', 0, 'active'),
      makeSession('s2', '2026-12-19T09:00:00.000Z', 0, 'abandoned'),
    ],
    now,
  );
  assert.equal(empty.status, 'NO_ACTIVITY');
  assert.equal(empty.weeklyConsistencyPct, null);

  // 3 distinct completed days -> 60% Steady; consecutive days -> streak 3
  const steady = measureStudyBehaviour(
    [
      makeSession('s1', '2026-12-20T08:00:00.000Z', 60, 'completed'),
      makeSession('s2', '2026-12-20T10:00:00.000Z', 30, 'completed'), // same day
      makeSession('s3', '2026-12-19T08:00:00.000Z', 45, 'completed'),
      makeSession('s4', '2026-12-18T08:00:00.000Z', 45, 'completed'),
    ],
    now,
  );
  assert.equal(steady.distinctStudyDaysLast7d, 3);
  assert.equal(steady.weeklyConsistencyPct, 60);
  assert.equal(steady.studyTrend, 'Steady');
  assert.equal(steady.currentStreakDays, 3);
  assert.equal(steady.longestStreakDays, 3);
  assert.equal(steady.studyMinutesLast30d, 180);
});

test('Part E §9: course readiness redistributes weights over available inputs only', () => {
  const none = computeCourseReadiness({
    courseScorePct: null,
    studyMinutesLast30d: 0,
    hasStudyActivity: false,
    weeklyConsistencyPct: null,
    currentStreakDays: 0,
    weeklyWellbeing: 'none',
  });
  assert.equal(none.status, 'NOT_MEASURED');
  assert.equal(none.readinessPct, null);

  const partial = computeCourseReadiness({
    courseScorePct: 80,
    studyMinutesLast30d: 300, // 50%
    hasStudyActivity: true,
    weeklyConsistencyPct: 60,
    currentStreakDays: 3, // 30%
    weeklyWellbeing: 'safe', // 100%
  });
  // (80*40 + 50*25 + 60*20 + 30*10 + 100*5) / 100 = (3200 + 1250 + 1200 + 300 + 500) / 100 = 64.5
  assert.equal(partial.status, 'MEASURED');
  assert.equal(partial.availableWeightPct, 100);
  assert.equal(partial.readinessPct, 64.5);
});

test('Part E §10 & §11: Academic Risk stays separate from legacy report risk and Priority uses independent factors', () => {
  const noEvidence = computeAcademicRisk({
    performancePct: null,
    weeklyConsistencyPct: null,
    verifiedMasteryPct: null,
    weeklyReportRisk: 'none',
  });
  assert.equal(noEvidence.band, 'NOT_MEASURED');
  assert.equal(noEvidence.points, null);

  const danger = computeAcademicRisk({
    performancePct: 45, // 40
    weeklyConsistencyPct: 40, // 25
    verifiedMasteryPct: 45, // 25
    weeklyReportRisk: 'safe', // 0
  });
  assert.equal(danger.points, 90);
  assert.equal(danger.band, 'DANGER');

  const warning = computeAcademicRisk({
    performancePct: 65, // 20
    weeklyConsistencyPct: 80, // 0
    verifiedMasteryPct: 60, // 10
    weeklyReportRisk: 'none',
  });
  assert.equal(warning.points, 30);
  assert.equal(warning.band, 'WARNING');

  // Legacy weekly self-report risk remains distinct
  assert.equal(classifyLegacyWeeklyReportRisk(2).band, 'SAFE');
  assert.equal(classifyLegacyWeeklyReportRisk(5).band, 'WARNING');
  assert.equal(classifyLegacyWeeklyReportRisk(9).band, 'DANGER');
  assert.equal(classifyLegacyWeeklyReportRisk(null).band, 'NOT_MEASURED');

  // Priority bands
  assert.equal(
    computeCoursePriority({ courseScorePct: null, verifiedMasteryPct: null, trend: 'No Data' }).band,
    'NO_PRIORITY_EVIDENCE',
  );
  const urgent = computeCoursePriority({ courseScorePct: 10, verifiedMasteryPct: 10, trend: 'Declining' });
  assert.equal(urgent.band, 'URGENT');
  const normal = computeCoursePriority({ courseScorePct: 85, verifiedMasteryPct: 90, trend: 'Improving' });
  assert.equal(normal.band, 'NORMAL');
});

test('Part E §14: baseline-aware goal progress handles increasing, decreasing, invalid, and qualitative goals', () => {
  const inc = computeGoalProgress({
    goalTitle: 'Raise CGPA',
    goalType: 'numeric',
    goalDirection: 'increasing',
    goalBaseline: 3.0,
    goalCurrent: 3.75,
    goalTarget: 4.5,
  });
  assert.equal(inc.status, 'MEASURED');
  assert.equal(inc.progressPct, 50);

  const dec = computeGoalProgress({
    goalTitle: 'Reduce missed deadlines',
    goalType: 'numeric',
    goalDirection: 'decreasing',
    goalBaseline: 10,
    goalCurrent: 4,
    goalTarget: 2,
  });
  assert.equal(dec.status, 'MEASURED');
  assert.equal(dec.progressPct, 75);

  const equalBase = computeGoalProgress({
    goalTitle: 'Flat goal',
    goalType: 'numeric',
    goalDirection: 'increasing',
    goalBaseline: 4.0,
    goalCurrent: 4.0,
    goalTarget: 4.0,
  });
  assert.equal(equalBase.status, 'INSUFFICIENT_EVIDENCE');
  assert.equal(equalBase.progressPct, null);

  const qual = computeGoalProgress({
    goalTitle: 'Build revision system',
    goalType: 'qualitative',
    goalDirection: 'increasing',
    goalCompletedMilestones: 3,
    goalTotalMilestones: 4,
  });
  assert.equal(qual.progressPct, 75);
});

test('Part E §13 & §16: Transformation covers 11 dimensions without fabricating overall score and chains into Today Focus', () => {
  const state = buildAcademicState({
    profile: {
      userId: 'u1',
      institution: 'Example Univ',
      department: 'CS',
      level: '200 Level',
      programmeName: 'B.Sc. CS',
      cgpaScale: 5,
      currentCgpa: 3.5,
      targetCgpa: 4.5,
      cgpaSource: 'self_reported',
      confidenceLevel: 4,
      goalTitle: 'Raise CGPA',
      goalType: 'numeric',
      goalDirection: 'increasing',
      goalBaseline: 3.0,
      goalCurrent: 3.5,
      goalTarget: 4.5,
      onboardingCompleted: true,
    },
    courses: [{ id: 'c1', userId: 'u1', semesterId: 's1', code: 'CSC201', title: 'DSA', creditUnits: 3 }],
    assessments: [
      { id: 'a1', userId: 'u1', semesterId: 's1', courseId: 'c1', type: 'test', title: 'T1', scorePct: 68, takenAt: '2026-11-01', source: 'self_reported' },
      { id: 'a2', userId: 'u1', semesterId: 's1', courseId: 'c1', type: 'test', title: 'T2', scorePct: 55, takenAt: '2026-11-15', source: 'self_reported' },
    ],
    sessions: [],
    nowDate: new Date('2026-12-20T12:00:00.000Z'),
  });

  assert.equal(state.cgpa.gap, 1);
  assert.equal(state.goal.progressPct, 33.3);
  assert.equal(state.transformation.totalDimensions, 11);
  assert.equal(state.transformation.overallScoreStatus, 'NOT_APPROVED');
  assert.ok(state.todaysFocus.headline.length > 0);

  const dims = computeTransformationDimensions({
    study: state.study,
    semester: state.semester,
    goal: state.goal,
    verifiedMasteryAvgPct: null,
    attendanceRecordedCount: 0,
    confidenceLevel: 4,
    courseReadinessAvgPct: null,
    openInterventionsCount: 0,
    resolvedInterventionsCount: 0,
  });
  assert.equal(dims.dimensions.length, 11);
});

test('Phase B security rules enforce mastery separation, provenance, and immutable history', () => {
  const badCgpa = academicProfileInputSchema.safeParse({
    institution: 'Test U',
    department: 'CS',
    level: '100',
    programmeName: 'CS',
    cgpaScale: 4,
    currentCgpa: 4.5, // exceeds scale
    onboardingCompleted: true,
  });
  assert.equal(badCgpa.success, false);

  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /match \/academicProfile\/\{profileId\}/);
  assert.match(rules, /incoming\(\)\.cgpaSource == 'self_reported'/);
  assert.match(rules, /verifiedMasteryPct/);
  assert.match(rules, /incoming\(\)\.source == 'self_reported'/);
  assert.match(rules, /match \/goalHistory\/\{entryId\}/);
  assert.match(rules, /match \/semesters\/\{semesterId\}/);
  assert.match(rules, /match \/studySessions\/\{sessionId\}/);
});
