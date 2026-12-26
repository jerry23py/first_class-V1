import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  buildWeeklyReportMailtoHref,
  buildWeeklyReportPayload,
  buildWeeklyReportWhatsAppHref,
  formatWeeklyReportShareText,
  isSafeHttpsFormUrl,
  weeklyBaselineInputSchema,
} from '../src/domain/intelligenceEngine.ts';
import { MetricStatus } from '../src/types/domain.ts';

test('weeklyBaselineInputSchema supports Tally and Google Form links and rejects unsafe URLs', () => {
  const validTally = weeklyBaselineInputSchema.safeParse({
    weekId: 'wk_3_consistency',
    formProvider: 'tally',
    formUrl: 'https://tally.so/r/w7abc1',
    deliveryChannel: 'both',
    deliveryTarget: 'student@example.edu · +2348012345678',
  });
  assert.equal(validTally.success, true);

  const validGoogle = weeklyBaselineInputSchema.safeParse({
    weekId: 'wk_3_consistency',
    formProvider: 'google_form',
    formUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSc/viewform',
    deliveryChannel: 'email',
  });
  assert.equal(validGoogle.success, true);

  assert.equal(isSafeHttpsFormUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpsFormUrl('http://tally.so/r/insecure'), false);
  assert.equal(
    weeklyBaselineInputSchema.safeParse({
      weekId: 'wk_3_consistency',
      formProvider: 'tally',
      formUrl: 'javascript:alert(1)',
      deliveryChannel: 'whatsapp',
    }).success,
    false,
  );
});

test('buildWeeklyReportPayload attaches formProvider, safe formUrl, and honest deliveryStatus', () => {
  const payload = buildWeeklyReportPayload({
    userId: 'uid_student_1',
    cohortId: 'cohort_2027',
    weekId: 'wk_2_systems',
    weekLabel: 'Week 2: Study Systems',
    contentCompletedCount: 3,
    contentRequiredCount: 4,
    assignmentsSubmittedCount: 1,
    quizAttemptsCount: 2,
    masteryStatuses: [],
    attendanceRecordedCount: 1,
    studyTasksCompletedCount: 0,
    studyTasksTotalCount: 0,
    openInterventionsCount: 0,
    metrics: [
      { name: 'Academic Performance', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not yet available' },
    ],
    formProvider: 'google_form',
    formUrl: 'https://forms.gle/abc123XYZ',
    deliveryChannel: 'whatsapp',
    deliveryTarget: '+2348012345678',
    createdBy: 'uid_student_1',
  });

  assert.equal(payload.formProvider, 'google_form');
  assert.equal(payload.formUrl, 'https://forms.gle/abc123XYZ');
  assert.equal(payload.deliveryChannel, 'whatsapp');
  assert.equal(payload.deliveryStatus, 'saved_pending_provider');

  const unsafePayload = buildWeeklyReportPayload({
    userId: 'uid_student_1',
    cohortId: 'cohort_2027',
    weekId: 'wk_2_systems',
    weekLabel: 'Week 2: Study Systems',
    contentCompletedCount: 0,
    contentRequiredCount: 2,
    assignmentsSubmittedCount: 0,
    quizAttemptsCount: 0,
    masteryStatuses: [],
    attendanceRecordedCount: 0,
    studyTasksCompletedCount: 0,
    studyTasksTotalCount: 0,
    openInterventionsCount: 0,
    metrics: [],
    formProvider: 'tally',
    formUrl: 'javascript:alert(1)',
    deliveryChannel: 'email',
    createdBy: 'uid_student_1',
  });
  assert.equal('formUrl' in unsafePayload, false);
});

test('share helpers include Tally/Google Form link and weekly baseline questions', () => {
  const sample = {
    weekLabel: 'Week 4: Revision',
    formProvider: 'tally' as const,
    formUrl: 'https://tally.so/r/mVx890',
    contentCompletedCount: 5,
    contentRequiredCount: 5,
    assignmentsSubmittedCount: 1,
    quizAttemptsCount: 2,
    deliveryChannel: 'both' as const,
  };

  const text = formatWeeklyReportShareText(sample, 'Ada Okafor');
  assert.match(text, /Tally link: https:\/\/tally\.so\/r\/mVx890/);
  assert.match(text, /Stress level for the week/);
  assert.match(text, /Number of lectures attended/);
  assert.match(text, /How fruitful was the week/);
  assert.match(text, /finish this week’s curriculum/);

  const mailto = buildWeeklyReportMailtoHref(sample, 'ada@example.edu', 'Ada Okafor');
  assert.match(mailto, /^mailto:ada@example\.edu\?subject=/);

  const wa = buildWeeklyReportWhatsAppHref(sample, '+234 801-234-5678', 'Ada Okafor');
  assert.match(wa, /^https:\/\/wa\.me\/2348012345678\?text=/);
});

test('Weekly Study Plan is completely removed from student UI and rules allow Tally/Google Form fields', () => {
  assert.equal(fs.existsSync('src/components/student/StudentStudyPlanPanel.tsx'), false);

  const coachPanel = fs.readFileSync('src/components/student/StudentIntelligencePanel.tsx', 'utf8');
  assert.doesNotMatch(coachPanel, /Metrics & Weekly Reports/);
  assert.doesNotMatch(coachPanel, /Weekly Study Plan/);
  assert.doesNotMatch(coachPanel, /listMyStudyPlans/);
  assert.match(coachPanel, /AI Academic Coach/);
  assert.match(coachPanel, /Interventions/);

  const studentNav = fs.readFileSync('src/components/student/StudentWorkspace.tsx', 'utf8');
  assert.doesNotMatch(studentNav, /Weekly Study Plan/);
  assert.doesNotMatch(studentNav, /study_plan/);
  assert.match(studentNav, /Weekly Reports/);

  const weeklyPanel = fs.readFileSync('src/components/student/StudentWeeklyReportsPanel.tsx', 'utf8');
  assert.doesNotMatch(weeklyPanel, /listMyStudyPlans/);
  assert.match(weeklyPanel, /Tally/);
  assert.match(weeklyPanel, /Google Form/);

  const rules = fs.readFileSync('firestore.rules', 'utf8');
  const validatorStart = rules.indexOf('function isValidWeeklyReport(data)');
  const validatorBlock = rules.slice(validatorStart, rules.indexOf('function isValidAiCoachLog(data)'));
  assert.match(validatorBlock, /formProvider/);
  assert.match(validatorBlock, /formUrl/);
  assert.match(validatorBlock, /google_form/);
  assert.match(validatorBlock, /\^https:\/\//);
});
