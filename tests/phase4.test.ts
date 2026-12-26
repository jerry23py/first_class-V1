import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  aiCoachRequestSchema,
  buildWeeklyReportPayload,
  evaluateInterventionSignal,
  interventionRecordInputSchema,
  interventionRuleInputSchema,
  metricGovernanceInputSchema,
  resolveMasteryFromStudyTask,
  resolveMetricDisplayState,
  studyPlanTaskInputSchema,
} from '../src/domain/intelligenceEngine.ts';
import { serverAiCoachRequestSchema } from '../server/aiCoachService.ts';
import { validateFirebaseClaims } from '../server/firebaseTokenVerifier.ts';
import { MasteryStatus, MetricStatus } from '../src/types/domain.ts';

test('AT-13: resolveMetricDisplayState never exposes fabricated numeric scores for unapproved metrics', () => {
  const unconfigured = resolveMetricDisplayState({
    name: 'Academic Performance',
    status: MetricStatus.NOT_CONFIGURED,
    missingDataLabel: 'Not yet available',
    formulaSummary: 'Awaiting approval',
  });
  assert.equal(unconfigured.isConfigured, false);
  assert.equal(unconfigured.displayValue, 'Not yet available');
  assert.match(unconfigured.disclosure, /Not yet configured/i);

  const draft = resolveMetricDisplayState({
    name: 'First Class Probability',
    status: MetricStatus.DRAFT_REVIEW,
    missingDataLabel: 'Not enough data yet',
    formulaSummary: 'Under review',
  });
  assert.equal(draft.isConfigured, false);
  assert.equal(draft.displayValue, 'Not enough data yet');
  assert.match(draft.disclosure, /under review/i);

  const approved = resolveMetricDisplayState({
    name: 'Consistency',
    status: MetricStatus.APPROVED,
    missingDataLabel: 'Awaiting data pipeline',
    formulaSummary: 'Approved weekly cadence formula v1.',
  });
  assert.equal(approved.isConfigured, true);
  assert.equal(approved.displayValue, 'Awaiting data pipeline');
  assert.equal(approved.disclosure, 'Approved weekly cadence formula v1.');
});

test('AT-13: buildWeeklyReportPayload tracks zero records honestly and lists unapproved metrics as unavailable', () => {
  const report = buildWeeklyReportPayload({
    userId: 'uid_student_1',
    cohortId: 'cohort_2027',
    weekId: 'wk_1_foundation',
    weekLabel: 'Week 1: Foundations',
    contentCompletedCount: 0,
    contentRequiredCount: 3,
    assignmentsSubmittedCount: 0,
    quizAttemptsCount: 0,
    masteryStatuses: [],
    attendanceRecordedCount: 0,
    studyTasksCompletedCount: 0,
    studyTasksTotalCount: 0,
    openInterventionsCount: 0,
    metrics: [
      { name: 'Academic Performance', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not yet available' },
      { name: 'Burnout Risk', status: MetricStatus.DRAFT_REVIEW, missingDataLabel: 'Insufficient information' },
      { name: 'Approved Metric', status: MetricStatus.APPROVED, missingDataLabel: 'Awaiting pipeline' },
    ],
    createdBy: 'uid_student_1',
  });

  assert.equal(report.masteryDemonstratedCount, 0);
  assert.equal(report.masteryTotalRecords, 0);
  assert.equal(report.unavailableMetrics.length, 2);
  assert.match(report.unavailableMetrics[0], /Academic Performance/i);
  assert.match(report.unavailableMetrics[1], /Burnout Risk/i);
  assert.match(report.dataCoverageNote, /No platform activity records exist yet/i);
});

test('§6.5: evaluateInterventionSignal distinguishes insufficient_information, risk_detected, and no_signal', () => {
  const insufficient = evaluateInterventionSignal({
    signalType: 'missed_assignments',
    observedCount: 1,
    failingOrMissedCount: 1,
    minimumObservationsRequired: 2,
    riskThresholdCount: 1,
  });
  assert.equal(insufficient.outcome, 'insufficient_information');
  assert.equal(insufficient.requiresHumanReview, false);

  const riskHighImpact = evaluateInterventionSignal({
    signalType: 'low_mastery',
    observedCount: 3,
    failingOrMissedCount: 2,
    minimumObservationsRequired: 2,
    riskThresholdCount: 2,
  });
  assert.equal(riskHighImpact.outcome, 'risk_detected');
  assert.equal(riskHighImpact.requiresHumanReview, true);

  const riskStandard = evaluateInterventionSignal({
    signalType: 'poor_attendance',
    observedCount: 4,
    failingOrMissedCount: 2,
    minimumObservationsRequired: 2,
    riskThresholdCount: 2,
  });
  assert.equal(riskStandard.outcome, 'risk_detected');
  assert.equal(riskStandard.requiresHumanReview, false);

  const clear = evaluateInterventionSignal({
    signalType: 'missed_assignments',
    observedCount: 4,
    failingOrMissedCount: 0,
    minimumObservationsRequired: 2,
    riskThresholdCount: 1,
  });
  assert.equal(clear.outcome, 'no_signal');
  assert.equal(clear.requiresHumanReview, false);
});

test('AT-09: completing personal study plan tasks never marks competency mastery as Demonstrated', () => {
  for (const status of ['planned', 'in_progress', 'completed', 'deferred'] as const) {
    assert.equal(resolveMasteryFromStudyTask(status), MasteryStatus.NOT_ASSESSED);
  }
});

test('AT-14: AI Coach client/server request schemas stay aligned and server enforces Interactions API + audit immutability', () => {
  const samplePayload = {
    cohortId: 'cohort_2027',
    focusQuestion: 'What should I prioritise this week?',
    context: {
      weekLabel: 'Week 1: Foundations',
      contentCompletedCount: 2,
      contentRequiredCount: 4,
      assignmentsSubmittedCount: 1,
      quizAttemptsCount: 1,
      masteryRecords: [{ id: 'm1', competencyCode: 'comp_focus', status: 'developing' }],
      attendanceSummary: '1 of 1 session(s) recorded: 1 present.',
      studyTasksCompletedCount: 1,
      studyTasksTotalCount: 2,
      openInterventionsCount: 0,
      unavailableMetrics: ['Academic Performance (Not yet available)'],
      citedRecordIds: ['m1', 'cmp_1'],
    },
  };

  assert.equal(aiCoachRequestSchema.safeParse(samplePayload).success, true);
  assert.equal(serverAiCoachRequestSchema.safeParse(samplePayload).success, true);

  const invalidPayload = { ...samplePayload, cohortId: '../bad id' };
  assert.equal(aiCoachRequestSchema.safeParse(invalidPayload).success, false);
  assert.equal(serverAiCoachRequestSchema.safeParse(invalidPayload).success, false);

  const coachSrc = fs.readFileSync('server/aiCoachService.ts', 'utf8');
  assert.match(coachSrc, /ai\.interactions\.create/);
  assert.match(coachSrc, /store:\s*false/);
  assert.match(coachSrc, /User-Agent':\s*'aistudio-build'/);
  assert.doesNotMatch(coachSrc, /generateContent/);

  const rules = fs.readFileSync('firestore.rules', 'utf8');
  const aiLogBlock = rules.slice(rules.indexOf('match /aiCoachLogs/{logId}'));
  assert.match(aiLogBlock, /allow update, delete:\s*if false;/);
  const reportBlock = rules.slice(rules.indexOf('match /weeklyReports/{reportId}'));
  assert.match(reportBlock, /allow update, delete:\s*if false;/);
});

test('AT-14: Firebase ID token claim verifier enforces issuer, audience, exp, iat, sub, and email_verified', () => {
  const projectId = 'gen-lang-client-test';
  const now = 1_750_000_000;
  const validClaims = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    exp: now + 3600,
    iat: now - 10,
    sub: 'uid_verified_123',
    email: 'student@example.edu',
    email_verified: true,
  };

  const verified = validateFirebaseClaims(validClaims, projectId, now);
  assert.equal(verified.uid, 'uid_verified_123');
  assert.equal(verified.emailVerified, true);

  assert.throws(() => validateFirebaseClaims({ ...validClaims, iss: 'https://evil.example' }, projectId, now));
  assert.throws(() => validateFirebaseClaims({ ...validClaims, aud: 'other-project' }, projectId, now));
  assert.throws(() => validateFirebaseClaims({ ...validClaims, exp: now - 1 }, projectId, now));
  assert.throws(() => validateFirebaseClaims({ ...validClaims, iat: now + 600 }, projectId, now));
  assert.throws(() => validateFirebaseClaims({ ...validClaims, sub: '' }, projectId, now));
  assert.throws(() => validateFirebaseClaims({ ...validClaims, email_verified: false }, projectId, now));
});

test('Phase 4 governance and study plan schemas validate input bounds cleanly', () => {
  assert.equal(
    studyPlanTaskInputSchema.safeParse({
      weekId: 'wk_1_foundation',
      title: 'Complete retrieval summary',
      plannedMinutes: 45,
      status: 'planned',
    }).success,
    true,
  );
  assert.equal(
    studyPlanTaskInputSchema.safeParse({
      weekId: 'wk_1_foundation',
      title: 'A',
      plannedMinutes: 2000,
      status: 'planned',
    }).success,
    false,
  );

  assert.equal(
    metricGovernanceInputSchema.safeParse({
      name: 'Consistency',
      category: 'Behavioural',
      status: 'draft_review',
      missingDataLabel: 'Not enough data yet',
      ownerRole: 'Intelligence Team',
    }).success,
    true,
  );

  assert.equal(
    interventionRuleInputSchema.safeParse({
      title: 'Consecutive missed assignments',
      signalType: 'missed_assignments',
      thresholdDescription: '2+ missed required assignments in 14 days',
      evidenceSource: 'submissions',
      cooldownDays: 7,
      recipientRole: 'academic_coach',
      recommendedAction: 'Schedule check-in with student.',
      status: 'draft',
    }).success,
    true,
  );

  assert.equal(
    interventionRecordInputSchema.safeParse({
      userId: 'uid_student_1',
      studentName: 'Ama Osei',
      cohortId: 'cohort_2027',
      signalType: 'missed_assignments',
      detectionOutcome: 'insufficient_information',
      interventionType: 'coaching',
      evidenceSummary: 'Only 1 assignment window observed so far.',
      recommendedAction: 'Collect more data before escalating.',
      requiresHumanReview: false,
      status: 'open',
    }).success,
    true,
  );
});
