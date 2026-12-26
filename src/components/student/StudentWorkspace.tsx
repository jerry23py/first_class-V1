import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookMarked,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock,
  Compass,
  FileBarChart2,
  GraduationCap,
  LayoutDashboard,
  Lock,
  Menu,
  Radio,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import { computeContentCompletionSummary } from '../../domain/engine.ts';
import {
  evaluateProgrammeProgression,
  type ModuleProgressState,
} from '../../domain/progressionEngine.ts';
import { getAcademicProfile } from '../../services/academicService.ts';
import {
  listCohortActivities,
  listMyQuizAttempts,
  listMySubmissions,
} from '../../services/assessmentService.ts';
import { fetchGatedWeekContent } from '../../services/curriculumService.ts';
import {
  listDeliveredBlocks,
  listDeliveredWeeksForCohort,
  listMetricDefinitions,
  listMyCompletionRecords,
  listMyEnrollments,
  listMyMasteryRecords,
  upsertCompletionRecord,
} from '../../services/firestoreService.ts';
import {
  listCohortPlaybackProgress,
  savePlaybackProgress,
} from '../../services/playbackService.ts';
import {
  CompletionKind,
  MASTERY_LABELS,
  MasteryStatus,
  SECTION_LABELS,
  type AssignmentSubmission,
  type CompletionRecord,
  type DeliveredBlock,
  type DeliveredWeek,
  type LearningActivity,
  type MasteryRecord,
  type MetricDefinition,
  type PlaybackProgress,
  type QuizAttempt,
  type StudentAcademicProfile,
  type UserEnrollment,
  type UserProfile,
} from '../../types/domain.ts';
import { BlockRenderer, type RenderableBlock, type SavePlaybackPayload } from '../common/BlockRenderer.tsx';
import {
  AcademicBanner,
  AcademicEmptyState,
  FC_IMAGERY,
  StatusBadge,
  type StatusTone,
} from '../common/DesignPrimitives.tsx';
import { AcademicCommunityPanel } from './AcademicCommunityPanel.tsx';
import { StudentAcademicPanel } from './StudentAcademicPanel.tsx';
import { StudentActivitiesPanel } from './StudentActivitiesPanel.tsx';
import { StudentCohortWorkspace } from './StudentCohortWorkspace.tsx';
import { StudentEcosystemPanel } from './StudentEcosystemPanel.tsx';
import { StudentIntelligencePanel } from './StudentIntelligencePanel.tsx';
import { StudentLivePodsPanel } from './StudentLivePodsPanel.tsx';
import { StudentOnboardingFlow } from './StudentOnboardingFlow.tsx';
import { StudentProfileCentre } from './StudentProfileCentre.tsx';
import { StudentWeeklyReportsPanel } from './StudentWeeklyReportsPanel.tsx';

interface StudentWorkspaceProps {
  user: UserProfile;
  profileOpenSignal?: number;
  onUserProfileChange?: (patch: Partial<UserProfile>) => void;
  onSignOut?: () => void;
  onOnboardingReady?: (completed: boolean) => void;
}

type ViewId = 'academic' | 'cohort' | 'learning' | 'weekly_reports' | 'community' | 'live_pod' | 'intelligence' | 'ecosystem' | 'profile';
type AcademicSubTab = 'state' | 'courses' | 'study';

interface NavEntry {
  id: string;
  label: string;
  view: ViewId;
  subTab?: AcademicSubTab;
  icon: typeof LayoutDashboard;
  requiresCohort?: boolean;
  dataTour?: string;
}

const NAV_GROUPS: Array<{ group: string; items: NavEntry[] }> = [
  {
    group: 'Academic',
    items: [
      { id: 'overview', label: 'Academic Overview', view: 'academic', subTab: 'state', icon: LayoutDashboard },
      { id: 'courses', label: 'Courses & Assessments', view: 'academic', subTab: 'courses', icon: BookMarked, dataTour: 'student-nav-assessments' },
    ],
  },
  {
    group: 'Learning',
    items: [
      { id: 'cohort', label: 'My Cohort', view: 'cohort', icon: GraduationCap, requiresCohort: true, dataTour: 'student-nav-cohort' },
      { id: 'curriculum', label: 'Curriculum & Mastery', view: 'learning', icon: BookOpen, requiresCohort: true, dataTour: 'student-nav-learning' },
    ],
  },
  {
    group: 'Study',
    items: [
      { id: 'study', label: 'Study Timer & Missions', view: 'academic', subTab: 'study', icon: CalendarClock, dataTour: 'student-nav-study' },
      { id: 'weekly_reports', label: 'Weekly Reports', view: 'weekly_reports', icon: FileBarChart2, requiresCohort: true, dataTour: 'student-nav-weekly-reports' },
    ],
  },
  {
    group: 'Community & Support',
    items: [
      { id: 'pods', label: 'Study Pod (Peer)', view: 'community', icon: Users, dataTour: 'student-nav-community' },
      { id: 'live', label: 'LIVE & Cohort Pods', view: 'live_pod', icon: Radio, requiresCohort: true, dataTour: 'student-nav-live' },
      { id: 'coach', label: 'Academic Coach', view: 'intelligence', icon: Sparkles, requiresCohort: true, dataTour: 'student-nav-coach' },
    ],
  },
  {
    group: 'Opportunities',
    items: [
      { id: 'ecosystem', label: 'Reports & Opportunities', view: 'ecosystem', icon: Award, dataTour: 'student-nav-ecosystem' },
    ],
  },
  {
    group: 'Account',
    items: [
      { id: 'profile', label: 'Profile & Settings', view: 'profile', icon: User, dataTour: 'student-nav-profile' },
    ],
  },
];

function weekStateBadgeTone(state: string): StatusTone {
  if (state === 'completed' || state === 'assessment_passed') return 'success';
  if (state === 'assessment_failed') return 'danger';
  if (state === 'awaiting_assessment' || state === 'awaiting_scheduled_release') return 'warning';
  if (state === 'locked') return 'locked';
  return 'info';
}

function moduleStateBadgeTone(state: ModuleProgressState): StatusTone {
  switch (state) {
    case 'completed':
    case 'assessment_passed':
      return 'success';
    case 'current_unlocked':
    case 'available_not_started':
      return 'info';
    case 'awaiting_assessment':
    case 'awaiting_review':
      return 'warning';
    case 'assessment_failed':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function StudentWorkspace({
  user,
  profileOpenSignal = 0,
  onUserProfileChange,
  onSignOut,
  onOnboardingReady,
}: StudentWorkspaceProps) {
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [savingBlockId, setSavingBlockId] = useState<string | null>(null);
  const [view, setView] = useState<ViewId>('academic');
  const [academicSubTab, setAcademicSubTab] = useState<AcademicSubTab>('state');
  const [activeNavId, setActiveNavId] = useState('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [enrollments, setEnrollments] = useState<UserEnrollment[]>([]);
  const [selectedCohortId, setSelectedCohortId] = useState('');
  const [weeks, setWeeks] = useState<DeliveredWeek[]>([]);
  const [selectedWeekId, setSelectedWeekId] = useState('');
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const [blocksByWeek, setBlocksByWeek] = useState<Record<string, DeliveredBlock[]>>({});
  const blocks = useMemo(
    () => (selectedWeekId ? blocksByWeek[selectedWeekId] ?? [] : []),
    [blocksByWeek, selectedWeekId],
  );
  const [completions, setCompletions] = useState<CompletionRecord[]>([]);
  const [cohortActivities, setCohortActivities] = useState<LearningActivity[]>([]);
  const [quizAttempts, setQuizAttempts] = useState<QuizAttempt[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);
  const [playbackRecords, setPlaybackRecords] = useState<PlaybackProgress[]>([]);
  const [mastery, setMastery] = useState<MasteryRecord[]>([]);
  const [metrics, setMetrics] = useState<MetricDefinition[]>([]);
  const [academicProfile, setAcademicProfile] = useState<StudentAcademicProfile | null>(null);
  const [profileChecked, setProfileChecked] = useState(false);
  const [backendGateMessage, setBackendGateMessage] = useState<string | null>(null);

  const loadEnrollments = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [enr, mast, mets, acadProf] = await Promise.all([
        listMyEnrollments(user.uid),
        listMyMasteryRecords(user.uid),
        listMetricDefinitions(),
        getAcademicProfile(user.uid).catch(() => null),
      ]);
      setEnrollments(enr);
      setMastery(mast);
      setMetrics(mets);
      setAcademicProfile(acadProf);
      setProfileChecked(true);
      if (enr.length > 0) {
        setSelectedCohortId((prev) => (enr.some((e) => e.cohortId === prev) ? prev : enr[0].cohortId));
      }
    } catch (err) {
      console.error('Failed to load student overview:', err);
      setErrorMsg('Unable to load your cohort enrollment right now.');
    } finally {
      setLoading(false);
    }
  }, [user.uid]);

  useEffect(() => {
    void loadEnrollments();
  }, [loadEnrollments]);

  // Notify AppShell once student onboarding status is verified (gates first-login walkthrough!)
  const needsOnboarding =
    profileChecked &&
    user.primaryRole === 'student' &&
    academicProfile?.onboardingCompleted !== true;

  useEffect(() => {
    if (!profileChecked) return;
    onOnboardingReady?.(!needsOnboarding);
  }, [profileChecked, needsOnboarding, onOnboardingReady]);

  useEffect(() => {
    if (profileOpenSignal > 0) {
      setView('profile');
      setActiveNavId('profile');
      setMobileNavOpen(false);
    }
  }, [profileOpenSignal]);

  const refreshCohortState = useCallback(
    async (cohortId: string) => {
      const [delivered, cmps, pbs, acts, qas, subs] = await Promise.all([
        listDeliveredWeeksForCohort(cohortId, false),
        listMyCompletionRecords(user.uid, cohortId),
        listCohortPlaybackProgress(user.uid, cohortId),
        listCohortActivities(cohortId, false),
        listMyQuizAttempts(user.uid, cohortId),
        listMySubmissions(user.uid, cohortId),
      ]);
      setWeeks(delivered);
      setCompletions(cmps);
      setPlaybackRecords(pbs);
      setCohortActivities(acts);
      setQuizAttempts(qas);
      setSubmissions(subs);
      return delivered;
    },
    [user.uid],
  );

  useEffect(() => {
    if (!selectedCohortId) {
      setWeeks([]);
      setSelectedWeekId('');
      setBlocksByWeek({});
      setCompletions([]);
      setCohortActivities([]);
      setQuizAttempts([]);
      setSubmissions([]);
      setPlaybackRecords([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        setBlocksByWeek({});
        const delivered = await refreshCohortState(selectedCohortId);
        if (cancelled) return;
        setSelectedWeekId((prev) =>
          delivered.some((w) => w.weekId === prev) ? prev : delivered[0]?.weekId ?? '',
        );
      } catch (err) {
        console.error('Failed to load cohort weeks:', err);
        if (!cancelled) setErrorMsg('Unable to load published curriculum weeks for this cohort.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedCohortId, refreshCohortState]);

  const progression = useMemo(
    () =>
      evaluateProgrammeProgression({
        weeks,
        activities: cohortActivities,
        completions,
        quizAttempts,
        submissions,
        masteryRecords: mastery,
        blocksByWeek,
      }),
    [weeks, cohortActivities, completions, quizAttempts, submissions, mastery, blocksByWeek],
  );

  const selectedWeekGate = useMemo(
    () => progression.weeks.find((g) => g.weekId === selectedWeekId) ?? null,
    [progression, selectedWeekId],
  );

  useEffect(() => {
    setSelectedModuleId(null);
  }, [selectedWeekId]);

  const selectedWeekIsUnlocked = selectedWeekGate ? selectedWeekGate.isUnlocked : null;
  const selectedWeekLockReason = selectedWeekGate ? selectedWeekGate.lockReason : null;

  useEffect(() => {
    if (!selectedCohortId || !selectedWeekId) {
      setBackendGateMessage(null);
      return;
    }
    if (selectedWeekIsUnlocked === false) {
      setBackendGateMessage(selectedWeekLockReason);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const gated = await fetchGatedWeekContent({
          cohortId: selectedCohortId,
          weekId: selectedWeekId,
        });
        if (cancelled) return;
        if (!gated.ok) {
          if (gated.status === 403 && gated.gate && gated.gate.isUnlocked === false) {
            setBackendGateMessage(gated.gate.lockReason || gated.error);
            return;
          }
          setBackendGateMessage(null);
          setErrorMsg(gated.error || 'Unable to verify access for this week right now.');
          return;
        }
        setBackendGateMessage(null);
        setErrorMsg(null);
        const blks = await listDeliveredBlocks(selectedCohortId, selectedWeekId, false);
        if (!cancelled) {
          setBlocksByWeek((prev) => ({ ...prev, [selectedWeekId]: blks }));
        }
      } catch (err) {
        console.error('Failed to load week content:', err);
        if (!cancelled) setErrorMsg('Unable to load content blocks for this week.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedCohortId, selectedWeekId, selectedWeekIsUnlocked, selectedWeekLockReason]);

  const selectedWeek = useMemo(
    () => weeks.find((w) => w.weekId === selectedWeekId) ?? null,
    [weeks, selectedWeekId],
  );

  const activeUnlockedWeek = useMemo(
    () => progression.weeks.find((g) => g.isUnlocked && g.state !== 'completed') ?? progression.weeks[0] ?? null,
    [progression],
  );

  const completedMap = useMemo(() => {
    const map = new Map<string, CompletionRecord>();
    for (const c of completions) map.set(c.blockId, c);
    return map;
  }, [completions]);

  const playbackMap = useMemo(() => {
    const map = new Map<string, PlaybackProgress>();
    for (const p of playbackRecords) map.set(`${p.weekId}::${p.blockId}`, p);
    return map;
  }, [playbackRecords]);

  const handleSavePlayback = useCallback(
    async (payload: SavePlaybackPayload) => {
      if (!selectedWeek) return;
      const saved = await savePlaybackProgress({
        userId: user.uid,
        cohortId: selectedWeek.cohortId,
        weekId: selectedWeek.weekId,
        blockId: payload.blockId,
        positionSeconds: payload.positionSeconds,
        durationSeconds: payload.durationSeconds,
        completed: payload.completed,
      });
      setPlaybackRecords((prev) => {
        const filtered = prev.filter((p) => p.id !== saved.id);
        return [...filtered, saved];
      });
    },
    [selectedWeek, user.uid],
  );

  const completionSummary = useMemo(() => {
    const completedIds = new Set(completions.map((c) => c.blockId));
    return computeContentCompletionSummary(blocks, completedIds);
  }, [blocks, completions]);

  const handleCompleteBlock = async (
    block: RenderableBlock,
    kind: CompletionKind,
    reflectionText?: string,
  ) => {
    if (!selectedWeek) return;
    setSavingBlockId(block.blockId);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await upsertCompletionRecord({
        userId: user.uid,
        cohortId: selectedWeek.cohortId,
        programmeId: selectedWeek.programmeId,
        versionId: selectedWeek.versionId,
        weekId: selectedWeek.weekId,
        blockId: block.blockId,
        blockType: block.blockType,
        contentVersion: block.contentVersion,
        recordKind: kind,
        reflectionText,
      });
      const updated = await listMyCompletionRecords(user.uid, selectedWeek.cohortId);
      setCompletions(updated);
      setNoticeMsg(
        kind === CompletionKind.REFLECTION_SUBMITTED
          ? 'Reflection saved separately from competency mastery.'
          : 'Content completion recorded (does not mark mastery as Demonstrated).',
      );
    } catch (err) {
      console.error('Failed to save completion record:', err);
      setErrorMsg('Could not save your progress record. Please check your enrollment status.');
    } finally {
      setSavingBlockId(null);
    }
  };

  const handleSelectNav = (entry: NavEntry) => {
    setView(entry.view);
    setActiveNavId(entry.id);
    if (entry.subTab) {
      setAcademicSubTab(entry.subTab);
    }
    setMobileNavOpen(false);
  };

  if (loading) {
    return (
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="h-36 w-full rounded-xl bg-[var(--fc-surface-tint)] animate-pulse" />
        <div className="grid md:grid-cols-3 gap-5">
          <div className="h-28 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
          <div className="h-28 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
          <div className="h-28 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
        </div>
      </div>
    );
  }

  if (needsOnboarding) {
    return (
      <StudentOnboardingFlow
        user={user}
        existingProfile={academicProfile}
        onComplete={(completed) => {
          setAcademicProfile(completed);
          setView('academic');
          setActiveNavId('overview');
          onOnboardingReady?.(true);
        }}
      />
    );
  }

  const hasCohort = enrollments.length > 0;
  const activeCohort = enrollments.find((e) => e.cohortId === selectedCohortId) ?? null;

  const activeMasteryLabel =
    mastery.length > 0 ? MASTERY_LABELS[mastery[0].status] : MASTERY_LABELS[MasteryStatus.NOT_ASSESSED];

  const todayActionLabel =
    hasCohort && activeUnlockedWeek
      ? `Continue Week ${activeUnlockedWeek.weekNumber}`
      : 'Start a focused study session';

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="grid lg:grid-cols-[248px_1fr] gap-6 lg:gap-8 items-start">
        {/* Desktop Grouped Sidebar + Mobile Drawer Toggle */}
        <aside className="lg:sticky lg:top-20 space-y-4">
          <div className="flex items-center justify-between lg:hidden">
            <p className="text-sm font-semibold text-[var(--fc-ink)]">Workspace Menu</p>
            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-expanded={mobileNavOpen}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] cursor-pointer"
            >
              {mobileNavOpen ? <X className="w-4 h-4" aria-hidden="true" /> : <Menu className="w-4 h-4" aria-hidden="true" />}
              {mobileNavOpen ? 'Close' : 'Navigate'}
            </button>
          </div>

          <div
            className={`${
              mobileNavOpen ? 'block' : 'hidden'
            } lg:block fc-card p-3 sm:p-4 space-y-5`}
          >
            {enrollments.length > 1 ? (
              <div className="pb-3 border-b border-[var(--fc-border)]">
                <label
                  htmlFor="student-cohort-select"
                  className="block text-[11px] font-medium text-[var(--fc-ink-muted)] mb-1.5"
                >
                  Active Cohort
                </label>
                <select
                  id="student-cohort-select"
                  value={selectedCohortId}
                  onChange={(e) => setSelectedCohortId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs rounded-md border border-[var(--fc-border-strong)]"
                >
                  {enrollments.map((enr) => (
                    <option key={enr.cohortId} value={enr.cohortId}>
                      {enr.cohortName}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <nav aria-label="Student workspace navigation" className="space-y-4">
              {NAV_GROUPS.map((grp) => {
                const items = grp.items.filter((item) => !item.requiresCohort || hasCohort);
                if (items.length === 0) return null;
                return (
                  <div key={grp.group} className="space-y-1">
                    <p className="px-2.5 text-[11px] font-semibold tracking-wide text-[var(--fc-ink-muted)]">
                      {grp.group}
                    </p>
                    {items.map((item) => {
                      const Icon = item.icon;
                      const active = activeNavId === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-tour={item.dataTour}
                          onClick={() => handleSelectNav(item)}
                          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs sm:text-[13px] font-medium transition-colors cursor-pointer"
                          style={
                            active
                              ? {
                                  backgroundColor: 'var(--fc-accent)',
                                  color: 'var(--fc-accent-ink)',
                                }
                              : { color: 'var(--fc-ink-secondary)' }
                          }
                        >
                          <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <div className="min-w-0 space-y-6 sm:space-y-7">
          {errorMsg ? (
            <div
              className="p-4 rounded-lg border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)] flex items-start gap-2.5"
              role="alert"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          {noticeMsg ? (
            <div
              className="p-3.5 rounded-lg border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-sm text-[var(--fc-forest-ink)] flex items-start gap-2.5"
              role="status"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{noticeMsg}</span>
            </div>
          ) : null}

          {/* Contextual Atmospheric Welcome Banner (omitted on Profile Centre and Cohort Hub for single focal anchor) */}
          {view === 'profile' || view === 'cohort' || view === 'community' ? null : view === 'learning' ? (
            <AcademicBanner
              image={FC_IMAGERY.libraryStudy}
              imageAlt="Modern university reading hall with sunlit timber desks and warm brass lamps"
              kicker={activeCohort ? `Curriculum & Mastery · ${activeCohort.cohortName}` : 'Curriculum & Mastery'}
              title="Your Weekly Learning Journey"
              subtitle="Every published week stays visible so you always see what is completed, unlocked, scheduled, and required next."
              compact
              rightSlot={
                progression.totalWeeks > 0 ? (
                  <div className="text-left lg:text-right">
                    <p className="text-xs text-[#DCE4EE]">Overall progress</p>
                    <p className="font-display text-3xl font-semibold text-[#F5F2EA] tabular-nums">
                      {progression.overallProgressPct}%
                    </p>
                    <p className="text-xs text-[#DFC38D] tabular-nums">
                      {progression.completedWeeks} of {progression.totalWeeks} weeks completed
                    </p>
                  </div>
                ) : undefined
              }
            />
          ) : (
            <AcademicBanner
              dataTour="student-welcome-banner"
              image={FC_IMAGERY.campusBanner}
              imageAlt="University courtyard and limestone library illuminated at blue-hour dusk"
              kicker={
                academicProfile?.programmeName
                  ? `${academicProfile.programmeName}${academicProfile.level ? ` · ${academicProfile.level}` : ''}`
                  : 'Academic Command Centre'
              }
              title={`Welcome back, ${user.displayName}`}
              subtitle={
                activeCohort
                  ? `Enrolled in ${activeCohort.cohortName}. Track your academic position, complete today’s priorities, and move forward with clarity.`
                  : 'Manage your semesters, courses, study sessions, and academic goals with verified evidence.'
              }
              compact
              rightSlot={
                <button
                  type="button"
                  onClick={() => {
                    if (hasCohort && activeUnlockedWeek) {
                      setView('learning');
                      setActiveNavId('curriculum');
                      setSelectedWeekId(activeUnlockedWeek.weekId);
                    } else {
                      setView('academic');
                      setActiveNavId('study');
                      setAcademicSubTab('study');
                    }
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap transition-opacity hover:opacity-90"
                  style={{ backgroundColor: '#C7A66A', color: '#14243B' }}
                >
                  {todayActionLabel}
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              }
            />
          )}

          {/* Honest completion vs mastery separation strip when inside Learning */}
          {view === 'learning' && hasCohort ? (
            <section className="grid md:grid-cols-3 gap-4">
              <div className="fc-card p-5">
                <p className="text-xs text-[var(--fc-ink-muted)]">Content completion</p>
                <p className="text-lg font-semibold text-[var(--fc-ink)] mt-1 tabular-nums">
                  {selectedWeek ? completionSummary.label : 'No active week'}
                </p>
                <p className="text-xs text-[var(--fc-ink-muted)] mt-1.5 leading-relaxed">
                  {completionSummary.disclosure}
                </p>
              </div>
              <div className="fc-card p-5">
                <p className="text-xs text-[var(--fc-ink-muted)]">Competency mastery</p>
                <p className="text-lg font-semibold text-[var(--fc-ink)] mt-1">{activeMasteryLabel}</p>
                <p className="text-xs text-[var(--fc-ink-muted)] mt-1.5 leading-relaxed">
                  Separate from video watching. Awarded only through verified rubric assessment.
                </p>
              </div>
              <div className="fc-card p-5">
                <p className="text-xs text-[var(--fc-ink-muted)]">Progression status</p>
                <p className="text-lg font-semibold text-[var(--fc-ink)] mt-1 tabular-nums">
                  {progression.unlockedWeeks} unlocked · {progression.lockedWeeks} locked
                </p>
                <p className="text-xs text-[var(--fc-ink-muted)] mt-1.5 leading-relaxed">
                  Sequential unlock requirements are enforced on both interface and server.
                </p>
              </div>
            </section>
          ) : null}

          {/* Unenrolled friendly notice (never blocks personal academic tools) */}
          {!hasCohort && view === 'academic' && academicSubTab === 'state' ? (
            <div className="fc-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <GraduationCap className="w-5 h-5 shrink-0 mt-0.5" style={{ color: 'var(--fc-gold-ink)' }} aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-[var(--fc-ink)]">
                    Personal workspace active — cohort learning awaits enrollment
                  </h2>
                  <p className="text-xs text-[var(--fc-ink-secondary)] mt-1 leading-relaxed">
                    Your profile, semesters, courses, topics, study timer, and Study Pods work right now. Once enrolled in a cohort, released weeks, live sessions, and Academic Coach briefings appear automatically.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveNavId('courses');
                  setAcademicSubTab('courses');
                }}
                className="px-4 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer whitespace-nowrap shrink-0"
              >
                Manage courses
              </button>
            </div>
          ) : null}

          {/* Active Workspace View */}
          {view === 'profile' ? (
            <StudentProfileCentre
              user={user}
              academicProfile={academicProfile}
              enrollments={enrollments}
              onUserProfileChange={(patch) => onUserProfileChange?.(patch)}
              onAcademicProfileChange={(next) => setAcademicProfile(next)}
              onNavigateToCourses={() => {
                setView('academic');
                setActiveNavId('courses');
                setAcademicSubTab('courses');
              }}
              onNavigateToCoach={
                hasCohort
                  ? () => {
                      setView('intelligence');
                      setActiveNavId('coach');
                    }
                  : undefined
              }
              onSignOut={() => onSignOut?.()}
            />
          ) : view === 'academic' ? (
            <StudentAcademicPanel
              user={user}
              requestedSubTab={academicSubTab}
              onSubTabChange={(next) => {
                setAcademicSubTab(next);
                setActiveNavId(
                  next === 'courses' ? 'courses' : next === 'study' ? 'study' : 'overview',
                );
              }}
              cohortSummary={{
                hasCohort,
                cohortName: activeCohort?.cohortName,
                overallProgressPct: progression.overallProgressPct,
                completedWeeks: progression.completedWeeks,
                totalWeeks: progression.totalWeeks,
                unlockedWeekLabel: activeUnlockedWeek ? `Week ${activeUnlockedWeek.weekNumber}` : undefined,
                currentWeekNumber: activeUnlockedWeek?.weekNumber,
                currentWeekTitle: activeUnlockedWeek?.title,
                currentWeekModules: activeUnlockedWeek?.modules ?? [],
                completedModulesCount: activeUnlockedWeek?.completedModulesCount ?? 0,
                totalModulesCount: activeUnlockedWeek?.totalModulesCount ?? 0,
                currentWeekUnmetRequirements: activeUnlockedWeek?.unmetRequirements ?? [],
              }}
              onNavigateToCurriculum={
                hasCohort
                  ? () => {
                      setView('learning');
                      setActiveNavId('curriculum');
                      if (activeUnlockedWeek) setSelectedWeekId(activeUnlockedWeek.weekId);
                    }
                  : undefined
              }
              onNavigateToCoach={
                hasCohort
                  ? () => {
                      setView('intelligence');
                      setActiveNavId('coach');
                    }
                  : undefined
              }
              onNavigateToProfile={() => {
                setView('profile');
                setActiveNavId('profile');
              }}
            />
          ) : view === 'cohort' && activeCohort ? (
            <StudentCohortWorkspace
              user={user}
              enrollment={activeCohort}
              weeks={weeks}
              activities={cohortActivities}
              completions={completions}
              quizAttempts={quizAttempts}
              submissions={submissions}
              mastery={mastery}
              progression={progression}
              onOpenWeek={(weekId) => {
                setSelectedWeekId(weekId);
                setView('learning');
                setActiveNavId('curriculum');
              }}
              onOpenStudyPod={() => {
                setView('community');
                setActiveNavId('pods');
              }}
              onOpenCoach={() => {
                setView('intelligence');
                setActiveNavId('coach');
              }}
              onOpenLiveSessions={() => {
                setView('live_pod');
                setActiveNavId('live');
              }}
            />
          ) : view === 'community' ? (
            <AcademicCommunityPanel user={user} cohortId={selectedCohortId} />
          ) : view === 'live_pod' ? (
            <StudentLivePodsPanel user={user} cohortId={selectedCohortId} weeks={weeks} />
          ) : view === 'weekly_reports' ? (
            <StudentWeeklyReportsPanel
              user={user}
              cohortId={selectedCohortId}
              weeks={weeks}
              completions={completions}
              mastery={mastery}
              metrics={metrics}
            />
          ) : view === 'intelligence' ? (
            <StudentIntelligencePanel
              user={user}
              cohortId={selectedCohortId}
              weeks={weeks}
              blocks={blocks}
              completions={completions}
              mastery={mastery}
              metrics={metrics}
            />
          ) : view === 'ecosystem' ? (
            <div className="space-y-6">
              <AcademicBanner
                image={FC_IMAGERY.graduationCrest}
                imageAlt="Graduation cap and tied diploma on a wooden lectern by sandstone university columns"
                kicker="Achievement & Next Steps"
                title="Opportunities, Graduation & Verified Certificates"
                subtitle="Explore curated scholarships, internships, and fellowships, and verify official programme credentials issued after human review."
                compact
              />
              <StudentEcosystemPanel
                user={user}
                cohortId={selectedCohortId}
                onNavigateView={(target) => {
                  setView(target);
                  const map: Record<string, string> = {
                    learning: 'curriculum',
                    weekly_reports: 'weekly_reports',
                    community: 'pods',
                    live_pod: 'live',
                    intelligence: 'coach',
                    ecosystem: 'ecosystem',
                    profile: 'profile',
                  };
                  setActiveNavId(map[target] ?? 'overview');
                }}
                onOpenProfile={() => {
                  setView('profile');
                  setActiveNavId('profile');
                }}
              />
            </div>
          ) : weeks.length === 0 ? (
            <AcademicEmptyState
              title="No released weeks yet"
              description="Your cohort does not currently have any published weeks open for viewing. Draft weeks stay hidden until an administrator publishes them."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setView('academic');
                    setActiveNavId('overview');
                    setAcademicSubTab('state');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md cursor-pointer"
                  style={{
                    backgroundColor: 'var(--fc-accent)',
                    color: 'var(--fc-accent-ink)',
                  }}
                >
                  <Compass className="w-4 h-4" aria-hidden="true" />
                  Return to Overview
                </button>
              }
            />
          ) : (
            <div className="space-y-6">
              {/* Overall Curriculum Progress Bar */}
              <div className="fc-card p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-[var(--fc-ink-muted)]">Sequential Programme Progression</p>
                    <p className="text-sm font-semibold text-[var(--fc-ink)] mt-0.5 tabular-nums">
                      {progression.completedWeeks} of {progression.totalWeeks} weeks completed · {progression.overallProgressPct}% overall
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs tabular-nums">
                    <span className="text-[var(--fc-forest-ink)] font-medium">{progression.completedWeeks} completed</span>
                    <span className="text-[var(--fc-accent-text)] font-medium">{progression.unlockedWeeks} unlocked</span>
                    <span className="text-[var(--fc-ink-muted)]">{progression.lockedWeeks} locked</span>
                    {progression.awaitingScheduleWeeks > 0 ? (
                      <span className="text-[var(--fc-warn-ink)]">{progression.awaitingScheduleWeeks} scheduled</span>
                    ) : null}
                  </div>
                </div>
                <div className="h-2 w-full bg-[var(--fc-surface-tint)] rounded-full overflow-hidden">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${progression.overallProgressPct}%`,
                      backgroundColor: 'var(--fc-gold)',
                    }}
                  />
                </div>
                {progression.programmeCompleted ? (
                  <p className="text-xs font-medium text-[var(--fc-forest-ink)]">
                    Programme completed! All sequential week progression gates have been satisfied.
                  </p>
                ) : null}
              </div>

              <div className="grid lg:grid-cols-[290px_1fr] gap-6 lg:gap-8 items-start">
                {/* Complete published week roadmap */}
                <aside className="fc-card p-4 space-y-2">
                  <div className="flex items-center justify-between px-2">
                    <p className="text-xs font-medium text-[var(--fc-ink-muted)]">All published weeks</p>
                    <span className="text-[11px] font-mono text-[var(--fc-ink-muted)] tabular-nums">
                      {progression.totalWeeks} total
                    </span>
                  </div>
                  <div className="divide-y divide-[var(--fc-border)]">
                    {weeks.map((wk) => {
                      const gate = progression.weeks.find((g) => g.weekId === wk.weekId);
                      const state = gate?.state ?? 'current_unlocked';
                      const isLocked = gate ? !gate.isUnlocked : false;
                      const isActive = selectedWeekId === wk.weekId;

                      return (
                        <button
                          key={wk.weekId}
                          type="button"
                          onClick={() => setSelectedWeekId(wk.weekId)}
                          className={`w-full text-left px-2.5 py-3 rounded-lg cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-[var(--fc-surface-tint)] text-[var(--fc-ink)]'
                              : isLocked
                                ? 'text-[var(--fc-ink-muted)] hover:bg-[var(--fc-surface-muted)]'
                                : 'text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                              Week {wk.weekNumber}
                            </p>
                            {state === 'completed' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--fc-forest-ink)] shrink-0" aria-hidden="true" />
                            ) : state === 'awaiting_scheduled_release' ? (
                              <Clock className="w-3.5 h-3.5 text-[var(--fc-warn-ink)] shrink-0" aria-hidden="true" />
                            ) : state === 'locked' ? (
                              <Lock className="w-3.5 h-3.5 text-[var(--fc-ink-muted)] shrink-0" aria-hidden="true" />
                            ) : state === 'assessment_failed' ? (
                              <AlertCircle className="w-3.5 h-3.5 text-[var(--fc-danger-ink)] shrink-0" aria-hidden="true" />
                            ) : null}
                          </div>
                          <p className="text-sm font-medium mt-0.5">{wk.title}</p>
                          <div className="mt-1.5">
                            <StatusBadge
                              tone={weekStateBadgeTone(state)}
                              label={gate?.stateLabel ?? 'Available'}
                            />
                          </div>
                          {gate && gate.requiredPassPct != null && !gate.quizSummary.passed && !isLocked ? (
                            <p className="text-[11px] text-[var(--fc-ink-muted)] mt-1">
                              Pass quiz ({gate.requiredPassPct}% min) to unlock next week
                            </p>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </aside>

                {/* Active week content or explicit lock screen */}
                {selectedWeek ? (
                  <div className="space-y-7 min-w-0">
                    <div className="fc-card p-6 md:p-7 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                          Week {selectedWeek.weekNumber} · Release {selectedWeek.releaseAt.slice(0, 10)}
                        </p>
                        {selectedWeekGate ? (
                          <StatusBadge
                            tone={
                              backendGateMessage
                                ? selectedWeekGate.state === 'awaiting_scheduled_release'
                                  ? 'warning'
                                  : 'locked'
                                : weekStateBadgeTone(selectedWeekGate.state)
                            }
                            label={
                              backendGateMessage
                                ? selectedWeekGate.state === 'awaiting_scheduled_release'
                                  ? selectedWeekGate.stateLabel
                                  : 'Locked'
                                : selectedWeekGate.stateLabel
                            }
                          />
                        ) : null}
                      </div>
                      <h2 className="font-display text-2xl md:text-3xl font-semibold text-[var(--fc-ink)]">
                        {selectedWeek.title}
                      </h2>
                      {selectedWeek.centralQuestion ? (
                        <p className="text-[15px] text-[var(--fc-ink)]">{selectedWeek.centralQuestion}</p>
                      ) : null}
                      {selectedWeek.whyItMatters ? (
                        <p className="text-sm text-[var(--fc-ink-secondary)] leading-relaxed">
                          {selectedWeek.whyItMatters}
                        </p>
                      ) : null}
                      {selectedWeekGate ? (
                        backendGateMessage || !selectedWeekGate.isUnlocked ? (
                          <p className="text-xs text-[var(--fc-ink-secondary)] pt-3 border-t border-[var(--fc-border)]">
                            <span className="font-semibold text-[var(--fc-ink)]">To unlock this week:</span>{' '}
                            {backendGateMessage || selectedWeekGate.lockReason || 'Complete the previous week first.'}
                          </p>
                        ) : (
                          <p className="text-xs text-[var(--fc-ink-secondary)] pt-3 border-t border-[var(--fc-border)]">
                            <span className="font-semibold text-[var(--fc-ink)]">To complete this week:</span>{' '}
                            {selectedWeekGate.unlockRequirementLabel}
                          </p>
                        )
                      ) : null}
                      {selectedWeek.learningObjectives.length > 0 && (!selectedWeekGate || selectedWeekGate.isUnlocked) ? (
                        <div className="pt-4 border-t border-[var(--fc-border)]">
                          <p className="text-xs font-semibold text-[var(--fc-ink-secondary)] mb-2">
                            Learning objectives
                          </p>
                          <ul className="list-disc pl-5 space-y-1 text-sm text-[var(--fc-ink)]">
                            {selectedWeek.learningObjectives.map((obj, idx) => (
                              <li key={idx}>{obj}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>

                    {backendGateMessage || (selectedWeekGate && !selectedWeekGate.isUnlocked) ? (
                      <div className="fc-card p-8 text-center space-y-3">
                        {selectedWeekGate?.state === 'awaiting_scheduled_release' ? (
                          <Clock className="w-7 h-7 text-[var(--fc-warn-ink)] mx-auto" aria-hidden="true" />
                        ) : (
                          <Lock className="w-7 h-7 text-[var(--fc-ink-muted)] mx-auto" aria-hidden="true" />
                        )}
                        <h3 className="font-display text-xl font-semibold text-[var(--fc-ink)]">
                          {selectedWeekGate?.state === 'awaiting_scheduled_release'
                            ? 'Awaiting scheduled cohort release'
                            : `Week ${selectedWeek.weekNumber} is currently locked`}
                        </h3>
                        <p className="text-sm text-[var(--fc-ink-secondary)] max-w-lg mx-auto leading-relaxed">
                          {backendGateMessage ||
                            selectedWeekGate?.lockReason ||
                            `Complete Week ${Math.max(1, selectedWeek.weekNumber - 1)} to unlock Week ${selectedWeek.weekNumber}.`}
                        </p>
                        {selectedWeekGate?.blockingWeekId && selectedWeekGate.blockingWeekNumber != null ? (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => setSelectedWeekId(selectedWeekGate.blockingWeekId!)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                            >
                              Go to Week {selectedWeekGate.blockingWeekNumber}
                            </button>
                          </div>
                        ) : null}
                        <p className="text-xs text-[var(--fc-ink-muted)]">
                          Access to locked lesson content and videos is enforced on the server.
                        </p>
                      </div>
                    ) : (
                      <>
                        {/* 4-Module Weekly Pathway (FIRST CLASS Curriculum Structure) */}
                        {selectedWeekGate && selectedWeekGate.modules.length > 0 ? (
                          <section className="fc-card p-5 sm:p-6 space-y-4">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <div>
                                <h3 className="text-base font-semibold text-[var(--fc-ink)]">
                                  Weekly modules ({selectedWeekGate.completedModulesCount} / {selectedWeekGate.totalModulesCount} complete)
                                </h3>
                                <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                                  Complete each module&apos;s learning content and pass its end-of-module assessment to progress sequentially.
                                </p>
                              </div>
                              {selectedModuleId ? (
                                <button
                                  type="button"
                                  onClick={() => setSelectedModuleId(null)}
                                  className="text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                                >
                                  Show all modules
                                </button>
                              ) : null}
                            </div>

                            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              {selectedWeekGate.modules.map((mod, idx) => {
                                const isFocused = selectedModuleId === mod.moduleId;
                                const modBlocksCount = blocks.filter((b) => b.moduleId === mod.moduleId).length;
                                const doneBlocksCount = blocks.filter(
                                  (b) => b.moduleId === mod.moduleId && completedMap.has(b.blockId),
                                ).length;
                                return (
                                  <button
                                    key={mod.moduleId}
                                    type="button"
                                    onClick={() =>
                                      setSelectedModuleId((prev) => (prev === mod.moduleId ? null : mod.moduleId))
                                    }
                                    className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer space-y-2 ${
                                      isFocused
                                        ? 'border-[var(--fc-accent)] bg-[var(--fc-surface-muted)]'
                                        : mod.isUnlocked
                                          ? 'border-[var(--fc-border)] bg-[var(--fc-surface)] hover:bg-[var(--fc-surface-muted)]'
                                          : 'border-[var(--fc-border)] bg-[var(--fc-canvas)] opacity-80'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fc-accent-text)] tabular-nums">
                                        Module {idx + 1}
                                      </span>
                                      {!mod.isUnlocked ? (
                                        <Lock className="w-3.5 h-3.5 text-[var(--fc-ink-muted)] shrink-0" aria-hidden="true" />
                                      ) : null}
                                    </div>
                                    <p className="text-xs font-semibold text-[var(--fc-ink)] line-clamp-2 leading-snug">
                                      {mod.title}
                                    </p>
                                    <StatusBadge tone={moduleStateBadgeTone(mod.state)} label={mod.stateLabel} />
                                    <p className="text-[11px] text-[var(--fc-ink-muted)] tabular-nums">
                                      {modBlocksCount > 0 ? `${doneBlocksCount}/${modBlocksCount} lessons` : 'No lessons assigned'}
                                      {mod.requiresAssessment && mod.assessment.requiredPassPct != null
                                        ? ` · Pass ≥ ${mod.assessment.requiredPassPct}%`
                                        : ''}
                                    </p>
                                    {!mod.isUnlocked && mod.lockReason ? (
                                      <p className="text-[11px] text-[var(--fc-ink-secondary)] leading-snug">
                                        {mod.lockReason}
                                      </p>
                                    ) : null}
                                  </button>
                                );
                              })}
                            </div>
                          </section>
                        ) : null}

                        {/* Module-grouped content + end-of-module assessment */}
                        {(selectedWeekGate?.modules ?? [])
                          .filter((mod) => !selectedModuleId || mod.moduleId === selectedModuleId)
                          .map((mod) => {
                            const modBlocks = blocks.filter((b) => b.moduleId === mod.moduleId);
                            const hasModuleActivities = cohortActivities.some(
                              (a) => a.weekId === selectedWeek.weekId && a.moduleId === mod.moduleId,
                            );
                            if (modBlocks.length === 0 && !hasModuleActivities && !selectedModuleId) {
                              return null;
                            }
                            return (
                              <section key={mod.moduleId} className="space-y-4">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--fc-border)] pb-2">
                                  <div>
                                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fc-accent-text)] tabular-nums">
                                      Module {mod.orderIndex}
                                    </p>
                                    <h3 className="text-lg font-semibold text-[var(--fc-ink)]">{mod.title}</h3>
                                    {mod.description ? (
                                      <p className="text-xs text-[var(--fc-ink-secondary)] mt-0.5">{mod.description}</p>
                                    ) : null}
                                  </div>
                                  <StatusBadge tone={moduleStateBadgeTone(mod.state)} label={mod.stateLabel} />
                                </div>

                                {!mod.isUnlocked ? (
                                  <div className="fc-card p-6 text-center space-y-2">
                                    <Lock className="w-5 h-5 text-[var(--fc-ink-muted)] mx-auto" aria-hidden="true" />
                                    <p className="text-sm font-medium text-[var(--fc-ink)]">
                                      {mod.title} is currently locked
                                    </p>
                                    <p className="text-xs text-[var(--fc-ink-secondary)] max-w-md mx-auto">
                                      {mod.lockReason || 'Complete the previous module and pass its required assessment to unlock this module.'}
                                    </p>
                                  </div>
                                ) : (
                                  <>
                                    {modBlocks.length > 0 ? (
                                      modBlocks.map((b) => {
                                        const record = completedMap.get(b.blockId);
                                        return (
                                          <BlockRenderer
                                            key={b.blockId}
                                            block={b}
                                            cohortId={selectedWeek.cohortId}
                                            weekId={selectedWeek.weekId}
                                            isCompleted={Boolean(record)}
                                            savedReflection={record?.reflectionText ?? ''}
                                            saving={savingBlockId === b.blockId}
                                            savedPlayback={playbackMap.get(`${selectedWeek.weekId}::${b.blockId}`) ?? null}
                                            onSavePlayback={handleSavePlayback}
                                            onComplete={handleCompleteBlock}
                                          />
                                        );
                                      })
                                    ) : (
                                      <p className="text-xs text-[var(--fc-ink-muted)] px-1">
                                        No learning content blocks have been assigned to this module yet.
                                      </p>
                                    )}

                                    <StudentActivitiesPanel
                                      user={user}
                                      cohortId={selectedWeek.cohortId}
                                      weekId={selectedWeek.weekId}
                                      moduleIdFilter={mod.moduleId}
                                      heading={`Module ${mod.orderIndex} Quiz & Assessment`}
                                      minPassPct={mod.assessment.requiredPassPct ?? selectedWeekGate?.requiredPassPct ?? null}
                                      onProgressionChanged={async () => {
                                        if (selectedCohortId) {
                                          await refreshCohortState(selectedCohortId);
                                        }
                                      }}
                                    />
                                  </>
                                )}
                              </section>
                            );
                          })}

                        {/* Legacy / week-level unassigned section blocks */}
                        {!selectedModuleId &&
                          selectedWeek.visibleSectionKeys.map((secKey) => {
                            const secBlocks = blocks.filter((b) => !b.moduleId && b.sectionKey === secKey);
                            if (secBlocks.length === 0) return null;
                            return (
                              <section key={secKey} className="space-y-4">
                                <h3 className="text-base font-semibold text-[var(--fc-accent-text)] border-b border-[var(--fc-border)] pb-2">
                                  {SECTION_LABELS[secKey]}
                                </h3>
                                {secBlocks.map((b) => {
                                  const record = completedMap.get(b.blockId);
                                  return (
                                    <BlockRenderer
                                      key={b.blockId}
                                      block={b}
                                      cohortId={selectedWeek.cohortId}
                                      weekId={selectedWeek.weekId}
                                      isCompleted={Boolean(record)}
                                      savedReflection={record?.reflectionText ?? ''}
                                      saving={savingBlockId === b.blockId}
                                      savedPlayback={playbackMap.get(`${selectedWeek.weekId}::${b.blockId}`) ?? null}
                                      onSavePlayback={handleSavePlayback}
                                      onComplete={handleCompleteBlock}
                                    />
                                  );
                                })}
                              </section>
                            );
                          })}

                        {!selectedModuleId ? (
                          <StudentActivitiesPanel
                            user={user}
                            cohortId={selectedWeek.cohortId}
                            weekId={selectedWeek.weekId}
                            moduleIdFilter="__unassigned__"
                            heading="Week-Level Activities & Assessment"
                            minPassPct={selectedWeekGate?.requiredPassPct ?? null}
                            onProgressionChanged={async () => {
                              if (selectedCohortId) {
                                await refreshCohortState(selectedCohortId);
                              }
                            }}
                          />
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
