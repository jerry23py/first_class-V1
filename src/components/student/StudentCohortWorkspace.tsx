import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  GraduationCap,
  Lock,
  Radio,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  Users,
} from 'lucide-react';
import {
  buildCohortWeeklyFocus,
  computeCohortMilestones,
  computeCohortScheduleStats,
} from '../../domain/cohortEngine.ts';
import {
  buildAnonymousAlias,
  DEFAULT_COMMUNITY_CONFIG,
  getInitials,
  rankLeaderboardEntries,
} from '../../domain/communityEngine.ts';
import { isSafeMeetingLink } from '../../domain/livePodsEngine.ts';
import { buildIcsEventContent } from '../../domain/modulesEngine.ts';
import type {
  ModuleProgressState,
  ProgrammeProgressionOverview,
  WeekGateSummary,
} from '../../domain/progressionEngine.ts';
import {
  getCommunityConfig,
  getCommunityProfile,
  listOptedInLeaderboardEntries,
  saveCommunityProfile,
  syncMyLeaderboardEntry,
} from '../../services/communityService.ts';
import { getCohortById, listCohortCoaches } from '../../services/firestoreService.ts';
import {
  listLiveSessionsForCohort,
  listMyAttendanceForSession,
} from '../../services/livePodsService.ts';
import {
  ACTIVITY_TYPE_LABELS,
  ActivityType,
  ATTENDANCE_STATUS_LABELS,
  SESSION_TYPE_LABELS,
  SubmissionStatus,
  type AssignmentSubmission,
  type AttendanceRecord,
  type Cohort,
  type CohortMembership,
  type CommunityConfig,
  type CommunityProfile,
  type CompletionRecord,
  type DeliveredWeek,
  type LeaderboardEntry,
  type LearningActivity,
  type LiveSession,
  type MasteryRecord,
  type QuizAttempt,
  type UserEnrollment,
  type UserProfile,
} from '../../types/domain.ts';

interface StudentCohortWorkspaceProps {
  user: UserProfile;
  enrollment: UserEnrollment;
  weeks: DeliveredWeek[];
  activities: LearningActivity[];
  completions: CompletionRecord[];
  quizAttempts: QuizAttempt[];
  submissions: AssignmentSubmission[];
  mastery: MasteryRecord[];
  progression: ProgrammeProgressionOverview;
  onOpenWeek: (weekId: string) => void;
  onOpenStudyPod: () => void;
  onOpenCoach: () => void;
  onOpenLiveSessions: () => void;
}

type CohortTab = 'overview' | 'schedule' | 'members' | 'recognition';

function downloadSessionIcs(session: LiveSession) {
  const content = buildIcsEventContent({
    uid: `cohort_sess_${session.id}`,
    title: session.title,
    description: session.prepNotes || `FIRST CLASS LIVE session facilitated by ${session.facilitatorName}`,
    scheduledAt: session.scheduledAt,
    durationMinutes: session.durationMinutes ?? 60,
    location: session.meetingUrl || session.venue,
  });
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${session.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'live-session'}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatDateLabel(raw?: string): string {
  if (!raw) return 'Not set';
  const d = new Date(raw.length === 10 ? `${raw}T00:00:00Z` : raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDateTimeLabel(raw?: string): string {
  if (!raw) return 'Date to be confirmed';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.replace('T', ' ');
  return d.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getModuleStateClass(state: ModuleProgressState): string {
  switch (state) {
    case 'completed':
    case 'assessment_passed':
      return 'text-[var(--fc-forest-ink)]';
    case 'assessment_failed':
      return 'text-[var(--fc-danger-ink)]';
    case 'awaiting_assessment':
    case 'awaiting_review':
      return 'text-[var(--fc-warn-ink)]';
    case 'locked':
      return 'text-[var(--fc-ink-muted)]';
    default:
      return 'text-[var(--fc-accent-text)]';
  }
}

function getWeekNodeStyle(week: WeekGateSummary): {
  circleClass: string;
  labelClass: string;
  label: string;
} {
  if (week.state === 'completed' || week.state === 'assessment_passed') {
    return {
      circleClass: 'bg-[var(--fc-forest-ink)] border-[var(--fc-forest-ink)] text-[var(--fc-surface)]',
      labelClass: 'text-[var(--fc-forest-ink)]',
      label: week.state === 'completed' ? 'Completed' : 'Assessment passed',
    };
  }
  if (week.state === 'assessment_failed') {
    return {
      circleClass: 'bg-[var(--fc-danger-bg)] border-[var(--fc-danger-border)] text-[var(--fc-danger-ink)]',
      labelClass: 'text-[var(--fc-danger-ink)]',
      label: 'Needs retry',
    };
  }
  if (week.state === 'awaiting_scheduled_release') {
    return {
      circleClass: 'bg-[var(--fc-warn-bg)] border-[var(--fc-warn-border)] text-[var(--fc-warn-ink)]',
      labelClass: 'text-[var(--fc-warn-ink)]',
      label: 'Scheduled release',
    };
  }
  if (week.state === 'awaiting_assessment') {
    return {
      circleClass: 'bg-[var(--fc-warn-bg)] border-[var(--fc-warn-border)] text-[var(--fc-warn-ink)]',
      labelClass: 'text-[var(--fc-warn-ink)]',
      label: 'Awaiting assessment',
    };
  }
  if (week.isUnlocked) {
    return {
      circleClass: 'bg-[var(--fc-accent)] border-[var(--fc-accent)] text-[var(--fc-accent-ink)]',
      labelClass: 'text-[var(--fc-accent-text)]',
      label: week.state === 'current_unlocked' ? 'You are here' : 'Available',
    };
  }
  return {
    circleClass: 'bg-[var(--fc-surface-muted)] border-[var(--fc-border-strong)] text-[var(--fc-ink-muted)]',
    labelClass: 'text-[var(--fc-ink-muted)]',
    label: 'Locked',
  };
}

function getRankBadgeClass(rank: number): string {
  if (rank === 1) {
    return 'bg-[var(--fc-gold-soft)] text-[var(--fc-gold-ink)] border border-[var(--fc-gold)]/50';
  }
  return 'bg-[var(--fc-surface-muted)] text-[var(--fc-ink-secondary)] border border-[var(--fc-border)]';
}

function getAvatarToneClass(index: number): string {
  const tones = [
    'bg-[var(--fc-forest-bg)] text-[var(--fc-forest-ink)] border border-[var(--fc-forest-border)]',
    'bg-[var(--fc-gold-soft)] text-[var(--fc-gold-ink)] border border-[var(--fc-gold)]/40',
    'bg-[var(--fc-surface-tint)] text-[var(--fc-ink)] border border-[var(--fc-border-strong)]',
    'bg-[var(--fc-warn-bg)] text-[var(--fc-warn-ink)] border border-[var(--fc-warn-border)]',
  ];
  return tones[index % tones.length];
}

function CompletionRing({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative w-24 h-24 sm:w-[104px] sm:h-[104px] shrink-0 flex items-center justify-center">
      <svg className="w-full h-full -rotate-90" viewBox="0 0 96 96" aria-hidden="true">
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          stroke="var(--fc-border-strong)"
          strokeWidth="7"
          opacity="0.45"
        />
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          stroke="var(--fc-gold)"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 450ms cubic-bezier(0.16, 1, 0.3, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-display text-xl sm:text-2xl font-semibold tabular-nums leading-none text-[var(--fc-ink)]">
          {clamped}%
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fc-ink-muted)] mt-1">
          Done
        </span>
      </div>
    </div>
  );
}

export function StudentCohortWorkspace({
  user,
  enrollment,
  weeks,
  activities,
  completions,
  quizAttempts,
  submissions,
  mastery,
  progression,
  onOpenWeek,
  onOpenStudyPod,
  onOpenCoach,
  onOpenLiveSessions,
}: StudentCohortWorkspaceProps) {
  const [subTab, setSubTab] = useState<CohortTab>('overview');
  const [cohort, setCohort] = useState<Cohort | null>(null);
  const [coaches, setCoaches] = useState<CohortMembership[]>([]);
  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [myAttendance, setMyAttendance] = useState<Record<string, AttendanceRecord | null>>({});
  const [leaderboardEntries, setLeaderboardEntries] = useState<LeaderboardEntry[]>([]);
  const [communityProfile, setCommunityProfile] = useState<CommunityProfile | null>(null);
  const [communityConfig, setCommunityConfig] = useState<CommunityConfig>({ ...DEFAULT_COMMUNITY_CONFIG });
  const [expandedWeekId, setExpandedWeekId] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const cohortId = enrollment.cohortId;

  const loadCohortDetails = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [coh, coachRows, liveRows, lbRows, commProf, commCfg] = await Promise.all([
        getCohortById(cohortId).catch(() => null),
        listCohortCoaches(cohortId).catch(() => []),
        listLiveSessionsForCohort(cohortId, false).catch(() => []),
        listOptedInLeaderboardEntries().catch(() => []),
        getCommunityProfile(user.uid).catch(() => null),
        getCommunityConfig().catch(() => ({ ...DEFAULT_COMMUNITY_CONFIG })),
      ]);

      setCohort(coh);
      setCoaches(coachRows);
      setSessions(liveRows);
      setLeaderboardEntries(lbRows);
      setCommunityProfile(commProf);
      setCommunityConfig(commCfg);

      if (liveRows.length > 0) {
        const pairs = await Promise.all(
          liveRows.slice(0, 12).map(async (s) => ({
            id: s.id,
            att: await listMyAttendanceForSession(cohortId, s.id, user.uid).catch(() => null),
          })),
        );
        const map: Record<string, AttendanceRecord | null> = {};
        for (const p of pairs) map[p.id] = p.att;
        setMyAttendance(map);
      } else {
        setMyAttendance({});
      }
    } catch (err) {
      console.error('Failed to load Cohort workspace:', err);
      setErrorMsg('Unable to load some cohort details right now.');
    } finally {
      setLoading(false);
    }
  }, [cohortId, user.uid]);

  useEffect(() => {
    void loadCohortDetails();
  }, [loadCohortDetails]);

  // Default expand the active unlocked week in the transformation journey
  useEffect(() => {
    if (expandedWeekId && progression.weeks.some((w) => w.weekId === expandedWeekId)) return;
    const active =
      progression.weeks.find((w) => w.isUnlocked && !w.isCompleted) ??
      progression.weeks[0] ??
      null;
    if (active) setExpandedWeekId(active.weekId);
  }, [progression.weeks, expandedWeekId]);

  const scheduleStats = useMemo(() => computeCohortScheduleStats(cohort), [cohort]);

  const cohortRankedRows = useMemo(
    () => rankLeaderboardEntries(leaderboardEntries, 'cohort', cohortId),
    [leaderboardEntries, cohortId],
  );
  const myCohortRank = useMemo(
    () => cohortRankedRows.find((r) => r.entry.userId === user.uid)?.rank ?? null,
    [cohortRankedRows, user.uid],
  );

  const weeklyFocus = useMemo(
    () =>
      buildCohortWeeklyFocus({
        progression,
        sessions,
        activities,
        submissions,
        quizAttempts,
      }),
    [progression, sessions, activities, submissions, quizAttempts],
  );

  const milestones = useMemo(
    () =>
      computeCohortMilestones({
        progression,
        completions,
        masteryRecords: mastery,
      }),
    [progression, completions, mastery],
  );

  const weeksMap = useMemo(() => {
    const map = new Map<string, DeliveredWeek>();
    for (const w of weeks) map.set(w.weekId, w);
    return map;
  }, [weeks]);

  const submittedIds = useMemo(
    () =>
      new Set(
        submissions
          .filter(
            (s) =>
              s.status === SubmissionStatus.SUBMITTED ||
              s.status === SubmissionStatus.UNDER_REVIEW ||
              s.status === SubmissionStatus.RESUBMITTED ||
              s.status === SubmissionStatus.ACCEPTED,
          )
          .map((s) => s.activityId),
      ),
    [submissions],
  );
  const passedQuizIds = useMemo(
    () => new Set(quizAttempts.filter((a) => a.passed).map((a) => a.activityId)),
    [quizAttempts],
  );

  const handleToggleCohortLeaderboardOptIn = async (
    nextOptIn: boolean,
    nextMode?: CommunityProfile['leaderboardDisplayMode'],
  ) => {
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const base: CommunityProfile = communityProfile ?? {
        userId: user.uid,
        displayName: user.displayName || user.email.split('@')[0] || 'Scholar',
        institution: '',
        faculty: '',
        department: '',
        courseOfStudy: '',
        academicLevel: '100 Level',
        academicInterests: [],
        originCohortId: cohortId,
        studyPodOptIn: true,
        leaderboardOptIn: false,
        leaderboardDisplayMode: 'anonymous',
        podNotificationsEnabled: true,
        challengeNotificationsEnabled: true,
        leaderboardNotificationsEnabled: false,
      };
      const updated: CommunityProfile = {
        ...base,
        originCohortId: base.originCohortId || cohortId,
        leaderboardOptIn: nextOptIn,
        leaderboardDisplayMode: nextMode ?? base.leaderboardDisplayMode,
      };
      await saveCommunityProfile(user.uid, updated);
      setCommunityProfile(updated);
      await syncMyLeaderboardEntry({
        userId: user.uid,
        profile: updated,
        activePodIds: [],
        cohortId,
        config: communityConfig,
      });
      const rows = await listOptedInLeaderboardEntries().catch(() => []);
      setLeaderboardEntries(rows);
      setNoticeMsg(
        nextOptIn
          ? `Cohort standings enabled (${updated.leaderboardDisplayMode === 'anonymous' ? `shown as ${buildAnonymousAlias(user.uid)}` : `shown as ${updated.displayName}`}).`
          : 'You opted out of the Cohort Leaderboard. Your standing is hidden from peers.',
      );
      setTimeout(() => setNoticeMsg(null), 5000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update Cohort Leaderboard preference.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-5">
        <div className="h-36 rounded-xl bg-[var(--fc-surface-tint)] animate-pulse" />
        <div className="grid lg:grid-cols-[1.35fr_1fr] gap-5">
          <div className="h-80 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
          <div className="h-80 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
        </div>
      </div>
    );
  }

  const cohortDisplayName = cohort?.name || enrollment.cohortName;
  const programmeLabel = enrollment.programmeTitle || cohort?.programmeId || 'Academic Transformation Programme';
  const currentWeekNumber = weeklyFocus.focusWeek?.weekNumber ?? progression.currentWeekNumber;
  const visibleActivities = activities.filter((a) => a.isPublished);

  const upcomingActivities = visibleActivities.filter((a) => {
    if (a.activityType === ActivityType.ASSIGNMENT || a.activityType === ActivityType.INTERACTIVE_WORKSHEET) {
      return !submittedIds.has(a.id);
    }
    return !passedQuizIds.has(a.id);
  });
  const completedActivities = visibleActivities.filter((a) => {
    if (a.activityType === ActivityType.ASSIGNMENT || a.activityType === ActivityType.INTERACTIVE_WORKSHEET) {
      return submittedIds.has(a.id);
    }
    return passedQuizIds.has(a.id);
  });

  const achievedMilestonesCount = milestones.filter((m) => m.achieved).length;

  return (
    <div className="space-y-6">
      {/* COHORT HERO BANNER (inspired by reference: identity + circular completion ring) */}
      <div
        className="rounded-xl border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-6"
        style={{
          boxShadow: 'var(--fc-shadow-card)',
          backgroundImage:
            'radial-gradient(circle at 90% 18%, var(--fc-gold-soft), transparent 55%)',
        }}
      >
        <div className="flex items-start gap-4 min-w-0">
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-[var(--fc-gold-soft)] border border-[var(--fc-gold)]/40 text-[var(--fc-gold-ink)] flex items-center justify-center shrink-0">
            <GraduationCap className="w-6 h-6 sm:w-7 sm:h-7" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--fc-gold-ink)]">
              Official Programme Cohort{cohort?.code ? ` · ${cohort.code}` : ''}
            </p>
            <h2 className="font-display text-2xl sm:text-[1.75rem] font-semibold tracking-tight text-[var(--fc-ink)] mt-0.5 leading-tight">
              {cohortDisplayName}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--fc-ink-secondary)] mt-1.5 tabular-nums">
              {progression.totalWeeks > 0
                ? `${currentWeekNumber ? `Week ${currentWeekNumber} of ${progression.totalWeeks}` : `${progression.totalWeeks} weeks`} · ${progression.overallProgressPct}% complete`
                : 'Awaiting published programme weeks'}
              {myCohortRank !== null ? ` · Rank #${myCohortRank} of ${cohortRankedRows.length} opted in` : ''}
            </p>
            <p className="text-xs text-[var(--fc-ink-muted)] mt-1.5">
              {programmeLabel}
              {cohort?.versionId ? ` · Version ${cohort.versionId}` : ''}
              {cohort?.startDate && cohort?.endDate
                ? ` · ${formatDateLabel(cohort.startDate)} – ${formatDateLabel(cohort.endDate)}`
                : ''}
              {coaches.length > 0 ? ` · Coach: ${coaches.map((c) => c.displayName).join(', ')}` : ''}
            </p>
          </div>
        </div>

        <CompletionRing percent={progression.overallProgressPct} />
      </div>

      {errorMsg && (
        <div className="bg-[var(--fc-danger-bg)] border border-[var(--fc-danger-border)] rounded-md px-4 py-3 text-sm text-[var(--fc-danger-ink)]">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div className="bg-[var(--fc-forest-bg)] border border-[var(--fc-forest-border)] rounded-md px-4 py-3 text-sm text-[var(--fc-forest-ink)]">
          {noticeMsg}
        </div>
      )}

      {/* Sub-Navigation */}
      <div className="inline-flex flex-wrap rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface)] p-1 gap-1">
        {(
          [
            { id: 'overview', label: 'Overview & Journey', icon: BookOpen },
            { id: 'schedule', label: `Schedule & Activities (${upcomingActivities.length})`, icon: CalendarClock },
            { id: 'members', label: 'Members & Support', icon: Users },
            { id: 'recognition', label: `Recognition (${achievedMilestonesCount}/${milestones.length})`, icon: Award },
          ] as Array<{ id: CohortTab; label: string; icon: typeof BookOpen }>
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]'
                  : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)] hover:text-[var(--fc-ink)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW & ACADEMIC TRANSFORMATION JOURNEY */}
      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-6 items-start">
          {/* LEFT: Academic Transformation Journey (All published weeks + 4-module drill-down) */}
          <section
            className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 space-y-5"
            style={{ boxShadow: 'var(--fc-shadow-card)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--fc-ink-muted)] flex items-center gap-2">
                  <Target className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                  {progression.totalWeeks > 0
                    ? `${progression.totalWeeks}-Week Academic Transformation Journey`
                    : 'Academic Transformation Journey'}
                </h3>
                <p className="text-xs text-[var(--fc-ink-muted)] mt-1 tabular-nums">
                  {progression.completedWeeks} completed · {progression.unlockedWeeks} unlocked · {progression.lockedWeeks} locked
                  {progression.awaitingScheduleWeeks > 0 ? ` · ${progression.awaitingScheduleWeeks} scheduled` : ''}
                </p>
              </div>
              {cohort?.status && (
                <span className="text-xs font-medium capitalize text-[var(--fc-ink-secondary)]">
                  Cohort {cohort.status}
                </span>
              )}
            </div>

            {progression.weeks.length === 0 ? (
              <div className="py-10 px-4 text-center rounded-lg border border-dashed border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)]/50 space-y-2">
                <BookOpen className="w-6 h-6 text-[var(--fc-ink-muted)] mx-auto" aria-hidden="true" />
                <p className="text-sm font-medium text-[var(--fc-ink)]">No published weeks yet</p>
                <p className="text-xs text-[var(--fc-ink-muted)] max-w-sm mx-auto">
                  Your programme weeks will appear here once an administrator releases them for {cohortDisplayName}.
                </p>
              </div>
            ) : (
              <ol className="relative space-y-1">
                {progression.weeks.map((week, idx) => {
                  const node = getWeekNodeStyle(week);
                  const isExpanded = expandedWeekId === week.weekId;
                  const delivered = weeksMap.get(week.weekId);
                  const isLast = idx === progression.weeks.length - 1;
                  const weekPct =
                    week.totalModulesCount > 0
                      ? Math.round((week.completedModulesCount / week.totalModulesCount) * 100)
                      : week.isCompleted
                        ? 100
                        : 0;
                  const isCurrent = week.isUnlocked && !week.isCompleted && week.state === 'current_unlocked';

                  return (
                    <li key={week.weekId} className="relative flex gap-3.5 pb-4 last:pb-0">
                      {/* Vertical timeline rail */}
                      {!isLast && (
                        <span
                          aria-hidden="true"
                          className={`absolute left-[13px] top-7 bottom-0 w-px ${
                            week.isCompleted ? 'bg-[var(--fc-forest-border)]' : 'bg-[var(--fc-border)]'
                          }`}
                        />
                      )}

                      {/* Status Node */}
                      <span
                        className={`relative z-10 w-7 h-7 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${node.circleClass}`}
                        aria-hidden="true"
                      >
                        {week.isCompleted || week.state === 'assessment_passed' ? (
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        ) : week.state === 'assessment_failed' ? (
                          <AlertCircle className="w-3.5 h-3.5" />
                        ) : week.state === 'awaiting_scheduled_release' ? (
                          <Clock className="w-3.5 h-3.5" />
                        ) : week.isUnlocked ? (
                          <span className="text-[11px] font-mono font-semibold tabular-nums">{week.weekNumber}</span>
                        ) : (
                          <Lock className="w-3 h-3" />
                        )}
                      </span>

                      {/* Week Content Card */}
                      <div
                        className={`flex-1 min-w-0 rounded-lg border transition-colors ${
                          isCurrent
                            ? 'bg-[var(--fc-surface-tint)]/60 border-[var(--fc-border-strong)]'
                            : 'bg-[var(--fc-surface-elevated)] border-[var(--fc-border)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedWeekId(isExpanded ? '' : week.weekId)}
                          className="w-full text-left px-3.5 py-3 flex items-start justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                                Wk {week.weekNumber}
                              </span>
                              <span className="text-sm font-semibold text-[var(--fc-ink)] truncate">
                                {week.title}
                              </span>
                            </div>
                            <p className={`text-xs font-medium mt-0.5 ${node.labelClass}`}>
                              {node.label}
                              <span className="text-[var(--fc-ink-muted)] font-normal tabular-nums">
                                {' · '}
                                {week.completedModulesCount}/{week.totalModulesCount} modules
                                {week.quizSummary.bestScorePct !== null
                                  ? ` · Best quiz ${week.quizSummary.bestScorePct}%`
                                  : ''}
                              </span>
                            </p>
                            {isCurrent && (
                              <div className="mt-2 h-1.5 w-full max-w-[240px] rounded-full bg-[var(--fc-surface)] overflow-hidden border border-[var(--fc-border)]">
                                <div
                                  className="h-full rounded-full bg-[var(--fc-accent)] transition-all duration-300"
                                  style={{ width: `${weekPct}%` }}
                                />
                              </div>
                            )}
                          </div>
                          <span className="text-[var(--fc-ink-muted)] mt-1 shrink-0">
                            {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                          </span>
                        </button>

                        {isExpanded && (
                          <div className="px-3.5 pb-3.5 pt-2 border-t border-[var(--fc-border)] space-y-3">
                            {delivered?.learningObjectives && delivered.learningObjectives.length > 0 && (
                              <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed">
                                <span className="font-medium text-[var(--fc-ink)]">Objective: </span>
                                {delivered.learningObjectives[0]}
                              </p>
                            )}

                            {/* Lock or scheduled release reason */}
                            {!week.isUnlocked && (
                              <div className="rounded-md bg-[var(--fc-surface)] border border-[var(--fc-border)] px-3 py-2 text-xs text-[var(--fc-ink-secondary)] space-y-1.5">
                                <p>
                                  <span className="font-medium text-[var(--fc-ink)]">
                                    {week.state === 'awaiting_scheduled_release'
                                      ? 'Scheduled release: '
                                      : 'To unlock this week: '}
                                  </span>
                                  {week.state === 'awaiting_scheduled_release' && delivered?.releaseAt
                                    ? `Opens ${formatDateLabel(delivered.releaseAt)}.`
                                    : week.lockReason || week.unlockRequirementLabel}
                                </p>
                                {week.blockingWeekId && week.blockingWeekNumber !== null && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenWeek(week.blockingWeekId!)}
                                    className="inline-flex items-center gap-1 font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                                  >
                                    Go to Week {week.blockingWeekNumber}
                                    <ArrowRight className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            )}

                            {/* 4-Module Weekly Structure Breakdown */}
                            <div className="space-y-1.5">
                              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fc-ink-muted)]">
                                Weekly Modules ({week.modules.length})
                              </p>
                              <div className="grid sm:grid-cols-2 gap-1.5">
                                {week.modules.map((mod) => (
                                  <div
                                    key={mod.moduleId}
                                    className="rounded-md border border-[var(--fc-border)] bg-[var(--fc-surface)] px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <p className="font-medium text-[var(--fc-ink)] truncate">
                                        {mod.orderIndex}. {mod.title}
                                      </p>
                                      <p className={`text-[11px] ${getModuleStateClass(mod.state)}`}>
                                        {mod.stateLabel}
                                        {mod.blocksCount > 0
                                          ? ` · ${mod.completedBlocksCount}/${mod.blocksCount}`
                                          : ''}
                                      </p>
                                    </div>
                                    {mod.isCompleted ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-[var(--fc-forest-ink)] shrink-0" />
                                    ) : mod.isUnlocked ? (
                                      <ArrowRight className="w-3.5 h-3.5 text-[var(--fc-accent-text)] shrink-0" />
                                    ) : (
                                      <Lock className="w-3.5 h-3.5 text-[var(--fc-ink-muted)] shrink-0" />
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>

                            {week.isUnlocked && (
                              <div className="flex justify-end pt-1">
                                <button
                                  type="button"
                                  onClick={() => onOpenWeek(week.weekId)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                                >
                                  Open Week {week.weekNumber}
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {/* RIGHT COLUMN: Cohort Leaderboard + This Week Focus */}
          <div className="space-y-5">
            {/* Cohort Leaderboard (Privacy-Safe: ZERO CGPA/Risk/Diagnostic Scores!) */}
            <section
              className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 space-y-4"
              style={{ boxShadow: 'var(--fc-shadow-card)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--fc-ink-muted)] flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-[var(--fc-gold-ink)]" aria-hidden="true" />
                  Cohort Leaderboard
                </h3>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--fc-ink-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={Boolean(communityProfile?.leaderboardOptIn)}
                    onChange={(e) => void handleToggleCohortLeaderboardOptIn(e.target.checked)}
                  />
                  Opt in
                </label>
              </div>

              {cohortRankedRows.length === 0 ? (
                <div className="py-6 px-4 text-center rounded-lg border border-dashed border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)]/50 space-y-2">
                  <Award className="w-5 h-5 text-[var(--fc-ink-muted)] mx-auto" aria-hidden="true" />
                  <p className="text-xs font-medium text-[var(--fc-ink)]">No opted-in standings yet</p>
                  <p className="text-[11px] text-[var(--fc-ink-muted)] leading-relaxed">
                    Participation is strictly optional. Rankings reflect positive study consistency and completed activities — never CGPA or risk scores.
                  </p>
                  {!communityProfile?.leaderboardOptIn && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleCohortLeaderboardOptIn(true)}
                      className="mt-1 px-3 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                    >
                      Join Standings
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {cohortRankedRows.slice(0, 6).map((row, idx) => {
                    const isMe = row.entry.userId === user.uid;
                    return (
                      <div
                        key={row.entry.userId}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border ${
                          isMe
                            ? 'bg-[var(--fc-surface-tint)] border-[var(--fc-border-strong)]'
                            : 'bg-[var(--fc-surface-elevated)] border-[var(--fc-border)]'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-md flex items-center justify-center text-xs font-mono font-semibold tabular-nums shrink-0 ${getRankBadgeClass(row.rank)}`}
                        >
                          {row.rank}
                        </span>
                        <span
                          className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 ${getAvatarToneClass(idx)}`}
                        >
                          {getInitials(row.displayLabel)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-[var(--fc-ink)] truncate">
                            {row.displayLabel}
                            {isMe && (
                              <span className="ml-1.5 text-xs font-normal text-[var(--fc-accent-text)]">(You)</span>
                            )}
                          </p>
                          <p className="text-[11px] text-[var(--fc-ink-muted)] tabular-nums truncate">
                            {row.entry.scoreBreakdown.consistentParticipation} consistency ·{' '}
                            {row.entry.scoreBreakdown.completedActivities} activities
                          </p>
                        </div>
                        <span className="font-mono text-base font-semibold tabular-nums text-[var(--fc-ink)] shrink-0">
                          {row.entry.totalPoints}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {communityProfile?.leaderboardOptIn && (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--fc-border)] text-[11px] text-[var(--fc-ink-muted)]">
                  <span>Display mode:</span>
                  <select
                    value={communityProfile.leaderboardDisplayMode}
                    disabled={busy}
                    onChange={(e) =>
                      void handleToggleCohortLeaderboardOptIn(
                        true,
                        e.target.value as CommunityProfile['leaderboardDisplayMode'],
                      )
                    }
                    className="px-2 py-1 border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] text-[var(--fc-ink)] text-[11px]"
                  >
                    <option value="anonymous">Anonymous ({buildAnonymousAlias(user.uid)})</option>
                    <option value="named">Named ({communityProfile.displayName})</option>
                  </select>
                </div>
              )}

              <p className="text-[11px] text-[var(--fc-ink-muted)] pt-2 border-t border-[var(--fc-border)] leading-relaxed">
                Privacy-safe recognition only · CGPA, risk scores, diagnostic baselines, and raw exam marks are never shared.
              </p>
            </section>

            {/* THIS WEEK SNAPSHOT CARD (inspired by reference) */}
            <section
              className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 space-y-4"
              style={{ boxShadow: 'var(--fc-shadow-card)' }}
            >
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--fc-ink-muted)] flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                This Week
              </h3>

              <dl className="space-y-3 text-xs sm:text-sm">
                <div className="flex items-start justify-between gap-3">
                  <dt className="font-semibold text-[var(--fc-ink)] shrink-0">Focus</dt>
                  <dd className="text-right text-[var(--fc-ink-secondary)]">
                    {weeklyFocus.focusWeek
                      ? `Week ${weeklyFocus.focusWeek.weekNumber}: ${weeklyFocus.focusWeek.title}`
                      : 'Awaiting released week'}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-3 border-t border-[var(--fc-border)] pt-2.5">
                  <dt className="font-semibold text-[var(--fc-ink)] shrink-0">Live Session</dt>
                  <dd className="text-right text-[var(--fc-ink-secondary)]">
                    {weeklyFocus.nextSession ? (
                      <span>
                        {weeklyFocus.nextSession.title} · {formatDateTimeLabel(weeklyFocus.nextSession.scheduledAt)}
                      </span>
                    ) : (
                      <span className="text-[var(--fc-ink-muted)]">No upcoming session scheduled</span>
                    )}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-3 border-t border-[var(--fc-border)] pt-2.5">
                  <dt className="font-semibold text-[var(--fc-ink)] shrink-0">Assignment</dt>
                  <dd className="text-right text-[var(--fc-ink-secondary)]">
                    {weeklyFocus.upcomingAssignment ? (
                      <span>{weeklyFocus.upcomingAssignment.title}</span>
                    ) : (
                      <span className="text-[var(--fc-ink-muted)]">No pending assignment</span>
                    )}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-3 border-t border-[var(--fc-border)] pt-2.5">
                  <dt className="font-semibold text-[var(--fc-ink)] shrink-0">Mastery Quiz</dt>
                  <dd className="text-right text-[var(--fc-ink-secondary)] tabular-nums">
                    {weeklyFocus.focusWeek
                      ? `${weeklyFocus.remainingModulesCount} remaining module${weeklyFocus.remainingModulesCount === 1 ? '' : 's'}`
                      : '—'}
                  </dd>
                </div>
              </dl>

              {weeklyFocus.focusWeek && weeklyFocus.focusWeek.isUnlocked && (
                <button
                  type="button"
                  onClick={() => onOpenWeek(weeklyFocus.focusWeek!.weekId)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] cursor-pointer transition-colors"
                >
                  Continue Week {weeklyFocus.focusWeek.weekNumber}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: SCHEDULE & ACTIVITIES */}
      {subTab === 'schedule' && (
        <div className="space-y-6">
          {/* Programme Timeline Progress */}
          {scheduleStats.elapsedPct !== null && (
            <section
              className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 space-y-3"
              style={{ boxShadow: 'var(--fc-shadow-card)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--fc-ink)]">Cohort Delivery Calendar</span>
                <span className="text-[var(--fc-ink-muted)] tabular-nums">
                  {formatDateLabel(cohort?.startDate)} → {formatDateLabel(cohort?.endDate)}
                  {scheduleStats.remainingDays !== null ? ` · ${scheduleStats.remainingDays} days remaining` : ''}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-[var(--fc-surface-muted)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--fc-gold)] transition-all duration-300"
                  style={{ width: `${scheduleStats.elapsedPct}%` }}
                />
              </div>
            </section>
          )}

          {/* FIRST CLASS LIVE Sessions */}
          <section
            className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 space-y-4"
            style={{ boxShadow: 'var(--fc-shadow-card)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--fc-ink)] flex items-center gap-2">
                <Radio className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                FIRST CLASS LIVE Sessions ({sessions.length})
              </h3>
              <button
                type="button"
                onClick={onOpenLiveSessions}
                className="text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
              >
                Open Live Classroom, Q&amp;A &amp; Polls →
              </button>
            </div>

            {sessions.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)] py-3">
                No live sessions published for this cohort yet.
              </p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {sessions.map((s) => {
                  const att = myAttendance[s.id];
                  return (
                    <div key={s.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <p className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                          {SESSION_TYPE_LABELS[s.sessionType]} · {formatDateTimeLabel(s.scheduledAt)} · {s.durationMinutes} min
                        </p>
                        <p className="text-sm font-semibold text-[var(--fc-ink)]">{s.title}</p>
                        <p className="text-xs text-[var(--fc-ink-muted)]">
                          Facilitator: {s.facilitatorName}
                          {' · '}
                          Attendance: {att ? ATTENDANCE_STATUS_LABELS[att.status] : 'Not recorded'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => downloadSessionIcs(s)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] rounded-md text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                        >
                          <Calendar className="w-3 h-3" />
                          .ics
                        </button>
                        {s.meetingUrl && isSafeMeetingLink(s.meetingUrl) && (
                          <a
                            href={s.meetingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)]"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Join
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Upcoming & Completed Cohort Activities */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section
              className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 space-y-3"
              style={{ boxShadow: 'var(--fc-shadow-card)' }}
            >
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">
                Upcoming Assessments &amp; Assignments ({upcomingActivities.length})
              </h3>
              {upcomingActivities.length === 0 ? (
                <p className="text-xs text-[var(--fc-ink-muted)] py-3">
                  You have no pending cohort assessments or assignments right now.
                </p>
              ) : (
                <div className="divide-y divide-[var(--fc-border)]">
                  {upcomingActivities.map((act) => {
                    const wk = weeksMap.get(act.weekId);
                    return (
                      <div key={act.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[11px] font-medium text-[var(--fc-accent-text)]">
                            {wk ? `Week ${wk.weekNumber} · ` : ''}
                            {ACTIVITY_TYPE_LABELS[act.activityType]}
                          </p>
                          <p className="text-sm font-medium text-[var(--fc-ink)] truncate">{act.title}</p>
                        </div>
                        {wk && (
                          <button
                            type="button"
                            onClick={() => onOpenWeek(wk.weekId)}
                            className="text-xs font-medium text-[var(--fc-accent-text)] hover:underline shrink-0 cursor-pointer"
                          >
                            Open →
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section
              className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 space-y-3"
              style={{ boxShadow: 'var(--fc-shadow-card)' }}
            >
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">
                Completed &amp; Submitted ({completedActivities.length})
              </h3>
              {completedActivities.length === 0 ? (
                <p className="text-xs text-[var(--fc-ink-muted)] py-3">
                  Completed quizzes and submitted assignments will appear here.
                </p>
              ) : (
                <div className="divide-y divide-[var(--fc-border)]">
                  {completedActivities.map((act) => {
                    const wk = weeksMap.get(act.weekId);
                    return (
                      <div key={act.id} className="py-3 first:pt-0 last:pb-0 flex items-center gap-2.5">
                        <CheckCircle2 className="w-4 h-4 text-[var(--fc-forest-ink)] shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[var(--fc-ink)] truncate">{act.title}</p>
                          <p className="text-[11px] text-[var(--fc-ink-muted)]">
                            {wk ? `Week ${wk.weekNumber} · ` : ''}
                            {ACTIVITY_TYPE_LABELS[act.activityType]}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* TAB 3: MEMBERS & SUPPORT */}
      {subTab === 'members' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Academic Coach */}
            <section
              className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 space-y-4"
              style={{ boxShadow: 'var(--fc-shadow-card)' }}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Assigned Academic Coach</h3>
                  <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                    Unified Coach &amp; Mentor role guiding your cohort progress and support reviews.
                  </p>
                </div>
                <Sparkles className="w-4 h-4 text-[var(--fc-gold-ink)] shrink-0" />
              </div>

              {coaches.length === 0 ? (
                <p className="text-xs text-[var(--fc-ink-muted)] py-2">
                  No Academic Coach has been assigned to this cohort yet. Check back once your cohort facilitation team is finalized.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {coaches.map((c, idx) => (
                    <div
                      key={c.id}
                      className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface-elevated)]"
                    >
                      <span
                        className={`w-9 h-9 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 ${getAvatarToneClass(idx)}`}
                      >
                        {getInitials(c.displayName)}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--fc-ink)] truncate">{c.displayName}</p>
                        <p className="text-xs text-[var(--fc-ink-muted)]">Academic Coach · Active</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={onOpenCoach}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
              >
                Open Academic Coach Workspace
                <ArrowRight className="w-3 h-3" />
              </button>
            </section>

            {/* Enrolment Details */}
            <section
              className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 space-y-4"
              style={{ boxShadow: 'var(--fc-shadow-card)' }}
            >
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Your Enrolment Record</h3>
              <dl className="space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--fc-ink-muted)]">Cohort</dt>
                  <dd className="font-medium text-[var(--fc-ink)] text-right">{cohortDisplayName}</dd>
                </div>
                <div className="flex justify-between gap-2 border-t border-[var(--fc-border)] pt-2">
                  <dt className="text-[var(--fc-ink-muted)]">Programme</dt>
                  <dd className="font-medium text-[var(--fc-ink)] text-right">{programmeLabel}</dd>
                </div>
                <div className="flex justify-between gap-2 border-t border-[var(--fc-border)] pt-2">
                  <dt className="text-[var(--fc-ink-muted)]">Pinned Version</dt>
                  <dd className="font-mono text-[var(--fc-ink)] text-right">{cohort?.versionId || 'Assigned'}</dd>
                </div>
                <div className="flex justify-between gap-2 border-t border-[var(--fc-border)] pt-2">
                  <dt className="text-[var(--fc-ink-muted)]">Status</dt>
                  <dd className="capitalize font-medium text-[var(--fc-forest-ink)] text-right">{enrollment.status}</dd>
                </div>
                {cohort?.capacity ? (
                  <div className="flex justify-between gap-2 border-t border-[var(--fc-border)] pt-2">
                    <dt className="text-[var(--fc-ink-muted)]">Cohort Capacity</dt>
                    <dd className="font-mono tabular-nums text-[var(--fc-ink)] text-right">{cohort.capacity} learners</dd>
                  </div>
                ) : null}
              </dl>
            </section>
          </div>

          {/* Cohort vs Study Pod Distinction + Privacy Boundary */}
          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-[var(--fc-accent-text)] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Privacy &amp; Cohort vs. Study Pod Separation</h3>
                <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed max-w-2xl">
                  Your formal Cohort protects fellow learners’ privacy — individual member directories, diagnostic baselines, risk scores, CGPA, and private reports are not exposed between students. For voluntary small-group peer collaboration, shared goals, and discussions, visit your <strong>Study Pod</strong>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenStudyPod}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Users className="w-3.5 h-3.5" />
              Open Study Pod
            </button>
          </section>
        </div>
      )}

      {/* TAB 4: RECOGNITION & MILESTONES */}
      {subTab === 'recognition' && (
        <div className="space-y-5">
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {milestones.map((ms) => (
              <div
                key={ms.id}
                className={`rounded-xl border p-5 space-y-2.5 ${
                  ms.achieved
                    ? 'bg-[var(--fc-forest-bg)]/40 border-[var(--fc-forest-border)]'
                    : 'bg-[var(--fc-surface)] border-[var(--fc-border)]'
                }`}
                style={{ boxShadow: 'var(--fc-shadow-card)' }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center border shrink-0 ${
                      ms.achieved
                        ? 'bg-[var(--fc-forest-ink)] border-[var(--fc-forest-ink)] text-[var(--fc-surface)]'
                        : 'bg-[var(--fc-surface-muted)] border-[var(--fc-border)] text-[var(--fc-ink-muted)]'
                    }`}
                  >
                    {ms.achieved ? <CheckCircle2 className="w-4 h-4" /> : <Award className="w-4 h-4" />}
                  </div>
                  <span
                    className={`text-[11px] font-medium tabular-nums ${
                      ms.achieved ? 'text-[var(--fc-forest-ink)]' : 'text-[var(--fc-ink-muted)]'
                    }`}
                  >
                    {ms.achieved ? 'Achieved' : ms.progressLabel}
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[var(--fc-ink)]">{ms.title}</h3>
                  <p className="text-xs text-[var(--fc-ink-secondary)] mt-1 leading-relaxed">{ms.description}</p>
                </div>
              </div>
            ))}
          </div>

          <p className="text-xs text-[var(--fc-ink-muted)]">
            Every milestone is derived strictly from verified learning records, module assessments, and rubric-confirmed competencies.
          </p>
        </div>
      )}
    </div>
  );
}
