import type {
  AssignmentSubmission,
  CompletionRecord,
  DeliveredBlock,
  DeliveredWeek,
  LearningActivity,
  MasteryRecord,
  QuizAttempt,
  WeekAvailabilityState,
  WeekModule,
  WeekProgressionPolicy,
} from '../types/domain.ts';
import { ActivityType, MasteryStatus, SubmissionStatus } from '../types/domain.ts';
import { isWeekReleasedForCohort } from './engine.ts';

export const DEFAULT_WEEK_MODULES: ReadonlyArray<WeekModule> = [
  {
    id: 'mod_1',
    orderIndex: 1,
    title: 'Module 1',
    description: '',
    estimatedMinutes: 0,
    requiresAssessment: true,
    minPassPct: 60,
    sequentialUnlock: true,
  },
  {
    id: 'mod_2',
    orderIndex: 2,
    title: 'Module 2',
    description: '',
    estimatedMinutes: 0,
    requiresAssessment: true,
    minPassPct: 60,
    sequentialUnlock: true,
  },
  {
    id: 'mod_3',
    orderIndex: 3,
    title: 'Module 3',
    description: '',
    estimatedMinutes: 0,
    requiresAssessment: true,
    minPassPct: 60,
    sequentialUnlock: true,
  },
  {
    id: 'mod_4',
    orderIndex: 4,
    title: 'Module 4',
    description: '',
    estimatedMinutes: 0,
    requiresAssessment: true,
    minPassPct: 60,
    sequentialUnlock: true,
  },
];

/**
 * Returns the week's configured editable modules sorted by orderIndex.
 * Defaults cleanly to 4 neutral slots (Module 1–4) when none have been customized yet,
 * without hardcoding any lesson titles, descriptions, or assessment questions.
 */
export function resolveWeekModules(week?: { modules?: WeekModule[] } | null): WeekModule[] {
  const raw = Array.isArray(week?.modules) ? week.modules : [];
  if (raw.length === 0) {
    return DEFAULT_WEEK_MODULES.map((m) => ({ ...m }));
  }
  return [...raw]
    .filter((m) => m && typeof m.id === 'string' && m.id.trim().length > 0)
    .sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0))
    .map((m, idx) => ({
      id: m.id.trim(),
      orderIndex: typeof m.orderIndex === 'number' && Number.isFinite(m.orderIndex) ? m.orderIndex : idx + 1,
      title: m.title?.trim() || `Module ${idx + 1}`,
      description: m.description ?? '',
      estimatedMinutes:
        typeof m.estimatedMinutes === 'number' && Number.isFinite(m.estimatedMinutes)
          ? Math.max(0, Math.round(m.estimatedMinutes))
          : 0,
      requiresAssessment: m.requiresAssessment !== false,
      minPassPct:
        typeof m.minPassPct === 'number' && Number.isFinite(m.minPassPct)
          ? Math.max(0, Math.min(100, Math.round(m.minPassPct)))
          : 60,
      sequentialUnlock: m.sequentialUnlock !== false,
    }));
}

export type ModuleProgressState =
  | 'completed'
  | 'assessment_passed'
  | 'current_unlocked'
  | 'available_not_started'
  | 'awaiting_assessment'
  | 'awaiting_review'
  | 'assessment_failed'
  | 'locked';

export const MODULE_STATE_LABELS: Record<ModuleProgressState, string> = {
  completed: 'Completed',
  assessment_passed: 'Assessment passed',
  current_unlocked: 'In progress',
  available_not_started: 'Not started',
  awaiting_assessment: 'Quiz ready',
  awaiting_review: 'Awaiting review',
  assessment_failed: 'Needs retry',
  locked: 'Locked',
};

export interface ModuleGateSummary {
  moduleId: string;
  orderIndex: number;
  title: string;
  description: string;
  estimatedMinutes: number;
  isUnlocked: boolean;
  isCompleted: boolean;
  state: ModuleProgressState;
  stateLabel: string;
  lockReason: string | null;
  blocksCount: number;
  completedBlocksCount: number;
  requiredBlocksCount: number;
  completedRequiredBlocksCount: number;
  requiresAssessment: boolean;
  assessment: {
    activityId: string | null;
    activityType: ActivityType | null;
    title: string | null;
    requiredPassPct: number | null;
    attemptsCount: number;
    maxAttempts: number | null;
    bestScorePct: number | null;
    passed: boolean;
    pendingManualReview: boolean;
    awaitingSubmissionReview: boolean;
  };
  unmetRequirements: string[];
}

export const DEFAULT_WEEK_PROGRESSION_POLICY: WeekProgressionPolicy = {
  enabled: true,
  sequentialUnlock: true,
  requireAllBlocks: false,
  requiredActivityIds: [],
  requireQuizPass: true,
  minQuizPassPct: 60,
  requireApprovedAssignment: false,
  requiredAssignmentIds: [],
  requireMasteryCompetencyCodes: [],
};

export function resolveEffectivePolicy(week: DeliveredWeek): WeekProgressionPolicy {
  if (!week.progressionPolicy) {
    return { ...DEFAULT_WEEK_PROGRESSION_POLICY };
  }
  return {
    enabled: week.progressionPolicy.enabled !== false,
    sequentialUnlock: week.progressionPolicy.sequentialUnlock !== false,
    requireAllBlocks: Boolean(week.progressionPolicy.requireAllBlocks),
    requiredActivityIds: week.progressionPolicy.requiredActivityIds ?? [],
    requireQuizPass: week.progressionPolicy.requireQuizPass !== false,
    quizActivityId: week.progressionPolicy.quizActivityId,
    minQuizPassPct:
      typeof week.progressionPolicy.minQuizPassPct === 'number' &&
      Number.isFinite(week.progressionPolicy.minQuizPassPct)
        ? Math.max(0, Math.min(100, week.progressionPolicy.minQuizPassPct))
        : 60,
    requireApprovedAssignment: Boolean(week.progressionPolicy.requireApprovedAssignment),
    requiredAssignmentIds: week.progressionPolicy.requiredAssignmentIds ?? [],
    requireMasteryCompetencyCodes: week.progressionPolicy.requireMasteryCompetencyCodes ?? [],
  };
}

export const WEEK_STATE_LABELS: Record<WeekAvailabilityState, string> = {
  completed: 'Completed',
  current_unlocked: 'Current and unlocked',
  available_not_started: 'Available but not started',
  locked: 'Locked',
  awaiting_assessment: 'Awaiting assessment',
  assessment_failed: 'Assessment failed',
  assessment_passed: 'Assessment passed',
  awaiting_scheduled_release: 'Awaiting scheduled release',
};

export interface WeekGateSummary {
  weekId: string;
  weekNumber: number;
  title: string;
  isScheduleReleased: boolean;
  isUnlocked: boolean;
  isCompleted: boolean;
  state: WeekAvailabilityState;
  stateLabel: string;
  lockReason: string | null;
  blockingWeekId: string | null;
  blockingWeekNumber: number | null;
  unlockRequirementLabel: string;
  requiredPassPct: number | null;
  modules: ModuleGateSummary[];
  completedModulesCount: number;
  totalModulesCount: number;
  currentModuleId: string | null;
  quizSummary: {
    hasRequiredQuiz: boolean;
    quizActivityId: string | null;
    quizTitle: string | null;
    attemptsCount: number;
    maxAttempts: number | null;
    bestScorePct: number | null;
    passed: boolean;
    pendingManualReview: boolean;
  };
  evidenceSummary: {
    videoEngagementCount: number;
    completedActivitiesCount: number;
    quizPassed: boolean;
    assignmentApproved: boolean;
    masteryDemonstratedCount: number;
    masteryRequiredCount: number;
    weekCompleted: boolean;
  };
  unmetRequirements: string[];
}

export interface ProgrammeProgressionOverview {
  totalWeeks: number;
  completedWeeks: number;
  unlockedWeeks: number;
  lockedWeeks: number;
  awaitingScheduleWeeks: number;
  currentWeekId: string | null;
  currentWeekNumber: number | null;
  overallProgressPct: number;
  programmeCompleted: boolean;
  weeks: WeekGateSummary[];
}

export interface EvaluateProgressionInput {
  weeks: DeliveredWeek[];
  blocksByWeek?: Record<string, DeliveredBlock[]>;
  activities: LearningActivity[];
  completions: CompletionRecord[];
  quizAttempts: QuizAttempt[];
  submissions: AssignmentSubmission[];
  masteryRecords: MasteryRecord[];
  nowMs?: number;
}

function attemptPct(attempt: QuizAttempt): number {
  const max = Math.max(1, attempt.maxScore);
  return Math.round((Math.max(0, attempt.autoScore) / max) * 100);
}

/**
 * Pure deterministic sequential curriculum progression evaluator (Part A1–A9 + 4-Module Weekly Structure).
 *
 * Enforces:
 * 1. Cohort-specific scheduled release (`isReleased` + `releaseAt <= now`).
 * 2. Sequential progression gates from prior weeks.
 * 3. Per-module sequence inside each week (Module 1 → 2 → 3 → 4): Learning Content → Assessment.
 *
 * Strictly separates:
 * - Video engagement / content completions (never prove mastery or auto-pass assessments)
 * - Quiz pass / failure / manual review pending (subjective work never auto-passes)
 * - Assignment approval (human-reviewed ACCEPTED only)
 * - Competency mastery (assessor-verified rubric evaluation only)
 */
export function evaluateProgrammeProgression(
  input: EvaluateProgressionInput,
): ProgrammeProgressionOverview {
  const nowMs = input.nowMs ?? Date.now();
  const sortedWeeks = [...input.weeks].sort((a, b) => a.weekNumber - b.weekNumber);

  const completedBlockIds = new Set(input.completions.map((c) => c.blockId));
  const demonstratedCodes = new Set(
    input.masteryRecords
      .filter(
        (m) =>
          m.status === MasteryStatus.DEMONSTRATED ||
          m.status === MasteryStatus.RETAINED ||
          m.status === MasteryStatus.TRANSFERRED,
      )
      .map((m) => m.competencyCode),
  );

  const summaries: WeekGateSummary[] = [];
  let priorWeeksSatisfied = true;
  let priorBlockingWeek: WeekGateSummary | null = null;
  let assignedCurrent = false;

  for (const week of sortedWeeks) {
    const policy = resolveEffectivePolicy(week);
    const isScheduleReleased = isWeekReleasedForCohort(week, new Date(nowMs));
    const weekActivities = input.activities.filter(
      (a) => a.weekId === week.weekId && a.isPublished,
    );
    const weekQuizzes = weekActivities.filter((a) => a.activityType === ActivityType.QUIZ);
    const weekAssignments = weekActivities.filter((a) => a.activityType === ActivityType.ASSIGNMENT);
    const weekBlocks = input.blocksByWeek?.[week.weekId] ?? [];
    const requiredBlocks = weekBlocks.filter((b) => b.required && b.isReleased);

    // Check if this week has module-level assessments attached
    const configuredModules = resolveWeekModules(week);
    const moduleAssignedActivities = weekActivities.filter(
      (a) => typeof a.moduleId === 'string' && a.moduleId.trim().length > 0,
    );
    const hasModuleAssessments = moduleAssignedActivities.length > 0;

    // Determine week-level target quiz (used for legacy weeks or explicit policy.quizActivityId)
    const configuredQuiz = policy.quizActivityId
      ? weekQuizzes.find((q) => q.id === policy.quizActivityId) ?? null
      : !hasModuleAssessments
        ? weekQuizzes[0] ?? null
        : null;
    const hasRequiredQuiz = Boolean(policy.enabled && policy.requireQuizPass && configuredQuiz);
    const quizAttemptsForTarget = configuredQuiz
      ? input.quizAttempts.filter((qa) => qa.activityId === configuredQuiz.id)
      : input.quizAttempts.filter((qa) => qa.weekId === week.weekId);

    const pendingManualReview = quizAttemptsForTarget.some((qa) => qa.requiresManualReview);
    const bestScorePct =
      quizAttemptsForTarget.length > 0
        ? Math.max(...quizAttemptsForTarget.map((qa) => attemptPct(qa)))
        : null;

    // A quiz attempt alone NEVER unlocks next week — must satisfy BOTH `passed` flag AND configured minQuizPassPct
    const quizPassed = configuredQuiz
      ? quizAttemptsForTarget.some((qa) => {
          if (qa.requiresManualReview) return false;
          const pct = attemptPct(qa);
          const meetsPct = pct >= policy.minQuizPassPct;
          const meetsActivityPass =
            typeof configuredQuiz.passScore === 'number' && configuredQuiz.passScore > 0
              ? qa.autoScore >= configuredQuiz.passScore
              : true;
          return (qa.passed && meetsPct) || (meetsPct && meetsActivityPass);
        })
      : false;

    // Required blocks check
    const missingRequiredBlocks =
      policy.enabled && policy.requireAllBlocks
        ? requiredBlocks.filter((b) => !completedBlockIds.has(b.blockId))
        : [];

    // Required assignments check (human-reviewed ACCEPTED status; submitting alone NEVER auto-passes)
    const targetAssignments =
      policy.requiredAssignmentIds && policy.requiredAssignmentIds.length > 0
        ? weekAssignments.filter((a) => policy.requiredAssignmentIds!.includes(a.id))
        : policy.requireApprovedAssignment
          ? weekAssignments
          : [];
    const unapprovedAssignments = targetAssignments.filter((asmt) => {
      const sub = input.submissions.find((s) => s.activityId === asmt.id);
      return !sub || sub.status !== SubmissionStatus.ACCEPTED;
    });

    // Optional mastery gate
    const requiredMasteryCodes = policy.requireMasteryCompetencyCodes ?? [];
    const unmetMasteryCodes = requiredMasteryCodes.filter((code) => !demonstratedCodes.has(code));

    // Required activity IDs check (quiz must pass, assignment must be accepted, worksheet must exist)
    const requiredActivityIds = policy.requiredActivityIds ?? [];
    const unmetActivityIds = requiredActivityIds.filter((actId) => {
      const act = weekActivities.find((a) => a.id === actId);
      if (!act) return false;
      if (act.activityType === ActivityType.QUIZ) {
        return !input.quizAttempts.some(
          (qa) => qa.activityId === actId && !qa.requiresManualReview && attemptPct(qa) >= policy.minQuizPassPct,
        );
      }
      if (act.activityType === ActivityType.ASSIGNMENT) {
        return !input.submissions.some(
          (s) => s.activityId === actId && s.status === SubmissionStatus.ACCEPTED,
        );
      }
      return !completedBlockIds.has(actId);
    });

    // Determine week-level unlock gate first (used to derive module unlock states)
    const sequentialBlocked = policy.sequentialUnlock && !priorWeeksSatisfied;
    const isUnlocked = isScheduleReleased && !sequentialBlocked;

    // Evaluate each of the editable modules inside this week (default 4: mod_1..mod_4)
    const moduleSummaries: ModuleGateSummary[] = [];
    let priorModulesSatisfied = isUnlocked;
    let blockingModuleTitle: string | null = null;
    let assignedCurrentModule = false;

    for (const mod of configuredModules) {
      const modBlocks = weekBlocks.filter((b) => b.moduleId === mod.id && b.isReleased);
      const completedModBlocks = modBlocks.filter((b) => completedBlockIds.has(b.blockId));
      const reqModBlocks = modBlocks.filter((b) => b.required);
      const completedReqModBlocks = reqModBlocks.filter((b) => completedBlockIds.has(b.blockId));
      const missingReqModBlocksCount = reqModBlocks.length - completedReqModBlocks.length;

      const modActs = moduleAssignedActivities.filter((a) => a.moduleId === mod.id);
      const modQuiz = modActs.find((a) => a.activityType === ActivityType.QUIZ) ?? null;
      const modAsmt = modActs.find((a) => a.activityType === ActivityType.ASSIGNMENT) ?? null;
      const primaryModAct = modQuiz ?? modAsmt ?? modActs[0] ?? null;

      const modPassPct = mod.minPassPct ?? policy.minQuizPassPct;

      let modAttemptsCount = 0;
      let modMaxAttempts: number | null = primaryModAct?.maxAttempts ?? null;
      let modBestScorePct: number | null = null;
      let modPassed = false;
      let modPendingManualReview = false;
      let modAwaitingSubmissionReview = false;

      if (modQuiz) {
        const modAttempts = input.quizAttempts.filter((qa) => qa.activityId === modQuiz.id);
        modAttemptsCount = modAttempts.length;
        modPendingManualReview = modAttempts.some((qa) => qa.requiresManualReview);
        modBestScorePct =
          modAttempts.length > 0 ? Math.max(...modAttempts.map((qa) => attemptPct(qa))) : null;
        modPassed = modAttempts.some((qa) => {
          if (qa.requiresManualReview) return false;
          const pct = attemptPct(qa);
          const meetsPct = pct >= modPassPct;
          const meetsActivityPass =
            typeof modQuiz.passScore === 'number' && modQuiz.passScore > 0
              ? qa.autoScore >= modQuiz.passScore
              : true;
          return (qa.passed && meetsPct) || (meetsPct && meetsActivityPass);
        });
      } else if (modAsmt) {
        const sub = input.submissions.find((s) => s.activityId === modAsmt.id);
        modAttemptsCount = sub ? sub.attemptNumber : 0;
        modAwaitingSubmissionReview = Boolean(
          sub &&
            sub.status !== SubmissionStatus.ACCEPTED &&
            sub.status !== SubmissionStatus.DRAFT &&
            sub.status !== SubmissionStatus.REVISION_REQUESTED,
        );
        modPassed = Boolean(sub && sub.status === SubmissionStatus.ACCEPTED);
      }

      const modUnmet: string[] = [];
      if (missingReqModBlocksCount > 0) {
        modUnmet.push(
          `Complete ${missingReqModBlocksCount} required lesson${missingReqModBlocksCount === 1 ? '' : 's'}`,
        );
      }
      if (primaryModAct && mod.requiresAssessment && !modPassed) {
        if (modPendingManualReview || modAwaitingSubmissionReview) {
          modUnmet.push(`${primaryModAct.title} awaiting review`);
        } else if (modQuiz) {
          modUnmet.push(`Pass ${modQuiz.title} (min ${modPassPct}%)`);
        } else if (modAsmt) {
          modUnmet.push(`Receive approval on ${modAsmt.title}`);
        }
      }

      const hasModEvidence =
        completedModBlocks.length > 0 || modAttemptsCount > 0;
      const modCompleted =
        modUnmet.length === 0 &&
        (primaryModAct ? modPassed : reqModBlocks.length > 0 ? missingReqModBlocksCount === 0 : completedModBlocks.length > 0);

      const modSeqBlocked = (mod.sequentialUnlock !== false) && !priorModulesSatisfied;
      const modIsUnlocked = isUnlocked && !modSeqBlocked;

      let modState: ModuleProgressState;
      let modLockReason: string | null = null;
      if (!isUnlocked) {
        modState = 'locked';
        modLockReason = !isScheduleReleased
          ? `Week ${week.weekNumber} releases on ${week.releaseAt ? week.releaseAt.slice(0, 10) : 'a future date'}.`
          : `Unlock Week ${week.weekNumber} first to access ${mod.title}.`;
      } else if (modSeqBlocked) {
        modState = 'locked';
        modLockReason = `Complete ${blockingModuleTitle ?? 'the previous module'} and pass its required assessment to unlock ${mod.title}.`;
      } else if (modCompleted) {
        modState = 'completed';
      } else if (primaryModAct && modPassed) {
        modState = 'assessment_passed';
      } else if (modPendingManualReview || modAwaitingSubmissionReview) {
        modState = 'awaiting_review';
      } else if (modQuiz && modAttemptsCount > 0 && !modPassed) {
        modState = 'assessment_failed';
      } else if (primaryModAct && missingReqModBlocksCount === 0 && completedModBlocks.length > 0) {
        modState = 'awaiting_assessment';
      } else if (!hasModEvidence && !assignedCurrentModule) {
        modState = 'current_unlocked';
        assignedCurrentModule = true;
      } else if (!hasModEvidence) {
        modState = 'available_not_started';
      } else {
        modState = 'current_unlocked';
        assignedCurrentModule = true;
      }

      moduleSummaries.push({
        moduleId: mod.id,
        orderIndex: mod.orderIndex,
        title: mod.title,
        description: mod.description ?? '',
        estimatedMinutes: mod.estimatedMinutes ?? 0,
        isUnlocked: modIsUnlocked,
        isCompleted: modCompleted,
        state: modState,
        stateLabel: MODULE_STATE_LABELS[modState],
        lockReason: modLockReason,
        blocksCount: modBlocks.length,
        completedBlocksCount: completedModBlocks.length,
        requiredBlocksCount: reqModBlocks.length,
        completedRequiredBlocksCount: completedReqModBlocks.length,
        requiresAssessment: Boolean(mod.requiresAssessment),
        assessment: {
          activityId: primaryModAct?.id ?? null,
          activityType: primaryModAct?.activityType ?? null,
          title: primaryModAct?.title ?? null,
          requiredPassPct: primaryModAct && modQuiz ? modPassPct : null,
          attemptsCount: modAttemptsCount,
          maxAttempts: modMaxAttempts,
          bestScorePct: modBestScorePct,
          passed: modPassed,
          pendingManualReview: modPendingManualReview,
          awaitingSubmissionReview: modAwaitingSubmissionReview,
        },
        unmetRequirements: modUnmet,
      });

      const satisfiesNextModule =
        modIsUnlocked &&
        (modCompleted ||
          (!primaryModAct && missingReqModBlocksCount === 0 && modBlocks.length === 0));
      if (mod.sequentialUnlock !== false && !satisfiesNextModule && priorModulesSatisfied) {
        priorModulesSatisfied = false;
        blockingModuleTitle = mod.title;
      }
    }

    const completedModulesCount = moduleSummaries.filter((m) => m.isCompleted).length;
    const totalModulesCount = moduleSummaries.length;
    const currentModule =
      moduleSummaries.find((m) => m.isUnlocked && !m.isCompleted) ??
      moduleSummaries.find((m) => m.isUnlocked) ??
      moduleSummaries[0] ??
      null;

    // Aggregate week-level unmet requirements
    const unmetRequirements: string[] = [];
    if (missingRequiredBlocks.length > 0) {
      unmetRequirements.push(
        `Complete ${missingRequiredBlocks.length} remaining required lesson block${missingRequiredBlocks.length === 1 ? '' : 's'}`,
      );
    }

    if (hasModuleAssessments) {
      const pendingModuleAssessments = moduleSummaries.filter(
        (m) => m.assessment.activityId && m.requiresAssessment && !m.assessment.passed,
      );
      for (const pm of pendingModuleAssessments) {
        if (pm.assessment.pendingManualReview || pm.assessment.awaitingSubmissionReview) {
          unmetRequirements.push(`${pm.title}: ${pm.assessment.title} awaiting review`);
        } else {
          unmetRequirements.push(
            `${pm.title}: Pass ${pm.assessment.title}${pm.assessment.requiredPassPct != null ? ` (min ${pm.assessment.requiredPassPct}%)` : ''}`,
          );
        }
      }
    } else if (hasRequiredQuiz && !quizPassed) {
      if (pendingManualReview) {
        unmetRequirements.push('Quiz awaiting assessor review for short-answer items');
      } else {
        unmetRequirements.push(
          `Pass ${configuredQuiz?.title ?? `Week ${week.weekNumber} Quiz`} (min ${policy.minQuizPassPct}%)`,
        );
      }
    }

    if (unapprovedAssignments.length > 0) {
      unmetRequirements.push(
        `Receive approved review for ${unapprovedAssignments.map((a) => a.title).join(', ')}`,
      );
    }
    if (unmetMasteryCodes.length > 0) {
      unmetRequirements.push(
        `Demonstrate assessor-verified mastery for ${unmetMasteryCodes.join(', ')}`,
      );
    }
    if (unmetActivityIds.length > 0) {
      unmetRequirements.push('Complete remaining required week activities');
    }

    const weekCompleted =
      unmetRequirements.length === 0 &&
      (hasModuleAssessments ||
        hasRequiredQuiz ||
        targetAssignments.length > 0 ||
        requiredBlocks.length > 0 ||
        requiredMasteryCodes.length > 0 ||
        weekBlocks.some((b) => completedBlockIds.has(b.blockId)) ||
        input.completions.some((c) => c.weekId === week.weekId) ||
        quizAttemptsForTarget.length > 0);
    const hasEngagement =
      input.completions.some((c) => c.weekId === week.weekId) ||
      quizAttemptsForTarget.length > 0 ||
      input.quizAttempts.some((qa) => qa.weekId === week.weekId) ||
      input.submissions.some((s) => s.weekId === week.weekId);
    const videoEngagementCount = input.completions.filter(
      (c) => c.weekId === week.weekId && c.blockType === 'video',
    ).length;
    const completedActivitiesCount = input.completions.filter((c) => c.weekId === week.weekId).length;
    const assignmentApproved =
      targetAssignments.length > 0 ? unapprovedAssignments.length === 0 : false;

    const moduleAssessmentsPassedAll = hasModuleAssessments
      ? moduleSummaries
          .filter((m) => m.assessment.activityId && m.requiresAssessment)
          .every((m) => m.assessment.passed)
      : false;
    const moduleAnyPendingReview = hasModuleAssessments
      ? moduleSummaries.some(
          (m) => m.assessment.pendingManualReview || m.assessment.awaitingSubmissionReview,
        )
      : false;
    const moduleAnyFailed = hasModuleAssessments
      ? moduleSummaries.some((m) => m.state === 'assessment_failed')
      : false;

    const unlockRequirementLabel = hasModuleAssessments
      ? `Complete ${totalModulesCount} weekly modules and pass each required module assessment`
      : hasRequiredQuiz
        ? `Pass ${configuredQuiz?.title ?? `Week ${week.weekNumber} Quiz`} (${policy.minQuizPassPct}% minimum)`
        : targetAssignments.length > 0
          ? `Receive approved review on ${targetAssignments[0].title}`
          : missingRequiredBlocks.length > 0
            ? 'Complete all required lesson activities'
            : 'Complete week activities';

    let state: WeekAvailabilityState;
    let lockReason: string | null = null;
    let blockingWeekId: string | null = null;
    let blockingWeekNumber: number | null = null;

    if (!isScheduleReleased) {
      state = 'awaiting_scheduled_release';
      const dateStr = week.releaseAt ? week.releaseAt.slice(0, 10) : 'a future date';
      lockReason = `Scheduled to release for your cohort on ${dateStr}.`;
    } else if (sequentialBlocked) {
      state = 'locked';
      const prevNum = priorBlockingWeek?.weekNumber ?? Math.max(1, week.weekNumber - 1);
      blockingWeekId = priorBlockingWeek?.weekId ?? null;
      blockingWeekNumber = prevNum;
      const prevHasModuleGate = Boolean(
        priorBlockingWeek?.modules.some((m) => m.assessment.activityId && m.requiresAssessment && !m.assessment.passed),
      );
      if (prevHasModuleGate) {
        lockReason = `Complete Week ${prevNum} and pass its required module assessments to unlock Week ${week.weekNumber}.`;
      } else if (priorBlockingWeek?.requiredPassPct != null) {
        lockReason = `Complete Week ${prevNum} and pass its required assessment (minimum ${priorBlockingWeek.requiredPassPct}%) to unlock Week ${week.weekNumber}.`;
      } else if (priorBlockingWeek && priorBlockingWeek.unmetRequirements.length > 0) {
        lockReason = `Complete Week ${prevNum} (${priorBlockingWeek.unmetRequirements[0]}) to unlock Week ${week.weekNumber}.`;
      } else {
        lockReason = `Complete Week ${prevNum}'s activities to unlock Week ${week.weekNumber}.`;
      }
    } else if (weekCompleted) {
      state = 'completed';
    } else if (hasModuleAssessments && moduleAssessmentsPassedAll) {
      state = 'assessment_passed';
    } else if (hasRequiredQuiz && quizPassed) {
      state = 'assessment_passed';
    } else if (
      (hasModuleAssessments && moduleAnyPendingReview) ||
      (hasRequiredQuiz && quizAttemptsForTarget.length > 0 && pendingManualReview)
    ) {
      state = 'awaiting_assessment';
    } else if (
      (hasModuleAssessments && moduleAnyFailed) ||
      (hasRequiredQuiz && quizAttemptsForTarget.length > 0 && !quizPassed)
    ) {
      state = 'assessment_failed';
    } else if (hasRequiredQuiz && missingRequiredBlocks.length === 0 && hasEngagement) {
      state = 'awaiting_assessment';
    } else if (!hasEngagement && !assignedCurrent) {
      state = 'current_unlocked';
      assignedCurrent = true;
    } else if (!hasEngagement) {
      state = 'available_not_started';
    } else {
      state = 'current_unlocked';
      assignedCurrent = true;
    }

    const summary: WeekGateSummary = {
      weekId: week.weekId,
      weekNumber: week.weekNumber,
      title: week.title,
      isScheduleReleased,
      isUnlocked,
      isCompleted: weekCompleted,
      state,
      stateLabel: WEEK_STATE_LABELS[state],
      lockReason,
      blockingWeekId,
      blockingWeekNumber,
      unlockRequirementLabel,
      requiredPassPct: hasRequiredQuiz ? policy.minQuizPassPct : null,
      modules: moduleSummaries,
      completedModulesCount,
      totalModulesCount,
      currentModuleId: currentModule?.moduleId ?? null,
      quizSummary: {
        hasRequiredQuiz: hasRequiredQuiz || hasModuleAssessments,
        quizActivityId: configuredQuiz?.id ?? null,
        quizTitle: configuredQuiz?.title ?? null,
        attemptsCount: quizAttemptsForTarget.length,
        maxAttempts: configuredQuiz?.maxAttempts ?? null,
        bestScorePct,
        passed: hasModuleAssessments ? moduleAssessmentsPassedAll : quizPassed,
        pendingManualReview: hasModuleAssessments ? moduleAnyPendingReview : pendingManualReview,
      },
      evidenceSummary: {
        videoEngagementCount,
        completedActivitiesCount,
        quizPassed: hasModuleAssessments ? moduleAssessmentsPassedAll : quizPassed,
        assignmentApproved,
        masteryDemonstratedCount: requiredMasteryCodes.filter((c) => demonstratedCodes.has(c)).length,
        masteryRequiredCount: requiredMasteryCodes.length,
        weekCompleted,
      },
      unmetRequirements,
    };

    summaries.push(summary);

    // Update sequential gate for subsequent weeks
    if (policy.enabled && policy.sequentialUnlock) {
      const satisfiesGateForNext =
        isScheduleReleased &&
        isUnlocked &&
        (weekCompleted ||
          (!hasModuleAssessments &&
            !hasRequiredQuiz &&
            unapprovedAssignments.length === 0 &&
            unmetMasteryCodes.length === 0 &&
            missingRequiredBlocks.length === 0 &&
            unmetActivityIds.length === 0 &&
            weekBlocks.length > 0));
      if (!satisfiesGateForNext && priorWeeksSatisfied) {
        priorWeeksSatisfied = false;
        priorBlockingWeek = summary;
      }
    }
  }

  const completedWeeks = summaries.filter((w) => w.isCompleted).length;
  const unlockedWeeks = summaries.filter((w) => w.isUnlocked).length;
  const awaitingScheduleWeeks = summaries.filter((w) => !w.isScheduleReleased).length;
  const lockedWeeks = summaries.filter((w) => w.isScheduleReleased && !w.isUnlocked).length;
  const currentWeek =
    summaries.find((w) => w.isUnlocked && !w.isCompleted) ??
    summaries.find((w) => w.isUnlocked) ??
    summaries[0] ??
    null;
  const totalWeeks = summaries.length;
  const overallProgressPct = totalWeeks > 0 ? Math.round((completedWeeks / totalWeeks) * 100) : 0;

  return {
    totalWeeks,
    completedWeeks,
    unlockedWeeks,
    lockedWeeks,
    awaitingScheduleWeeks,
    currentWeekId: currentWeek?.weekId ?? null,
    currentWeekNumber: currentWeek?.weekNumber ?? null,
    overallProgressPct,
    programmeCompleted: totalWeeks > 0 && completedWeeks === totalWeeks,
    weeks: summaries,
  };
}
