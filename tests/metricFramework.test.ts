import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CANDIDATE_METRICS,
  MetricStatus,
} from '../src/types/domain.ts';
import {
  METRIC_FRAMEWORK_VERSION,
  OFFICIAL_METRIC_FRAMEWORK_V1,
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
} from '../src/domain/metricFramework.ts';
import {
  computeAcademicRisk,
  computeCoursePriority,
  computeCourseReadiness,
} from '../src/domain/academicEngine.ts';

test('Metric Framework v1.0 catalog contains all 11 official metrics with exact weight sums', () => {
  assert.equal(OFFICIAL_METRIC_FRAMEWORK_V1.length, 11);
  assert.equal(CANDIDATE_METRICS.length, 11);

  const exact100WeightCodes = [
    'academic_performance',
    'competency_mastery',
    'consistency',
    'study_discipline',
    'exam_readiness',
    'burnout_risk',
    'priority_score',
    'course_readiness',
    'transformation_score',
  ];

  for (const code of exact100WeightCodes) {
    const entry = OFFICIAL_METRIC_FRAMEWORK_V1.find((m) => m.code === code);
    assert.ok(entry, `Missing metric ${code}`);
    const total = (entry.componentWeights ?? []).reduce((sum, w) => sum + w.weightPct, 0);
    assert.equal(total, 100, `Expected ${code} weights to sum to 100, got ${total}`);
    assert.equal(entry.versionTag, METRIC_FRAMEWORK_VERSION);
  }

  const probability = OFFICIAL_METRIC_FRAMEWORK_V1.find((m) => m.code === 'first_class_probability');
  assert.ok(probability);
  assert.equal((probability.componentWeights ?? []).length, 0);
  assert.equal(probability.status, MetricStatus.NOT_CONFIGURED);
  assert.equal(probability.approvalStatus, 'research_pending');
});

test('Shared weightedScoreWithRedistribution never treats missing data as zero', () => {
  const empty = weightedScoreWithRedistribution([
    { key: 'a', label: 'A', weightPct: 50, value: null },
    { key: 'b', label: 'B', weightPct: 50, value: undefined },
  ]);
  assert.equal(empty.status, 'NOT_MEASURED');
  assert.equal(empty.score, null);
  assert.equal(empty.evidenceCoveragePct, 0);

  const partial = weightedScoreWithRedistribution([
    { key: 'exams', label: 'Exams', weightPct: 50, value: 80 },
    { key: 'tests', label: 'Tests', weightPct: 30, value: 60 },
    { key: 'assignments', label: 'Assignments', weightPct: 20, value: null },
  ]);
  assert.equal(partial.status, 'PARTIAL_EVIDENCE');
  assert.equal(partial.evidenceCoveragePct, 80);
  // (80*50 + 60*30) / 80 = 5800 / 80 = 72.5
  assert.equal(partial.score, 72.5);
  assert.equal(partial.missingComponents.length, 1);
});

test('1. Academic Performance v1.0: bands, 50/30/20 weighting, official override, and fallbacks', () => {
  assert.equal(classifyAcademicPerformanceBand(85), 'Excellent');
  assert.equal(classifyAcademicPerformanceBand(84.9), 'Good');
  assert.equal(classifyAcademicPerformanceBand(70), 'Good');
  assert.equal(classifyAcademicPerformanceBand(69.9), 'Fair');
  assert.equal(classifyAcademicPerformanceBand(60), 'Fair');
  assert.equal(classifyAcademicPerformanceBand(59.9), 'Weak');
  assert.equal(classifyAcademicPerformanceBand(50), 'Weak');
  assert.equal(classifyAcademicPerformanceBand(49.9), 'Poor');
  assert.equal(classifyAcademicPerformanceBand(null), 'Not Measured');

  const weighted = computeAcademicPerformanceV1({
    examinationsPct: 80,
    testsAndQuizzesPct: 70,
    gradedAssignmentsPct: 90,
  });
  // 80*0.5 + 70*0.3 + 90*0.2 = 40 + 21 + 18 = 79
  assert.equal(weighted.score, 79);
  assert.equal(weighted.band, 'Good');
  assert.equal(weighted.evidenceCoveragePct, 100);
  assert.equal(weighted.basis, 'weighted_components');

  const official = computeAcademicPerformanceV1({
    officialOutcomePct: 88,
    examinationsPct: 50,
  });
  assert.equal(official.score, 88);
  assert.equal(official.band, 'Excellent');
  assert.equal(official.basis, 'official_outcome');

  const fbExam = computeAcademicPerformanceV1({ fallbackLatestExamPct: 64, fallbackAverageTestPct: 50 });
  assert.equal(fbExam.score, 64);
  assert.equal(fbExam.basis, 'fallback_latest_exam');

  const fbTest = computeAcademicPerformanceV1({ fallbackAverageTestPct: 58 });
  assert.equal(fbTest.score, 58);
  assert.equal(fbTest.basis, 'fallback_average_test');

  const none = computeAcademicPerformanceV1({});
  assert.equal(none.score, null);
  assert.equal(none.band, 'Not Measured');
});

test('2. Competency Mastery v1.0: 40/25/20/15 weights, gates, and engagement exclusion', () => {
  const noData = computeCompetencyMasteryV1({
    videoCompletionPctIgnored: 100,
    attendancePctIgnored: 100,
  });
  assert.equal(noData.score, null);
  assert.equal(noData.band, 'Not assessed');

  const singleQuiz = computeCompetencyMasteryV1({
    assessmentPerformancePct: 90,
    repeatedDemonstrationsPct: 90,
    practicalApplicationPct: 90,
    recencyRetentionPct: 90,
    isSingleQuizAttemptOnly: true,
    validDemonstrationCount: 1,
  });
  assert.equal(singleQuiz.score, 90);
  assert.equal(singleQuiz.band, 'Developing');
  assert.ok(singleQuiz.masteryGateBlockedReasons.length > 0);

  const failedCritical = computeCompetencyMasteryV1({
    assessmentPerformancePct: 85,
    repeatedDemonstrationsPct: 80,
    practicalApplicationPct: 80,
    recencyRetentionPct: 80,
    validDemonstrationCount: 3,
    criticalCriteriaMet: false,
  });
  assert.equal(failedCritical.band, 'Developing');

  const missingPractical = computeCompetencyMasteryV1({
    assessmentPerformancePct: 85,
    repeatedDemonstrationsPct: 80,
    practicalApplicationPct: 80,
    recencyRetentionPct: 80,
    validDemonstrationCount: 3,
    mandatoryPracticalMet: false,
  });
  assert.equal(missingPractical.band, 'Developing');

  const demonstrated = computeCompetencyMasteryV1({
    assessmentPerformancePct: 80,
    repeatedDemonstrationsPct: 75,
    practicalApplicationPct: 75,
    recencyRetentionPct: 70,
    validDemonstrationCount: 3,
    criticalCriteriaMet: true,
    mandatoryPracticalMet: true,
  });
  // 80*0.4 + 75*0.25 + 75*0.2 + 70*0.15 = 32 + 18.75 + 15 + 10.5 = 76.25 -> 76.3
  assert.equal(demonstrated.score, 76.3);
  assert.equal(demonstrated.band, 'Demonstrated');
});

test('3 & 4. Consistency and Study Discipline distinguish no activity vs missing evidence', () => {
  const noAct = computeConsistencyV1({ distinctStudyDaysInWeek: 0, hasAnyRecordedActivity: false });
  assert.equal(noAct.status, 'NO_ACTIVITY');
  assert.equal(noAct.band, 'No Activity');

  const missing = computeConsistencyV1({ distinctStudyDaysInWeek: null, hasAnyRecordedActivity: false });
  assert.equal(missing.status, 'INSUFFICIENT_EVIDENCE');
  assert.equal(missing.band, 'Insufficient Evidence');

  const strong = computeConsistencyV1({
    distinctStudyDaysInWeek: 5,
    plannedSessionsCount: 4,
    completedPlannedSessionsCount: 4,
    studyPlanAdherencePct: 90,
    currentStreakDays: 10,
    hasAnyRecordedActivity: true,
  });
  // 100*0.4 + 100*0.3 + 90*0.2 + 100*0.1 = 98
  assert.equal(strong.score, 98);
  assert.equal(strong.band, 'Strong');

  const discipline = computeStudyDisciplineV1({
    plannedSessionsTotal: 4,
    plannedSessionsCompleted: 3, // 75% * 0.5 = 37.5
    studyPlanTasksTotal: 5,
    studyPlanTasksCompleted: 4, // 80% * 0.3 = 24
    assignedMissionsTotal: 2,
    assignedMissionsCompleted: 1, // 50% * 0.2 = 10
  });
  assert.equal(discipline.score, 71.5);
  assert.equal(discipline.band, 'Steady');
});

test('5 & 6. Exam Readiness requires examId; Burnout Risk enforces direct wellbeing signals', () => {
  const noExam = computeExaminationReadinessV1({ examCompetencyMasteryPct: 80, recentAssessmentPct: 80 });
  assert.equal(noExam.score, null);
  assert.equal(noExam.band, 'Unavailable');

  const readyExam = computeExaminationReadinessV1({
    examId: 'exam_mth201',
    examCompetencyMasteryPct: 80,
    recentAssessmentPct: 75,
    practiceExamPct: 70,
    examTopicCoveragePct: 90,
    revisionActivityCompletionPct: 85,
  });
  // 32 + 18.75 + 10.5 + 9 + 8.5 = 78.75 -> 78.8
  assert.equal(readyExam.score, 78.8);
  assert.equal(readyExam.band, 'Ready');

  const burnoutStudyOnly = computeBurnoutRiskV1({ studyPatternDeteriorationScore: 95 });
  assert.equal(burnoutStudyOnly.score, null);
  assert.equal(burnoutStudyOnly.band, 'Insufficient Information');

  const burnoutModerate = computeBurnoutRiskV1({
    studentReportedStressScore: 50,
    fatigueRecoveryDifficultyScore: 40,
    workloadVsCapacityScore: 50,
  });
  assert.equal(burnoutModerate.band, 'Moderate');
  assert.ok(burnoutModerate.disclosures.some((d) => /not a medical/i.test(d)));
});

test('7, 8 & 9. Academic Risk capped at 100, Priority independent of risk, Course Readiness intact', () => {
  const capped = computeAcademicRisk({
    performancePct: 40, // +40
    weeklyConsistencyPct: 20, // +25
    verifiedMasteryPct: 30, // +25
    weeklyReportRisk: 'danger', // +60 -> raw 150, capped at 100
  });
  assert.equal(capped.points, 100);
  assert.equal(capped.band, 'DANGER');
  assert.match(capped.explanation, /capped at 100/i);

  const priority = computeCoursePriority({
    courseScorePct: 35,
    verifiedMasteryPct: 40,
    trend: 'Declining',
  });
  assert.equal(priority.availableWeightPct, 100);
  // gap=(35/70)*100=50 -> 50*0.6=30; masteryGap=60 -> 60*0.3=18; declining=100*0.1=10 -> 58
  assert.equal(priority.score, 58);
  assert.equal(priority.band, 'ACTIONABLE');

  const readiness = computeCourseReadiness({
    courseScorePct: 80,
    studyMinutesLast30d: 600,
    hasStudyActivity: true,
    weeklyConsistencyPct: 100,
    currentStreakDays: 10,
    weeklyWellbeing: 'safe',
  });
  assert.equal(readiness.availableWeightPct, 100);
  assert.equal(readiness.readinessPct, 92);
});

test('10 & 11. Transformation Score is provisional/non-causal; First Class Probability stays unconfigured', () => {
  const tx = computeTransformationScoreV1({
    academicGrowthPct: 70,
    masteryDevelopmentPct: 60,
    consistencyPct: 80,
    studyDisciplinePct: 70,
    goalExecutionPct: 90,
    interventionResponsePct: 50,
  });
  // 17.5 + 15 + 12 + 10.5 + 9 + 5 = 69
  assert.equal(tx.score, 69);
  assert.equal(tx.band, 'Steady Growth');
  assert.equal(tx.validationStatus, 'provisional_pending_validation');
  assert.equal(tx.causalClaimAllowed, false);

  const prob = computeFirstClassProbabilityV1();
  assert.equal(prob.score, null);
  assert.equal(prob.status, 'NOT_MEASURED');
  assert.equal(prob.approvalStatus, 'research_pending');
});

test('firestore.rules enforces append-only immutable metric version snapshots', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /match \/versions\/\{versionId\}/);
  assert.match(rules, /isValidMetricVersionSnapshot\(incoming\(\), metricId\)/);
  assert.match(rules, /allow update, delete: if false;/);
});
