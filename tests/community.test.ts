import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  DEFAULT_COMMUNITY_CONFIG,
  buildAnonymousAlias,
  canCommunityPodMemberAccessPrivateRecord,
  canStudentJoinPod,
  canTransitionPodMembership,
  communityConfigInputSchema,
  computeLeaderboardBreakdown,
  computeMemberCheckInCounts,
  computePodGoalStats,
  computePodMatchScore,
  computePodStreakDays,
  getInitials,
  partitionStudentsIntoPods,
  rankLeaderboardEntries,
  resolveMasteryFromLeaderboardRank,
  resolveMasteryFromPodActivity,
} from '../src/domain/communityEngine.ts';
import {
  MasteryStatus,
  type CommunityProfile,
  type LeaderboardEntry,
} from '../src/types/domain.ts';

function makeProfile(overrides: Partial<CommunityProfile> & { userId: string }): CommunityProfile {
  return {
    displayName: `Student ${overrides.userId}`,
    institution: 'University of Lagos',
    faculty: 'Faculty of Science',
    department: 'Computer Science',
    courseOfStudy: 'Software Engineering',
    academicLevel: '200 Level',
    academicInterests: ['Algorithms', 'AI'],
    originCohortId: 'cohort_alpha',
    studyPodOptIn: true,
    leaderboardOptIn: true,
    leaderboardDisplayMode: 'named',
    podNotificationsEnabled: true,
    challengeNotificationsEnabled: true,
    leaderboardNotificationsEnabled: false,
    ...overrides,
  };
}

test('computePodMatchScore rewards matching academic profile across cohorts and excludes opted-out or full pods', () => {
  const student = makeProfile({ userId: 'stu_1', originCohortId: 'cohort_beta' });
  const pod = {
    status: 'active' as const,
    visibility: 'discoverable' as const,
    institution: 'University of Lagos',
    faculty: 'Faculty of Science',
    department: 'Computer Science',
    courseOfStudy: 'Software Engineering',
    academicLevel: '200 Level',
    academicInterests: ['Algorithms', 'AI'],
    activeMemberCount: 3,
    maxCapacity: 8,
  };

  const fullMatch = computePodMatchScore(student, pod, DEFAULT_COMMUNITY_CONFIG);
  assert.equal(fullMatch.eligible, true);
  assert.equal(fullMatch.score, 100);
  assert.ok(fullMatch.reasons.some((r) => r.includes('Same department')));

  const optedOut = computePodMatchScore(
    { ...student, studyPodOptIn: false },
    pod,
    DEFAULT_COMMUNITY_CONFIG,
  );
  assert.equal(optedOut.eligible, false);

  const fullPod = computePodMatchScore(
    student,
    { ...pod, activeMemberCount: 8, status: 'full' },
    DEFAULT_COMMUNITY_CONFIG,
  );
  assert.equal(fullPod.eligible, false);

  const wrongInst = computePodMatchScore(
    student,
    { ...pod, institution: 'Other University' },
    { ...DEFAULT_COMMUNITY_CONFIG, requireSameInstitution: true },
  );
  assert.equal(wrongInst.eligible, false);
});

test('partitionStudentsIntoPods splits oversized departments into multiple balanced pods and excludes opt-outs', () => {
  const profiles: CommunityProfile[] = [];
  for (let i = 1; i <= 19; i += 1) {
    profiles.push(
      makeProfile({
        userId: `u_${String(i).padStart(2, '0')}`,
        originCohortId: i % 2 === 0 ? 'cohort_a' : 'cohort_b',
        studyPodOptIn: i !== 19, // 18 opted in, 1 opted out
      }),
    );
  }

  const pods = partitionStudentsIntoPods(profiles, {
    ...DEFAULT_COMMUNITY_CONFIG,
    defaultPodMinSize: 3,
    defaultPodMaxCapacity: 6,
  });

  // 18 opted-in students with maxCapacity 6 -> exactly 3 balanced pods of 6
  assert.equal(pods.length, 3);
  const totalAssigned = pods.reduce((sum, p) => sum + p.members.length, 0);
  assert.equal(totalAssigned, 18);
  for (const pod of pods) {
    assert.ok(pod.members.length <= 6);
    assert.ok(!pod.members.some((m) => m.profile.userId === 'u_19'));
  }
});

test('student pod controls enforce valid transitions and opt-in guards', () => {
  assert.equal(canStudentJoinPod(null, 'active', 2, 8, true).allowed, true);
  assert.equal(canStudentJoinPod(null, 'active', 2, 8, false).allowed, false);
  assert.equal(canStudentJoinPod('active', 'active', 2, 8, true).allowed, false);
  assert.equal(canStudentJoinPod(null, 'full', 8, 8, true).allowed, false);
  assert.equal(canStudentJoinPod(null, 'archived', 1, 8, true).allowed, false);

  assert.equal(canTransitionPodMembership('suggested', 'active'), true);
  assert.equal(canTransitionPodMembership('suggested', 'declined'), true);
  assert.equal(canTransitionPodMembership('active', 'left'), true);
  assert.equal(canTransitionPodMembership('active', 'reassignment_requested'), true);
  assert.equal(canTransitionPodMembership('active', 'declined'), false);
});

test('community activities and leaderboards never award mastery or expose private academic records', () => {
  assert.equal(resolveMasteryFromPodActivity('discussion'), MasteryStatus.NOT_ASSESSED);
  assert.equal(resolveMasteryFromPodActivity('challenge'), MasteryStatus.NOT_ASSESSED);
  assert.equal(resolveMasteryFromLeaderboardRank(1), MasteryStatus.NOT_ASSESSED);

  for (const kind of [
    'submission',
    'quiz_attempt',
    'rubric_evaluation',
    'mastery_record',
    'cgpa',
    'risk_score',
    'coaching_notes',
    'wellbeing_report',
    'email',
  ] as const) {
    assert.equal(canCommunityPodMemberAccessPrivateRecord(kind), false);
  }
});

test('computeLeaderboardBreakdown deduplicates repeated entries and enforces daily/weekly anti-gaming caps', () => {
  const result = computeLeaderboardBreakdown(
    {
      demonstratedCompetencyIds: ['COMP_1', 'COMP_1', 'COMP_2'], // 2 unique
      progressingCompetencyIds: ['COMP_2', 'COMP_3', 'COMP_3'],  // COMP_2 excluded (already demonstrated) -> 1 unique
      completedStudyDayKeys: [
        '2026-10-01T09:00:00Z',
        '2026-10-01T18:00:00Z', // same UTC day -> deduplicated
        '2026-10-02T10:00:00Z',
      ], // 2 distinct days
      completedActivities: [
        { uniqueId: 'blk_1', dayKey: '2026-10-01' },
        { uniqueId: 'blk_1', dayKey: '2026-10-01' }, // duplicate ID ignored
        { uniqueId: 'blk_2', dayKey: '2026-10-01' },
        { uniqueId: 'blk_3', dayKey: '2026-10-01' },
        { uniqueId: 'blk_4', dayKey: '2026-10-01' },
        { uniqueId: 'blk_5', dayKey: '2026-10-01' },
        { uniqueId: 'blk_6', dayKey: '2026-10-01' }, // exceeds default cap of 5/day
      ],
      improvingCoursesCount: 8, // capped at 5
      collaborativeContributions: Array.from({ length: 10 }, (_, i) => ({
        uniqueId: `act_${i}`,
        weekKey: '2026-W40',
      })), // capped at 6/week
    },
    DEFAULT_COMMUNITY_CONFIG,
  );

  const b = result.scoreBreakdown;
  assert.equal(b.competencyAchievements, 2 * DEFAULT_COMMUNITY_CONFIG.leaderboardWeights.competencyAchievements);
  assert.equal(b.masteryProgression, 1 * DEFAULT_COMMUNITY_CONFIG.leaderboardWeights.masteryProgression);
  assert.equal(b.consistentParticipation, 2 * DEFAULT_COMMUNITY_CONFIG.leaderboardWeights.consistentParticipation);
  assert.equal(b.completedActivities, 5 * DEFAULT_COMMUNITY_CONFIG.leaderboardWeights.completedActivities);
  assert.equal(b.academicImprovement, 5 * DEFAULT_COMMUNITY_CONFIG.leaderboardWeights.academicImprovement);
  assert.equal(b.collaborativeContributions, 6 * DEFAULT_COMMUNITY_CONFIG.leaderboardWeights.collaborativeContributions);
  assert.equal(
    result.totalPoints,
    b.competencyAchievements +
      b.masteryProgression +
      b.consistentParticipation +
      b.completedActivities +
      b.academicImprovement +
      b.collaborativeContributions,
  );
});

test('rankLeaderboardEntries enforces scope filtering, opt-out exclusion, and anonymous masking', () => {
  const entries: LeaderboardEntry[] = [
    {
      userId: 'u_alpha',
      displayLabel: 'Ada Lovelace',
      displayMode: 'named',
      optedIn: true,
      podIds: ['pod_1'],
      cohortId: 'cohort_a',
      institution: 'Uni',
      faculty: 'Sci',
      department: 'Computer Science',
      courseOfStudy: 'CS',
      scoreBreakdown: {
        competencyAchievements: 50,
        masteryProgression: 10,
        consistentParticipation: 12,
        completedActivities: 16,
        academicImprovement: 15,
        collaborativeContributions: 10,
      },
      totalPoints: 113,
      formulaVersion: 'community_lb_v1',
    },
    {
      userId: 'u_beta',
      displayLabel: 'Secret Name',
      displayMode: 'anonymous',
      optedIn: true,
      podIds: ['pod_1'],
      cohortId: 'cohort_b',
      institution: 'Uni',
      faculty: 'Sci',
      department: 'Computer Science',
      courseOfStudy: 'SE',
      scoreBreakdown: {
        competencyAchievements: 75,
        masteryProgression: 10,
        consistentParticipation: 18,
        completedActivities: 24,
        academicImprovement: 15,
        collaborativeContributions: 10,
      },
      totalPoints: 152,
      formulaVersion: 'community_lb_v1',
    },
    {
      userId: 'u_optout',
      displayLabel: 'Hidden Student',
      displayMode: 'named',
      optedIn: false,
      podIds: ['pod_1'],
      cohortId: 'cohort_a',
      institution: 'Uni',
      faculty: 'Sci',
      department: 'Computer Science',
      courseOfStudy: 'CS',
      scoreBreakdown: {
        competencyAchievements: 200,
        masteryProgression: 0,
        consistentParticipation: 0,
        completedActivities: 0,
        academicImprovement: 0,
        collaborativeContributions: 0,
      },
      totalPoints: 200,
      formulaVersion: 'community_lb_v1',
    },
  ];

  const podBoard = rankLeaderboardEntries(entries, 'pod', 'pod_1');
  assert.equal(podBoard.length, 2);
  assert.equal(podBoard[0].rank, 1);
  assert.equal(podBoard[0].displayLabel, buildAnonymousAlias('u_beta'));
  assert.notEqual(podBoard[0].displayLabel, 'Secret Name');
  assert.equal(podBoard[1].rank, 2);
  assert.equal(podBoard[1].displayLabel, 'Ada Lovelace');

  const cohortBoard = rankLeaderboardEntries(entries, 'cohort', 'cohort_a');
  assert.equal(cohortBoard.length, 1);
  assert.equal(cohortBoard[0].entry.userId, 'u_alpha');

  const deptBoard = rankLeaderboardEntries(entries, 'department', 'computer science');
  assert.equal(deptBoard.length, 2);
});

test('communityConfigInputSchema rejects minSize > maxCapacity', () => {
  const bad = communityConfigInputSchema.safeParse({
    ...DEFAULT_COMMUNITY_CONFIG,
    defaultPodMinSize: 10,
    defaultPodMaxCapacity: 5,
  });
  assert.equal(bad.success, false);
});

test('firestore.rules defines cross-cohort community rules and preserves isPodLeader isolation', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  for (const snippet of [
    'match /communityConfig/{configId}',
    'match /communityProfiles/{userId}',
    'match /communityPodMemberships/{podId}',
    'match /communityPods/{podId}',
    'match /challengeCompletions/{completionId}',
    'match /reports/{reportId}',
    'match /leaderboardEntries/{userId}',
    'function isActiveCommunityPodMember(podId)',
    'function isCommunityPodLeader(podId)',
    'resource.data.optedIn == true',
  ]) {
    assert.ok(rules.includes(snippet), `Missing expected rules snippet: ${snippet}`);
  }
  assert.ok(rules.includes("'faculty'"));
  assert.ok(rules.includes("'academicInterests'"));
});

test('getInitials generates clean 1-2 character uppercase monograms', () => {
  assert.equal(getInitials('Ada Lovelace'), 'AL');
  assert.equal(getInitials('Scholar 4F2A'), 'S4');
  assert.equal(getInitials('Apex'), 'AP');
  assert.equal(getInitials('   '), 'SP');
});

test('computePodStreakDays computes real consecutive UTC days and never fabricates streaks', () => {
  const ref = new Date('2026-10-10T15:00:00Z');
  assert.equal(computePodStreakDays([], ref), 0);

  // Gap of 2 days -> streak is broken (0)
  assert.equal(
    computePodStreakDays([{ createdAt: new Date('2026-10-08T10:00:00Z') }], ref),
    0,
  );

  // Active yesterday, 2 days ago, and 3 days ago (with duplicate day + Firestore-like seconds timestamp) -> 3
  assert.equal(
    computePodStreakDays(
      [
        { createdAt: { seconds: Math.floor(Date.parse('2026-10-09T09:00:00Z') / 1000) } },
        { createdAt: '2026-10-09T21:00:00Z' },
        { createdAt: new Date('2026-10-08T12:00:00Z') },
        { createdAt: new Date('2026-10-07T08:00:00Z') },
        { createdAt: new Date('2026-10-05T08:00:00Z') }, // gap on Oct 6
      ],
      ref,
    ),
    3,
  );

  // Active today + yesterday -> 2
  assert.equal(
    computePodStreakDays(
      [
        { createdAt: new Date('2026-10-10T01:00:00Z') },
        { createdAt: new Date('2026-10-09T23:00:00Z') },
      ],
      ref,
    ),
    2,
  );
});

test('computePodGoalStats and computeMemberCheckInCounts aggregate visible goals and challenges accurately', () => {
  const stats = computePodGoalStats(
    [
      { id: 'g1', kind: 'goal', isModeratedHidden: false },
      { id: 'c1', kind: 'challenge', isModeratedHidden: false },
      { id: 'g_hidden', kind: 'goal', isModeratedHidden: true },
      { id: 'd1', kind: 'discussion', isModeratedHidden: false },
    ],
    [
      { activityId: 'g1', userId: 'u_me' },
      { activityId: 'g1', userId: 'u_peer' },
      { activityId: 'g_hidden', userId: 'u_me' },
      { activityId: 'd1', userId: 'u_me' },
    ],
    'u_me',
  );

  assert.equal(stats.totalGoals, 2);
  assert.equal(stats.myCompletedGoals, 1);
  assert.equal(stats.completionPercent, 50);
  assert.equal(stats.totalCheckIns, 2);
  assert.equal(stats.myCompletedActivityIds.has('g1'), true);
  assert.equal(stats.myCompletedActivityIds.has('g_hidden'), false);

  const counts = computeMemberCheckInCounts([
    { userId: 'u_me' },
    { userId: 'u_me' },
    { userId: 'u_peer' },
  ]);
  assert.equal(counts.u_me, 2);
  assert.equal(counts.u_peer, 1);
});

