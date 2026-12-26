import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  buildNotificationDedupKey,
  computeCohortAnalyticsSummary,
  evaluateGraduationReadiness,
  formatPlanPriceLabel,
  graduationCriteriaInputSchema,
  isStaffRole,
  notificationInputSchema,
  notificationPreferenceSchema,
  opportunityInputSchema,
  STAFF_ROLE_SCOPES,
  subscriptionPlanInputSchema,
  subscriptionRecordInputSchema,
} from '../src/domain/ecosystemEngine.ts';
import { Role } from '../src/types/domain.ts';

test('§8.1: opportunityInputSchema enforces safe application URLs and verification date format', () => {
  assert.equal(
    opportunityInputSchema.safeParse({
      title: 'STEM Excellence Scholarship',
      category: 'scholarship',
      source: 'Global Scholars Trust',
      eligibilitySummary: 'Open to full-time undergraduate students in STEM.',
      locationOrRemote: 'International / Remote',
      applicationUrl: 'https://scholars.example.org/apply',
      verificationDate: '2026-12-20',
      status: 'published',
    }).success,
    true,
  );

  assert.equal(
    opportunityInputSchema.safeParse({
      title: 'Unsafe URL Opportunity',
      category: 'internship',
      source: 'Example Org',
      eligibilitySummary: 'Open to students.',
      locationOrRemote: 'Remote',
      applicationUrl: 'javascript:alert(1)',
      verificationDate: '2026-12-20',
      status: 'draft',
    }).success,
    false,
  );

  assert.equal(
    opportunityInputSchema.safeParse({
      title: 'Bad Date Opportunity',
      category: 'research',
      source: 'Example Lab',
      eligibilitySummary: 'Open to students.',
      locationOrRemote: 'Remote',
      applicationUrl: 'https://lab.example.org/apply',
      verificationDate: '12/20/2026',
      status: 'draft',
    }).success,
    false,
  );
});

test('§8.3: buildNotificationDedupKey produces deterministic same-day keys and schemas validate preferences', () => {
  const k1 = buildNotificationDedupKey({
    userId: 'uid_student_1',
    category: 'opportunity',
    title: 'New Scholarship Listed!',
    dateBucket: '2026-12-20',
  });
  const k2 = buildNotificationDedupKey({
    userId: 'uid_student_1',
    category: 'opportunity',
    title: 'New Scholarship Listed!',
    dateBucket: '2026-12-20',
  });
  assert.equal(k1, k2);
  assert.match(k1, /^opportunity_uid_student_1_2026-12-20_/);

  assert.equal(
    notificationInputSchema.safeParse({
      userId: 'uid_student_1',
      category: 'assignment',
      title: 'Assignment reminder',
      body: 'Your Week 1 submission window closes soon.',
      actionTarget: 'learning',
    }).success,
    true,
  );

  assert.equal(
    notificationPreferenceSchema.safeParse({
      inAppEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      timezone: 'UTC',
      mutedCategories: ['system'],
    }).success,
    true,
  );

  const allCategories = [
    'session',
    'assignment',
    'assessment_result',
    'study_reminder',
    'curriculum',
    'coach_message',
    'risk',
    'opportunity',
    'goal',
    'intervention',
    'milestone',
    'pod',
    'system',
  ] as const;

  for (const category of allCategories) {
    assert.equal(
      notificationInputSchema.safeParse({
        userId: 'uid_student_1',
        category,
        title: `Test ${category}`,
        body: 'Actionable alert body.',
        actionTarget: 'weekly_reports',
      }).success,
      true,
      `Expected category ${category} to pass notificationInputSchema`,
    );
  }

  assert.equal(
    notificationPreferenceSchema.safeParse({
      inAppEnabled: true,
      timezone: 'UTC',
      mutedCategories: [...allCategories],
    }).success,
    true,
  );
});

test('§8.4: billing shells never fabricate prices and validate plan/entitlement records', () => {
  assert.equal(formatPlanPriceLabel('', ''), 'Price not yet configured');
  assert.equal(formatPlanPriceLabel(undefined, 'USD'), 'Price not yet configured');
  assert.equal(formatPlanPriceLabel('49', 'USD'), 'USD 49');

  assert.equal(
    subscriptionPlanInputSchema.safeParse({
      code: 'plan_shell_1',
      name: 'Institutional Cohort Shell',
      description: 'Placeholder awaiting commercial policy approval.',
      billingCycle: 'unconfigured',
      entitlements: ['Cohort access'],
      status: 'draft',
    }).success,
    true,
  );

  assert.equal(
    subscriptionRecordInputSchema.safeParse({
      userId: 'uid_student_1',
      studentName: 'Ama Osei',
      planId: 'plan_shell_1',
      planName: 'Institutional Cohort Shell',
      status: 'pending_provider',
      paymentStatus: 'not_configured',
    }).success,
    true,
  );

  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /providerStatus == 'pending_product_owner_confirmation'/);
  assert.match(rules, /deliveryStatus == 'in_app_delivered'/);
});

test('§8.2: evaluateGraduationReadiness never auto-graduates and reports exact gaps', () => {
  const criteria = {
    minRequiredBlocksCount: 10,
    minSubmittedAssignmentsCount: 4,
    minDemonstratedMasteryCount: 3,
    minAttendancePresentCount: 6,
  };

  const incomplete = evaluateGraduationReadiness({
    criteria,
    observedBlocksCount: 8,
    observedAssignmentsCount: 4,
    observedMasteryCount: 1,
    observedAttendanceCount: 5,
  });
  assert.equal(incomplete.allCriteriaMet, false);
  assert.equal(incomplete.recommendedStatus, 'in_progress');
  assert.equal(incomplete.gaps.length, 3);

  const met = evaluateGraduationReadiness({
    criteria,
    observedBlocksCount: 10,
    observedAssignmentsCount: 4,
    observedMasteryCount: 3,
    observedAttendanceCount: 6,
  });
  assert.equal(met.allCriteriaMet, true);
  assert.equal(met.recommendedStatus, 'eligible_for_review');
  assert.equal(met.gaps.length, 0);

  assert.equal(
    graduationCriteriaInputSchema.safeParse({
      programmeId: 'prog_12wk',
      title: 'Standard 12-Week Completion',
      ...criteria,
      certificateEnabled: false,
      status: 'active',
    }).success,
    true,
  );
});

test('§7.3 & AT-13: analytics keep unapproved metrics unavailable and role scopes cover all roles', () => {
  const summary = computeCohortAnalyticsSummary({
    memberCount: 12,
    studentCount: 10,
    deliveredWeeksCount: 4,
    releasedWeeksCount: 2,
    liveSessionsCount: 3,
    studyPodsCount: 2,
    submissionsCount: 9,
    openInterventionsCount: 1,
    graduatedCount: 0,
  });
  assert.equal(summary.avgCohortScoreLabel, 'Not yet available');
  assert.equal(summary.firstClassProbabilityLabel, 'Not yet available');
  assert.match(summary.disclosure, /Operational counts only/i);

  assert.equal(isStaffRole(Role.STUDENT), false);
  assert.equal(isStaffRole(Role.ACADEMIC_COACH), true);
  assert.equal(isStaffRole(Role.STUDY_POD_LEADER), true);
  for (const role of Object.values(Role)) {
    assert.ok(STAFF_ROLE_SCOPES[role]?.title);
    assert.ok(STAFF_ROLE_SCOPES[role]?.explicitlyRestricted);
  }
  assert.match(STAFF_ROLE_SCOPES[Role.STUDY_POD_LEADER].explicitlyRestricted, /No access to submissions/i);
});
