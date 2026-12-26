import type {
  AssignmentSubmission,
  Cohort,
  CohortMembership,
  CompletionRecord,
  DeliveredWeek,
  LearningActivity,
  LiveSession,
  MasteryRecord,
  QuizAttempt,
} from '../types/domain.ts';
import { ActivityType, MasteryStatus, SubmissionStatus } from '../types/domain.ts';
import type { ProgrammeProgressionOverview, WeekGateSummary } from './progressionEngine.ts';

export interface CohortScheduleStats {
  startMs: number | null;
  endMs: number | null;
  totalDays: number | null;
  elapsedDays: number | null;
  remainingDays: number | null;
  elapsedPct: number | null;
  phase: 'upcoming' | 'active' | 'ended' | 'unscheduled';
}

function parseIsoDateMs(raw?: string): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed.length === 10 ? `${trimmed}T00:00:00Z` : trimmed);
  const ms = d.getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Computes deterministic cohort timeline statistics strictly from configured start/end dates.
 * Never fabricates dates or percentages when missing.
 */
export function computeCohortScheduleStats(
  cohort?: Pick<Cohort, 'startDate' | 'endDate' | 'status'> | null,
  nowMs: number = Date.now(),
): CohortScheduleStats {
  const startMs = parseIsoDateMs(cohort?.startDate);
  const endMs = parseIsoDateMs(cohort?.endDate);
  if (startMs === null || endMs === null || endMs <= startMs) {
    return {
      startMs,
      endMs,
      totalDays: null,
      elapsedDays: null,
      remainingDays: null,
      elapsedPct: null,
      phase: 'unscheduled',
    };
  }

  const dayMs = 86_400_000;
  const totalDays = Math.max(1, Math.round((endMs - startMs) / dayMs));
  if (nowMs < startMs) {
    return {
      startMs,
      endMs,
      totalDays,
      elapsedDays: 0,
      remainingDays: totalDays,
      elapsedPct: 0,
      phase: 'upcoming',
    };
  }
  if (nowMs >= endMs) {
    return {
      startMs,
      endMs,
      totalDays,
      elapsedDays: totalDays,
      remainingDays: 0,
      elapsedPct: 100,
      phase: 'ended',
    };
  }
  const elapsedDays = Math.min(totalDays, Math.max(0, Math.floor((nowMs - startMs) / dayMs)));
  const remainingDays = Math.max(0, totalDays - elapsedDays);
  const elapsedPct = Math.round((elapsedDays / totalDays) * 100);
  return {
    startMs,
    endMs,
    totalDays,
    elapsedDays,
    remainingDays,
    elapsedPct,
    phase: 'active',
  };
}

export interface CohortWeeklyFocusSummary {
  focusWeek: WeekGateSummary | null;
  remainingModulesCount: number;
  nextSession: LiveSession | null;
  upcomingAssignment: LearningActivity | null;
  upcomingQuiz: LearningActivity | null;
  completedActivitiesCount: number;
  upcomingActivitiesCount: number;
}

/**
 * Derives the "This Week" Cohort snapshot strictly from real progression, sessions, and activities.
 */
export function buildCohortWeeklyFocus(params: {
  progression: ProgrammeProgressionOverview;
  sessions: LiveSession[];
  activities: LearningActivity[];
  submissions: AssignmentSubmission[];
  quizAttempts: QuizAttempt[];
  nowMs?: number;
}): CohortWeeklyFocusSummary {
  const nowMs = params.nowMs ?? Date.now();
  const focusWeek =
    params.progression.weeks.find((w) => w.isUnlocked && !w.isCompleted) ??
    params.progression.weeks.find((w) => w.weekId === params.progression.currentWeekId) ??
    params.progression.weeks[0] ??
    null;

  const remainingModulesCount = focusWeek
    ? Math.max(0, focusWeek.totalModulesCount - focusWeek.completedModulesCount)
    : 0;

  const publishedSessions = [...params.sessions]
    .filter((s) => s.status !== 'cancelled')
    .sort((a, b) => (a.scheduledAt || '9999').localeCompare(b.scheduledAt || '9999'));

  const nextSession =
    publishedSessions.find((s) => {
      const ms = parseIsoDateMs(s.scheduledAt);
      if (ms === null) return s.status !== 'completed';
      return ms >= nowMs - 3_600_000;
    }) ?? null;

  const submittedIds = new Set(
    params.submissions
      .filter(
        (s) =>
          s.status === SubmissionStatus.SUBMITTED ||
          s.status === SubmissionStatus.UNDER_REVIEW ||
          s.status === SubmissionStatus.RESUBMITTED ||
          s.status === SubmissionStatus.ACCEPTED,
      )
      .map((s) => s.activityId),
  );
  const passedQuizIds = new Set(
    params.quizAttempts.filter((a) => a.passed).map((a) => a.activityId),
  );

  const visibleActivities = params.activities.filter((a) => a.isPublished);
  const weekActivities = focusWeek
    ? visibleActivities.filter((a) => a.weekId === focusWeek.weekId)
    : visibleActivities;

  const isCompletedActivity = (a: LearningActivity): boolean => {
    if (a.activityType === ActivityType.ASSIGNMENT || a.activityType === ActivityType.INTERACTIVE_WORKSHEET) {
      return submittedIds.has(a.id);
    }
    return passedQuizIds.has(a.id);
  };

  const upcomingAssignment =
    weekActivities.find(
      (a) =>
        (a.activityType === ActivityType.ASSIGNMENT || a.activityType === ActivityType.INTERACTIVE_WORKSHEET) &&
        !submittedIds.has(a.id),
    ) ??
    visibleActivities.find(
      (a) =>
        (a.activityType === ActivityType.ASSIGNMENT || a.activityType === ActivityType.INTERACTIVE_WORKSHEET) &&
        !submittedIds.has(a.id),
    ) ??
    null;

  const upcomingQuiz =
    weekActivities.find(
      (a) => a.activityType === ActivityType.QUIZ && !passedQuizIds.has(a.id),
    ) ??
    visibleActivities.find(
      (a) => a.activityType === ActivityType.QUIZ && !passedQuizIds.has(a.id),
    ) ??
    null;

  let completedActivitiesCount = 0;
  let upcomingActivitiesCount = 0;
  for (const act of visibleActivities) {
    if (isCompletedActivity(act)) completedActivitiesCount += 1;
    else upcomingActivitiesCount += 1;
  }

  return {
    focusWeek,
    remainingModulesCount,
    nextSession,
    upcomingAssignment,
    upcomingQuiz,
    completedActivitiesCount,
    upcomingActivitiesCount,
  };
}

export interface CohortMilestoneItem {
  id: string;
  title: string;
  description: string;
  achieved: boolean;
  progressLabel: string;
}

/**
 * Generates honest, privacy-safe Cohort Recognition milestones purely from real student records.
 * Never fabricates badges or exposes private academic risk/CGPA metrics.
 */
export function computeCohortMilestones(params: {
  progression: ProgrammeProgressionOverview;
  completions: CompletionRecord[];
  masteryRecords: MasteryRecord[];
}): CohortMilestoneItem[] {
  const { progression, completions, masteryRecords } = params;
  const totalWeeks = progression.totalWeeks;
  const completedWeeks = progression.completedWeeks;
  const halfTarget = totalWeeks > 0 ? Math.ceil(totalWeeks / 2) : 0;

  const completedModules = progression.weeks.reduce((sum, w) => sum + w.completedModulesCount, 0);
  const totalModules = progression.weeks.reduce((sum, w) => sum + w.totalModulesCount, 0);

  const distinctStudyDays = new Set(
    completions
      .map((c) => {
        const ts = c.createdAt as { toDate?: () => Date; seconds?: number } | Date | undefined;
        let d: Date | null = null;
        if (ts instanceof Date) d = ts;
        else if (ts && typeof ts.toDate === 'function') d = ts.toDate();
        else if (ts && typeof ts.seconds === 'number') d = new Date(ts.seconds * 1000);
        return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
      })
      .filter((k): k is string => Boolean(k)),
  ).size;

  const demonstratedCount = new Set(
    masteryRecords.filter((m) => m.status === MasteryStatus.DEMONSTRATED).map((m) => m.competencyCode),
  ).size;

  return [
    {
      id: 'first_week',
      title: 'First Week Completed',
      description: 'Complete every required module and assessment in any week.',
      achieved: completedWeeks >= 1,
      progressLabel: `${Math.min(completedWeeks, 1)} / 1 week`,
    },
    {
      id: 'module_momentum',
      title: 'Module Momentum',
      description: 'Complete 4 weekly learning modules including their assessments.',
      achieved: completedModules >= 4,
      progressLabel: totalModules > 0 ? `${Math.min(completedModules, 4)} / 4 modules (${completedModules} total)` : `${completedModules} / 4 modules`,
    },
    {
      id: 'study_consistency',
      title: 'Consistent Scholar',
      description: 'Record verified learning activity on 5 distinct days.',
      achieved: distinctStudyDays >= 5,
      progressLabel: `${Math.min(distinctStudyDays, 5)} / 5 days`,
    },
    {
      id: 'halfway_mark',
      title: 'Mid-Programme Milestone',
      description: 'Complete at least half of all published weeks in your cohort programme.',
      achieved: halfTarget > 0 && completedWeeks >= halfTarget,
      progressLabel: halfTarget > 0 ? `${completedWeeks} / ${halfTarget} weeks` : 'Awaiting published weeks',
    },
    {
      id: 'verified_mastery',
      title: 'Verified Mastery Demonstrated',
      description: 'Earn Demonstrated status on at least one programme competency through rubric evaluation.',
      achieved: demonstratedCount >= 1,
      progressLabel: `${demonstratedCount} demonstrated`,
    },
    {
      id: 'programme_complete',
      title: 'Programme Journey Complete',
      description: 'Meet progression requirements across every week of your assigned programme version.',
      achieved: progression.programmeCompleted && totalWeeks > 0,
      progressLabel: totalWeeks > 0 ? `${completedWeeks} / ${totalWeeks} weeks` : 'Awaiting published weeks',
    },
  ];
}

export interface StaffCohortDeliverySummary {
  activeStudentsCount: number;
  activeCoachesCount: number;
  activeFacilitatorsCount: number;
  activeAssessorsCount: number;
  capacity: number | null;
  capacityUtilizationPct: number | null;
  releasedWeeksCount: number;
  totalDeliveredWeeksCount: number;
  publishedSessionsCount: number;
}

/**
 * Summarizes cohort delivery readiness and enrolment capacity for Staff/Coach and Admin workspaces.
 */
export function computeStaffCohortDeliverySummary(params: {
  cohort?: Pick<Cohort, 'capacity'> | null;
  roster: CohortMembership[];
  deliveredWeeks: DeliveredWeek[];
  sessions: LiveSession[];
}): StaffCohortDeliverySummary {
  const active = params.roster.filter((m) => m.status === 'active');
  const activeStudentsCount = active.filter((m) => m.roleInCohort === 'student').length;
  const activeCoachesCount = active.filter((m) => m.roleInCohort === 'coach').length;
  const activeFacilitatorsCount = active.filter((m) => m.roleInCohort === 'facilitator').length;
  const activeAssessorsCount = active.filter((m) => m.roleInCohort === 'assessor').length;
  const capacity = typeof params.cohort?.capacity === 'number' && params.cohort.capacity > 0 ? params.cohort.capacity : null;
  const capacityUtilizationPct = capacity ? Math.min(100, Math.round((activeStudentsCount / capacity) * 100)) : null;

  return {
    activeStudentsCount,
    activeCoachesCount,
    activeFacilitatorsCount,
    activeAssessorsCount,
    capacity,
    capacityUtilizationPct,
    releasedWeeksCount: params.deliveredWeeks.filter((w) => w.isReleased).length,
    totalDeliveredWeeksCount: params.deliveredWeeks.length,
    publishedSessionsCount: params.sessions.filter((s) => s.status !== 'cancelled').length,
  };
}
