import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  buildCohortWeeklyFocus,
  computeCohortMilestones,
  computeCohortScheduleStats,
  computeStaffCohortDeliverySummary,
} from '../src/domain/cohortEngine.ts';
import { evaluateProgrammeProgression } from '../src/domain/progressionEngine.ts';
import {
  ActivityType,
  CompletionKind,
  MasteryStatus,
  SectionKey,
  SessionType,
  SubmissionStatus,
  type DeliveredWeek,
  type LearningActivity,
  type LiveSession,
} from '../src/types/domain.ts';

function makeWeek(weekNumber: number, releaseAt = '2026-01-01T00:00:00Z'): DeliveredWeek {
  return {
    id: `w${weekNumber}`,
    cohortId: 'coh_1',
    programmeId: 'prog_1',
    versionId: 'v1',
    weekId: `w${weekNumber}`,
    weekNumber,
    title: `Week ${weekNumber} Title`,
    visibleSectionKeys: [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
    learningObjectives: [`Objective ${weekNumber}`],
    competencies: [],
    isReleased: true,
    releaseAt,
    releaseVersion: 1,
    releasedBy: 'admin_1',
  };
}

test('computeCohortScheduleStats handles upcoming, active, ended, and unscheduled dates safely', () => {
  const unscheduled = computeCohortScheduleStats({ startDate: '', endDate: '', status: 'scheduled' });
  assert.equal(unscheduled.phase, 'unscheduled');
  assert.equal(unscheduled.elapsedPct, null);

  const upcoming = computeCohortScheduleStats(
    { startDate: '2027-02-01', endDate: '2027-04-01', status: 'scheduled' },
    Date.parse('2027-01-15T00:00:00Z'),
  );
  assert.equal(upcoming.phase, 'upcoming');
  assert.equal(upcoming.elapsedPct, 0);

  const active = computeCohortScheduleStats(
    { startDate: '2026-01-01', endDate: '2026-01-11', status: 'active' },
    Date.parse('2026-01-06T00:00:00Z'),
  );
  assert.equal(active.phase, 'active');
  assert.equal(active.totalDays, 10);
  assert.equal(active.elapsedDays, 5);
  assert.equal(active.remainingDays, 5);
  assert.equal(active.elapsedPct, 50);

  const ended = computeCohortScheduleStats(
    { startDate: '2026-01-01', endDate: '2026-01-10', status: 'completed' },
    Date.parse('2026-02-01T00:00:00Z'),
  );
  assert.equal(ended.phase, 'ended');
  assert.equal(ended.elapsedPct, 100);
});

test('buildCohortWeeklyFocus selects next live session, pending assignment, and remaining modules accurately', () => {
  const w1 = makeWeek(1);
  const w2 = makeWeek(2);
  const activities: LearningActivity[] = [
    {
      id: 'act_assign_1',
      cohortId: 'coh_1',
      weekId: 'w1',
      title: 'Week 1 Reflection Essay',
      activityType: ActivityType.ASSIGNMENT,
      instructions: 'Write essay',
      isPublished: true,
      allowResubmission: true,
      contentVersion: 1,
      maxAttempts: 2,
      createdBy: 'admin_1',
    },
    {
      id: 'act_quiz_1',
      cohortId: 'coh_1',
      weekId: 'w1',
      title: 'Module 1 Quiz',
      activityType: ActivityType.QUIZ,
      moduleId: 'mod_1',
      instructions: 'Pass quiz',
      isPublished: true,
      allowResubmission: true,
      contentVersion: 1,
      maxAttempts: 3,
      passScore: 60,
      createdBy: 'admin_1',
    },
  ];
  const progression = evaluateProgrammeProgression({
    weeks: [w1, w2],
    blocksByWeek: { w1: [], w2: [] },
    activities,
    completions: [],
    quizAttempts: [],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2026-02-01T00:00:00Z'),
  });
  const sessions: LiveSession[] = [
    {
      id: 's_past',
      cohortId: 'coh_1',
      weekId: 'w1',
      title: 'Past Orientation',
      sessionType: SessionType.COHORT_SESSION,
      scheduledAt: '2026-01-05T10:00',
      durationMinutes: 60,
      facilitatorId: 'fac_1',
      facilitatorName: 'Dr. A',
      recordingPolicy: 'not_recorded',
      recordingConsentRequired: false,
      status: 'completed',
      isPublished: true,
      createdBy: 'admin_1',
    },
    {
      id: 's_next',
      cohortId: 'coh_1',
      weekId: 'w1',
      title: 'Week 1 Live Clinic',
      sessionType: SessionType.COHORT_SESSION,
      scheduledAt: '2026-02-05T19:00',
      durationMinutes: 60,
      facilitatorId: 'fac_1',
      facilitatorName: 'Dr. A',
      recordingPolicy: 'recorded_with_notice',
      recordingConsentRequired: true,
      status: 'scheduled',
      isPublished: true,
      createdBy: 'admin_1',
    },
  ];

  const focus = buildCohortWeeklyFocus({
    progression,
    sessions,
    activities,
    submissions: [],
    quizAttempts: [],
    nowMs: Date.parse('2026-02-01T00:00:00Z'),
  });

  assert.equal(focus.focusWeek?.weekId, 'w1');
  assert.equal(focus.nextSession?.id, 's_next');
  assert.equal(focus.upcomingAssignment?.id, 'act_assign_1');
  assert.equal(focus.upcomingQuiz?.id, 'act_quiz_1');
  assert.equal(focus.upcomingActivitiesCount, 2);
  assert.equal(focus.completedActivitiesCount, 0);
});

test('computeCohortMilestones reflects real mastery and completion days without inventing badges', () => {
  const progression = evaluateProgrammeProgression({
    weeks: [makeWeek(1)],
    blocksByWeek: { w1: [] },
    activities: [],
    completions: [],
    quizAttempts: [],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2026-02-01T00:00:00Z'),
  });

  const milestones = computeCohortMilestones({
    progression,
    completions: Array.from({ length: 5 }, (_, i) => ({
      id: `cmp_${i}`,
      userId: 'stu_1',
      cohortId: 'coh_1',
      programmeId: 'prog_1',
      versionId: 'v1',
      weekId: 'w1',
      blockId: `blk_${i}`,
      blockType: 'text_lesson',
      contentVersion: 1,
      recordKind: CompletionKind.CONTENT_COMPLETED,
      createdAt: new Date(`2026-01-0${i + 1}T10:00:00Z`),
    })) as never,
    masteryRecords: [
      {
        id: 'm1',
        userId: 'stu_1',
        cohortId: 'coh_1',
        competencyCode: 'COMP_A',
        status: MasteryStatus.DEMONSTRATED,
        assessedBy: 'coach_1',
      },
    ],
  });

  const consistent = milestones.find((m) => m.id === 'study_consistency');
  const verified = milestones.find((m) => m.id === 'verified_mastery');
  assert.equal(consistent?.achieved, true);
  assert.equal(verified?.achieved, true);
});

test('computeStaffCohortDeliverySummary aggregates students, staff, capacity, and released weeks', () => {
  const summary = computeStaffCohortDeliverySummary({
    cohort: { capacity: 10 },
    roster: [
      { id: '1', cohortId: 'c1', userId: 'u1', displayName: 'A', roleInCohort: 'student', status: 'active', enrolledBy: 'x' },
      { id: '2', cohortId: 'c1', userId: 'u2', displayName: 'B', roleInCohort: 'student', status: 'active', enrolledBy: 'x' },
      { id: '3', cohortId: 'c1', userId: 'u3', displayName: 'C', roleInCohort: 'student', status: 'withdrawn', enrolledBy: 'x' },
      { id: '4', cohortId: 'c1', userId: 'u4', displayName: 'Coach', roleInCohort: 'coach', status: 'active', enrolledBy: 'x' },
    ],
    deliveredWeeks: [makeWeek(1), { ...makeWeek(2), isReleased: false }],
    sessions: [
      { id: 's1', status: 'scheduled' } as LiveSession,
      { id: 's2', status: 'cancelled' } as LiveSession,
    ],
  });

  assert.equal(summary.activeStudentsCount, 2);
  assert.equal(summary.activeCoachesCount, 1);
  assert.equal(summary.capacityUtilizationPct, 20);
  assert.equal(summary.releasedWeeksCount, 1);
  assert.equal(summary.totalDeliveredWeeksCount, 2);
  assert.equal(summary.publishedSessionsCount, 1);
});

test('firestore.rules pins cohorts to immutable programmeId/versionId and protects peer memberships', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.ok(rules.includes('incoming().programmeId == existing().programmeId'));
  assert.ok(rules.includes('incoming().versionId == existing().versionId'));
  assert.ok(rules.includes("existing().roleInCohort == 'coach' && existing().status == 'active'"));
  assert.ok(!SubmissionStatus.SUBMITTED.includes('cgpa'));
});
