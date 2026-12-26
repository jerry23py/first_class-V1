import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Compass,
  Flame,
  GraduationCap,
  HeartHandshake,
  Layers,
  Lock,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
  Target,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type { ModuleGateSummary, ModuleProgressState } from '../../domain/progressionEngine.ts';
import { FC_IMAGERY, StatusBadge, type StatusTone } from '../common/DesignPrimitives.tsx';
import { BulkCourseImportPanel } from './BulkCourseImportPanel.tsx';
import {
  AssessmentTrendChart,
  CourseBarRow,
  CoursePerformanceEmpty,
  ProgressRing,
  type AssessmentTrendPoint,
} from './DashboardCharts.tsx';
import {
  buildAcademicState,
  classifyLegacyWeeklyReportRisk,
} from '../../domain/academicEngine.ts';
import {
  createAcademicCourse,
  createAcademicMission,
  createAcademicSemester,
  createCourseAssessment,
  deleteAcademicCourse,
  deleteCourseAssessment,
  finishStudySession,
  getAcademicProfile,
  listAcademicCourses,
  listAcademicMissions,
  listAcademicSemesters,
  listCourseAssessments,
  listCourseTopics,
  listStudySessions,
  startStudySession,
  updateMissionStatus,
  updateSemesterStatus,
} from '../../services/academicService.ts';
import type {
  AcademicCourse,
  AcademicMission,
  AcademicSemester,
  CourseAssessment,
  CourseAssessmentType,
  CourseTopic,
  SemesterStatus,
  StudentAcademicProfile,
  StudySession,
  UserProfile,
} from '../../types/domain.ts';

export interface StudentCohortSummary {
  hasCohort: boolean;
  cohortName?: string;
  overallProgressPct: number;
  completedWeeks: number;
  totalWeeks: number;
  unlockedWeekLabel?: string;
  currentWeekNumber?: number;
  currentWeekTitle?: string;
  currentWeekModules?: ModuleGateSummary[];
  completedModulesCount?: number;
  totalModulesCount?: number;
  currentWeekUnmetRequirements?: string[];
}

function moduleDashboardBadgeTone(state: ModuleProgressState): StatusTone {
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

interface StudentAcademicPanelProps {
  user: UserProfile;
  requestedSubTab?: SubTab;
  onSubTabChange?: (next: SubTab) => void;
  cohortSummary?: StudentCohortSummary | null;
  onNavigateToCurriculum?: () => void;
  onNavigateToCoach?: () => void;
  onNavigateToProfile?: () => void;
}

type SubTab = 'state' | 'courses' | 'study';

function formatElapsed(startedAtIso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - Date.parse(startedAtIso)) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function statusTone(status: string): string {
  if (status === 'MEASURED' || status === 'SAFE' || status === 'Strong') return 'text-[var(--fc-forest-ink)]';
  if (status === 'WARNING' || status === 'ACTIONABLE' || status === 'PARTIAL_EVIDENCE' || status === 'Steady') {
    return 'text-[var(--fc-warn-ink)]';
  }
  if (status === 'DANGER' || status === 'URGENT' || status === 'Declining' || status === 'Needs Attention') {
    return 'text-[var(--fc-danger-ink)]';
  }
  return 'text-[var(--fc-ink-muted)]';
}

function riskToBadge(band: string): { tone: StatusTone; label: string } {
  if (band === 'SAFE') return { tone: 'success', label: 'On Track' };
  if (band === 'WARNING') return { tone: 'warning', label: 'Needs Focus' };
  if (band === 'DANGER') return { tone: 'danger', label: 'At Risk' };
  return { tone: 'neutral', label: 'Not Measured' };
}

function formatShortDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso.slice(0, 10);
  return new Date(parsed).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function StudentAcademicPanel({
  user,
  requestedSubTab,
  onSubTabChange,
  cohortSummary,
  onNavigateToCurriculum,
  onNavigateToCoach,
  onNavigateToProfile,
}: StudentAcademicPanelProps) {
  const [subTab, setSubTabState] = useState<SubTab>(requestedSubTab ?? 'state');
  const setSubTab = useCallback(
    (next: SubTab) => {
      setSubTabState(next);
      onSubTabChange?.(next);
    },
    [onSubTabChange],
  );
  useEffect(() => {
    if (requestedSubTab && requestedSubTab !== subTab) {
      setSubTabState(requestedSubTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedSubTab]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [profile, setProfile] = useState<StudentAcademicProfile | null>(null);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [selectedSemesterId, setSelectedSemesterId] = useState('');
  const [courses, setCourses] = useState<AcademicCourse[]>([]);
  const [courseTopics, setCourseTopics] = useState<CourseTopic[]>([]);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [assessments, setAssessments] = useState<CourseAssessment[]>([]);
  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [missions, setMissions] = useState<AcademicMission[]>([]);
  const [missionForm, setMissionForm] = useState({ title: '', objective: '', targetMinutes: '45' });
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Semester / Course / Assessment form states
  const [semForm, setSemForm] = useState({
    label: '',
    academicYear: '2026/2027',
    termName: 'First Semester',
    startDate: '',
    endDate: '',
  });
  const [courseForm, setCourseForm] = useState({
    code: '',
    title: '',
    creditUnits: '3',
    selfConfidencePct: '',
  });
  const [asmtForm, setAsmtForm] = useState({
    courseId: '',
    type: 'test' as CourseAssessmentType,
    title: '',
    scorePct: '',
    takenAt: new Date().toISOString().slice(0, 10),
  });
  const [sessionForm, setSessionForm] = useState({
    courseId: '',
    focusLabel: '',
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [prof, sems, crs, tops, asmts, sess, msns] = await Promise.all([
        getAcademicProfile(user.uid),
        listAcademicSemesters(user.uid),
        listAcademicCourses(user.uid),
        listCourseTopics(user.uid),
        listCourseAssessments(user.uid),
        listStudySessions(user.uid),
        listAcademicMissions(user.uid),
      ]);
      setProfile(prof);
      setSemesters(sems);
      setCourses(crs);
      setCourseTopics(tops);
      setAssessments(asmts);
      setSessions(sess);
      setMissions(msns);

      if (sems.length > 0) {
        setSelectedSemesterId((prev) =>
          sems.some((s) => s.id === prev) ? prev : sems[0].id,
        );
      }
    } catch (err) {
      console.error('Failed to load academic records:', err);
      setErrorMsg('Unable to load your academic profile and intelligence records right now.');
    } finally {
      setLoading(false);
    }
  }, [user.uid]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.status === 'active') ?? null,
    [sessions],
  );

  useEffect(() => {
    if (!activeSession) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeSession]);

  const semesterCourses = useMemo(
    () => courses.filter((c) => c.semesterId === selectedSemesterId),
    [courses, selectedSemesterId],
  );

  const semesterAssessments = useMemo(
    () => assessments.filter((a) => a.semesterId === selectedSemesterId),
    [assessments, selectedSemesterId],
  );

  const academicState = useMemo(
    () =>
      buildAcademicState({
        profile,
        courses: semesterCourses,
        assessments: semesterAssessments,
        sessions,
        weeklyReportRisk: 'none',
      }),
    [profile, semesterCourses, semesterAssessments, sessions],
  );

  const legacyRiskNote = useMemo(() => classifyLegacyWeeklyReportRisk(null), []);

  const selectedSemester = useMemo(
    () => semesters.find((s) => s.id === selectedSemesterId) ?? null,
    [semesters, selectedSemesterId],
  );

  const totalCreditUnits = useMemo(() => {
    const validUnits = semesterCourses
      .map((c) => c.creditUnits)
      .filter((u): u is number => typeof u === 'number' && Number.isFinite(u) && u > 0);
    if (validUnits.length === 0) return null;
    return Math.round(validUnits.reduce((acc, u) => acc + u, 0) * 10) / 10;
  }, [semesterCourses]);

  const assessmentTrendPoints = useMemo<AssessmentTrendPoint[]>(() => {
    const courseById = new Map(courses.map((c) => [c.id, c]));
    return semesterAssessments.map((a) => ({
      id: a.id,
      takenAt: a.takenAt,
      dateLabel: formatShortDate(a.takenAt),
      scorePct: a.scorePct,
      title: a.title,
      courseCode: courseById.get(a.courseId)?.code ?? 'Course',
      typeLabel: a.type.toUpperCase(),
    }));
  }, [semesterAssessments, courses]);

  const recentActivities = useMemo(() => {
    const courseById = new Map(courses.map((c) => [c.id, c]));
    const items: Array<{
      id: string;
      kind: 'assessment' | 'session' | 'mission';
      title: string;
      meta: string;
      sortTime: number;
    }> = [];

    for (const a of assessments.slice(0, 12)) {
      const code = courseById.get(a.courseId)?.code ?? 'Course';
      const ts = Date.parse(a.takenAt);
      items.push({
        id: `asmt_${a.id}`,
        kind: 'assessment',
        title: `Logged ${code} · ${a.title}`,
        meta: `${a.scorePct}% (self-reported) · ${formatShortDate(a.takenAt)}`,
        sortTime: Number.isFinite(ts) ? ts : 0,
      });
    }

    for (const s of sessions.slice(0, 12)) {
      const ts = Date.parse(s.endedAtIso || s.startedAtIso);
      const statusText =
        s.status === 'completed'
          ? `${s.durationMinutes} min completed`
          : s.status === 'active'
            ? 'In progress'
            : 'Abandoned';
      items.push({
        id: `sess_${s.id}`,
        kind: 'session',
        title: s.focusLabel,
        meta: `Study session · ${statusText} · ${formatShortDate(s.startedAtIso)}`,
        sortTime: Number.isFinite(ts) ? ts : 0,
      });
    }

    for (const m of missions.slice(0, 10)) {
      const ts = Date.parse(m.completedAtIso || m.startedAtIso);
      items.push({
        id: `msn_${m.id}`,
        kind: 'mission',
        title: m.title,
        meta: `Mission (${m.status}) · ${m.targetMinutes} min · ${formatShortDate(m.startedAtIso)}`,
        sortTime: Number.isFinite(ts) ? ts : 0,
      });
    }

    return items.sort((a, b) => b.sortTime - a.sortTime).slice(0, 6);
  }, [assessments, sessions, missions, courses]);

  const activeMissionsCount = useMemo(
    () => missions.filter((m) => m.status === 'active').length,
    [missions],
  );

  const heroRing = useMemo(() => {
    if (cohortSummary?.hasCohort && cohortSummary.totalWeeks > 0) {
      return {
        percent: cohortSummary.overallProgressPct,
        valueLabel: `${cohortSummary.overallProgressPct}%`,
        caption: 'Programme',
        subCaption: `${cohortSummary.completedWeeks} of ${cohortSummary.totalWeeks} weeks completed`,
      };
    }
    if (semesterCourses.length > 0) {
      const pct = Math.round((academicState.semester.measuredCoursesCount / semesterCourses.length) * 100);
      return {
        percent: pct,
        valueLabel: `${pct}%`,
        caption: 'Assessed',
        subCaption: `${academicState.semester.measuredCoursesCount} of ${semesterCourses.length} courses measured`,
      };
    }
    if (academicState.goal.progressPct !== null) {
      return {
        percent: academicState.goal.progressPct,
        valueLabel: `${academicState.goal.progressPct}%`,
        caption: 'Goal Progress',
        subCaption: academicState.goal.goalTitle,
      };
    }
    return {
      percent: null,
      valueLabel: '—',
      caption: 'Not measured',
      subCaption: 'Add courses or enrol in a cohort',
    };
  }, [cohortSummary, semesterCourses.length, academicState.semester.measuredCoursesCount, academicState.goal]);

  const statusChecklist = useMemo(() => {
    const items: Array<{ key: string; state: 'done' | 'warn' | 'pending'; label: string }> = [];
    items.push({
      key: 'profile',
      state: profile?.onboardingCompleted ? 'done' : 'pending',
      label: profile?.onboardingCompleted
        ? 'Academic profile & goal recorded'
        : 'Complete academic profile & baseline goal',
    });
    items.push({
      key: 'courses',
      state: semesterCourses.length > 0 ? 'done' : 'pending',
      label:
        semesterCourses.length > 0
          ? `${semesterCourses.length} course${semesterCourses.length === 1 ? '' : 's'} registered in active semester`
          : 'Add your active semester courses',
    });
    items.push({
      key: 'assessments',
      state: semesterAssessments.length > 0 ? 'done' : 'pending',
      label:
        semesterAssessments.length > 0
          ? `${semesterAssessments.length} assessment${semesterAssessments.length === 1 ? '' : 's'} logged this semester`
          : 'Log completed tests or exam scores',
    });
    if (academicState.study.weeklyConsistencyPct !== null) {
      items.push({
        key: 'study',
        state: academicState.study.weeklyConsistencyPct >= 60 ? 'done' : 'warn',
        label: `Weekly study consistency at ${academicState.study.weeklyConsistencyPct}%`,
      });
    } else {
      items.push({
        key: 'study',
        state: 'pending',
        label: 'Start a timed study session this week',
      });
    }
    if (academicState.topPriorityCourse) {
      const tc = academicState.topPriorityCourse;
      items.push({
        key: 'priority',
        state: tc.priority.band === 'URGENT' ? 'warn' : 'done',
        label: `Top priority: ${tc.measurement.code}${tc.measurement.scorePct !== null ? ` (${tc.measurement.scorePct}%)` : ''}`,
      });
    }
    return items.slice(0, 5);
  }, [profile, semesterCourses.length, semesterAssessments.length, academicState.study.weeklyConsistencyPct, academicState.topPriorityCourse]);

  const parseOptNum = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  };

  const handleCreateSemester = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const created = await createAcademicSemester(user.uid, {
        label: semForm.label,
        academicYear: semForm.academicYear,
        termName: semForm.termName,
        status: 'active',
        startDate: semForm.startDate,
        endDate: semForm.endDate,
      });
      setSemForm({ label: '', academicYear: semForm.academicYear, termName: 'First Semester', startDate: '', endDate: '' });
      setSelectedSemesterId(created.id);
      await loadAll();
      setNoticeMsg(`Semester "${created.label}" created.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create semester.');
    } finally {
      setBusy(false);
    }
  };

  const handleSemesterStatus = async (semId: string, status: SemesterStatus) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateSemesterStatus(user.uid, semId, status);
      await loadAll();
      setNoticeMsg(`Semester marked ${status}. Historical records are preserved.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update semester status.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCourse = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSemesterId) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await createAcademicCourse(user.uid, {
        semesterId: selectedSemesterId,
        code: courseForm.code,
        title: courseForm.title,
        creditUnits: courseForm.creditUnits.trim() === '' ? null : Number(courseForm.creditUnits),
        selfConfidencePct: parseOptNum(courseForm.selfConfidencePct),
      });
      setCourseForm({ code: '', title: '', creditUnits: '', selfConfidencePct: '' });
      await loadAll();
      setNoticeMsg('Course added to the selected semester.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add course.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAssessment = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSemesterId || !asmtForm.courseId) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await createCourseAssessment(user.uid, {
        semesterId: selectedSemesterId,
        courseId: asmtForm.courseId,
        type: asmtForm.type,
        title: asmtForm.title,
        scorePct: Number(asmtForm.scorePct),
        takenAt: asmtForm.takenAt,
      });
      setAsmtForm({ ...asmtForm, title: '', scorePct: '' });
      await loadAll();
      setNoticeMsg('Assessment score recorded as self-reported evidence.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not record assessment.');
    } finally {
      setBusy(false);
    }
  };

  const handleStartSession = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await startStudySession(user.uid, {
        semesterId: selectedSemesterId || '',
        courseId: sessionForm.courseId || '',
        focusLabel: sessionForm.focusLabel,
      });
      setSessionForm({ courseId: '', focusLabel: '' });
      setNowMs(Date.now());
      await loadAll();
      setNoticeMsg('Study session started. Complete it to count toward weekly consistency.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not start study session.');
    } finally {
      setBusy(false);
    }
  };

  const handleFinishSession = async (status: 'completed' | 'abandoned') => {
    if (!activeSession) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await finishStudySession({ userId: user.uid, session: activeSession, status });
      await loadAll();
      setNoticeMsg(
        status === 'completed'
          ? 'Study session completed and counted toward weekly consistency.'
          : 'Study session abandoned (does not count toward consistency).',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update study session.');
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchFocusMission = async () => {
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await createAcademicMission(user.uid, {
        courseId: academicState.topPriorityCourse?.measurement.courseId ?? '',
        title: academicState.todaysFocus.headline.slice(0, 140),
        objective: academicState.todaysFocus.nextBestAction.slice(0, 400),
        targetMinutes: 45,
        source: 'focus_engine',
      });
      await loadAll();
      setNoticeMsg('Mission launched from Today’s Academic Focus. Completing a mission never awards verified mastery.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not launch mission.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCustomMission = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await createAcademicMission(user.uid, {
        courseId: '',
        title: missionForm.title,
        objective: missionForm.objective,
        targetMinutes: Number(missionForm.targetMinutes) || 45,
        source: 'student_created',
      });
      setMissionForm({ title: '', objective: '', targetMinutes: '45' });
      await loadAll();
      setNoticeMsg('Mission added to your active list.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create mission.');
    } finally {
      setBusy(false);
    }
  };

  const handleMissionStatus = async (missionId: string, status: 'completed' | 'abandoned') => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateMissionStatus(user.uid, missionId, status);
      await loadAll();
      setNoticeMsg(
        status === 'completed'
          ? 'Mission marked completed and archived in history (does not award verified mastery).'
          : 'Mission marked abandoned and retained in history.',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update mission.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-12 w-72 rounded-lg bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
        <div className="grid xl:grid-cols-[minmax(0,1fr)_316px] gap-6">
          <div className="space-y-6">
            <div className="h-48 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
            <div className="grid lg:grid-cols-2 gap-6">
              <div className="h-72 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
              <div className="h-72 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
            </div>
          </div>
          <div className="space-y-6">
            <div className="h-72 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
            <div className="h-56 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  const riskBadge = riskToBadge(academicState.risk.band);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-[1.75rem] font-semibold text-[var(--fc-ink)]">
            Academic State
          </h2>
          <p className="text-xs sm:text-sm text-[var(--fc-ink-muted)] mt-0.5">
            Track real progress, identify priorities early, and focus on your next best action.
          </p>
        </div>

        <div
          className="inline-flex flex-wrap rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface)] p-1 gap-1"
          role="tablist"
          aria-label="Academic State views"
        >
          {[
            { id: 'state', label: 'Overview', icon: Compass },
            { id: 'courses', label: 'Semesters & Courses', icon: BookOpen },
            { id: 'study', label: 'Study Timer & Missions', icon: Clock },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id as SubTab)}
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  subTab === item.id ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}

      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-sm text-[var(--fc-forest-ink)]">
          {noticeMsg}
        </div>
      ) : null}

      {subTab === 'state' ? (
        <div className="space-y-6">
          {/* Two-Column Command Centre Grid inspired by reference layout */}
          <div className="grid xl:grid-cols-[minmax(0,1fr)_316px] gap-6 items-start">
            {/* Primary Main Column */}
            <div className="min-w-0 space-y-6">
              {/* Academic Summary Hero Card (Progress Ring + 4 Real KPI Tiles) */}
              <section
                data-tour="student-five-questions"
                aria-label="Academic Summary"
                className="fc-card p-5 sm:p-6"
              >
                <div className="flex flex-col md:flex-row md:items-center gap-6">
                  <ProgressRing
                    percent={heroRing.percent}
                    valueLabel={heroRing.valueLabel}
                    caption={heroRing.caption}
                    subCaption={heroRing.subCaption}
                  />

                  <div className="flex-1 min-w-0 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <GraduationCap className="w-4 h-4 text-[var(--fc-gold-ink)]" aria-hidden="true" />
                        <h3 className="text-base font-semibold text-[var(--fc-ink)]">Academic Summary</h3>
                      </div>
                      {cohortSummary?.hasCohort && onNavigateToCurriculum ? (
                        <button
                          type="button"
                          onClick={onNavigateToCurriculum}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer whitespace-nowrap"
                        >
                          {cohortSummary.unlockedWeekLabel || 'Open Curriculum'}
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>

                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="p-3.5 rounded-lg bg-[var(--fc-surface-muted)] space-y-1">
                        <p className="text-[11px] font-medium text-[var(--fc-ink-muted)]">CGPA</p>
                        <p className="text-lg font-semibold text-[var(--fc-ink)] tabular-nums leading-tight">
                          {academicState.cgpa.current !== null
                            ? academicState.cgpa.current.toFixed(2)
                            : 'Not set'}
                        </p>
                        <p className="text-[11px] text-[var(--fc-ink-muted)] tabular-nums">
                          {academicState.cgpa.current !== null
                            ? `Out of ${academicState.cgpa.scale.toFixed(1)}${academicState.cgpa.target != null ? ` · Goal ${academicState.cgpa.target.toFixed(2)}` : ''}`
                            : onNavigateToProfile
                              ? 'Set in Profile'
                              : 'Self-reported'}
                        </p>
                      </div>

                      <div className="p-3.5 rounded-lg bg-[var(--fc-surface-muted)] space-y-1">
                        <p className="text-[11px] font-medium text-[var(--fc-ink-muted)]">Assessed Courses</p>
                        <p className="text-lg font-semibold text-[var(--fc-ink)] tabular-nums leading-tight">
                          {semesterCourses.length > 0
                            ? `${academicState.semester.measuredCoursesCount} / ${semesterCourses.length}`
                            : '0 added'}
                        </p>
                        <p className="text-[11px] text-[var(--fc-ink-muted)] tabular-nums">
                          {academicState.semester.scorePct !== null
                            ? `Avg ${academicState.semester.scorePct}%`
                            : 'No scores yet'}
                        </p>
                      </div>

                      <div className="p-3.5 rounded-lg bg-[var(--fc-surface-muted)] space-y-1">
                        <p className="text-[11px] font-medium text-[var(--fc-ink-muted)]">Current Semester</p>
                        <p className="text-sm font-semibold text-[var(--fc-ink)] leading-tight truncate" title={selectedSemester?.label ?? 'Not created'}>
                          {selectedSemester ? selectedSemester.termName || selectedSemester.label : 'None active'}
                        </p>
                        <p className="text-[11px] text-[var(--fc-ink-muted)] tabular-nums truncate">
                          {selectedSemester ? selectedSemester.academicYear : 'Create in Courses'}
                        </p>
                      </div>

                      <div className="p-3.5 rounded-lg bg-[var(--fc-surface-muted)] space-y-1">
                        <p className="text-[11px] font-medium text-[var(--fc-ink-muted)]">Academic Risk</p>
                        <p className={`text-lg font-semibold tabular-nums leading-tight ${statusTone(academicState.risk.band)}`}>
                          {academicState.risk.points !== null
                            ? `${academicState.risk.points} pts`
                            : '—'}
                        </p>
                        <p className="text-[11px] text-[var(--fc-ink-muted)] truncate">
                          {riskBadge.label}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* Current Week — 4-Module Curriculum Pathway */}
              {cohortSummary?.hasCohort && cohortSummary.currentWeekModules && cohortSummary.currentWeekModules.length > 0 ? (
                <section aria-label="Current Week Modules" className="fc-card p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Layers className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                        <h3 className="text-base font-semibold text-[var(--fc-ink)]">
                          {cohortSummary.currentWeekNumber != null
                            ? `Week ${cohortSummary.currentWeekNumber}: ${cohortSummary.currentWeekTitle || 'Current Week'}`
                            : 'Current Week Modules'}
                        </h3>
                      </div>
                      <p className="text-xs text-[var(--fc-ink-muted)] mt-1 tabular-nums">
                        {cohortSummary.completedModulesCount ?? 0} of {cohortSummary.totalModulesCount ?? cohortSummary.currentWeekModules.length} modules complete
                        {' · '}Complete each module&apos;s content and end-of-module assessment to unlock the next.
                      </p>
                    </div>
                    {onNavigateToCurriculum ? (
                      <button
                        type="button"
                        onClick={onNavigateToCurriculum}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Continue Curriculum
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    {cohortSummary.currentWeekModules.map((mod, idx) => (
                      <div
                        key={mod.moduleId}
                        className={`p-3.5 rounded-lg border space-y-2 ${
                          mod.isUnlocked
                            ? 'border-[var(--fc-border)] bg-[var(--fc-surface-muted)]'
                            : 'border-[var(--fc-border)] bg-[var(--fc-canvas)] opacity-80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fc-accent-text)] tabular-nums">
                            Module {idx + 1}
                          </span>
                          {mod.isUnlocked ? (
                            <StatusBadge tone={moduleDashboardBadgeTone(mod.state)} label={mod.stateLabel} />
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--fc-ink-muted)]">
                              <Lock className="w-3 h-3" aria-hidden="true" />
                              Locked
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-[var(--fc-ink)] leading-snug">{mod.title}</p>
                        <p className="text-[11px] text-[var(--fc-ink-muted)] tabular-nums">
                          {mod.blocksCount > 0
                            ? `${mod.completedBlocksCount}/${mod.blocksCount} lessons complete`
                            : 'No lessons assigned yet'}
                          {mod.requiresAssessment
                            ? mod.assessment.passed
                              ? ' · Quiz passed'
                              : mod.assessment.pendingManualReview || mod.assessment.awaitingSubmissionReview
                                ? ' · Awaiting review'
                                : mod.state === 'assessment_failed'
                                  ? ' · Retry required'
                                  : ` · Assessment required${mod.assessment.requiredPassPct != null ? ` (${mod.assessment.requiredPassPct}% min)` : ''}`
                            : ' · No assessment gate'}
                        </p>
                        {!mod.isUnlocked && mod.lockReason ? (
                          <p className="text-[11px] text-[var(--fc-ink-secondary)] leading-snug">
                            {mod.lockReason}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {cohortSummary.currentWeekUnmetRequirements && cohortSummary.currentWeekUnmetRequirements.length > 0 ? (
                    <div className="pt-3 border-t border-[var(--fc-border)] space-y-1">
                      <p className="text-[11px] font-semibold text-[var(--fc-ink-secondary)]">
                        Remaining to unlock next week
                      </p>
                      <ul className="space-y-0.5 text-xs text-[var(--fc-ink-muted)] list-disc pl-4">
                        {cohortSummary.currentWeekUnmetRequirements.slice(0, 4).map((req, i) => (
                          <li key={i}>{req}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* Analytics Pair: Assessment Trend & Course Performance */}
              <div className="grid lg:grid-cols-2 gap-6 items-stretch">
                <section className="fc-card p-5 flex flex-col justify-between space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <TrendingUp className="w-4 h-4 text-[var(--fc-accent-text)] shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Performance Trend</h3>
                        <p className="text-[11px] text-[var(--fc-ink-muted)]">Your logged test &amp; exam scores</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSubTab('courses')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Log score
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <AssessmentTrendChart
                    points={assessmentTrendPoints}
                    onLogAssessment={() => setSubTab('courses')}
                  />
                </section>

                <section className="fc-card p-5 flex flex-col space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <BookOpen className="w-4 h-4 text-[var(--fc-accent-text)] shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Course Performance</h3>
                        <p className="text-[11px] text-[var(--fc-ink-muted)]">Self-reported scores &amp; priority</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSubTab('courses')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      View all
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {academicState.courses.length === 0 ? (
                    <CoursePerformanceEmpty onAddCourse={() => setSubTab('courses')} />
                  ) : (
                    <div className="space-y-3.5 flex-1">
                      {academicState.courses.slice(0, 6).map((ci) => (
                        <CourseBarRow
                          key={ci.measurement.courseId}
                          code={ci.measurement.code}
                          title={ci.measurement.title}
                          scorePct={ci.measurement.scorePct}
                          priorityBand={ci.priority.band}
                          metaLabel={`${ci.priority.band} · Trend: ${ci.measurement.trend}`}
                        />
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Detail Pair: Active Courses Table & Recent Activity Timeline */}
              <div className="grid lg:grid-cols-[1.28fr_0.92fr] gap-6 items-stretch">
                <section className="fc-card p-5 flex flex-col space-y-4 min-w-0">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Layers className="w-4 h-4 text-[var(--fc-accent-text)] shrink-0" aria-hidden="true" />
                      <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Current Courses</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSubTab('courses')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      View all
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {academicState.courses.length === 0 ? (
                    <p className="text-xs text-[var(--fc-ink-muted)] py-6 text-center rounded-lg bg-[var(--fc-surface-muted)]">
                      No courses registered in the active semester yet. Add courses to see units, priority, and verified mastery status.
                    </p>
                  ) : (
                    <div className="overflow-x-auto -mx-1 px-1">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--fc-border)] text-[var(--fc-ink-muted)]">
                            <th className="py-2 pr-3 font-medium">Course</th>
                            <th className="py-2 pr-3 font-medium text-right whitespace-nowrap">Units</th>
                            <th className="py-2 pr-3 font-medium text-right whitespace-nowrap">Score</th>
                            <th className="py-2 pr-3 font-medium whitespace-nowrap">Priority</th>
                            <th className="py-2 font-medium text-right whitespace-nowrap">Mastery</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--fc-border)]">
                          {academicState.courses.slice(0, 6).map((ci) => {
                            const rawCourse = semesterCourses.find((c) => c.id === ci.measurement.courseId);
                            return (
                              <tr key={ci.measurement.courseId} className="hover:bg-[var(--fc-surface-muted)]/60 transition-colors">
                                <td className="py-2.5 pr-3 min-w-[140px]">
                                  <p className="font-semibold text-[var(--fc-ink)]">{ci.measurement.code}</p>
                                  <p className="text-[11px] text-[var(--fc-ink-secondary)] truncate max-w-[190px]">
                                    {ci.measurement.title}
                                  </p>
                                  {rawCourse?.lecturerOrClass ? (
                                    <p className="text-[11px] text-[var(--fc-ink-muted)] truncate max-w-[190px]">
                                      {rawCourse.lecturerOrClass}
                                    </p>
                                  ) : null}
                                </td>
                                <td className="py-2.5 pr-3 text-right tabular-nums text-[var(--fc-ink-secondary)]">
                                  {ci.measurement.creditUnits ?? '—'}
                                </td>
                                <td className="py-2.5 pr-3 text-right tabular-nums font-medium text-[var(--fc-ink)] whitespace-nowrap">
                                  {ci.measurement.scorePct !== null ? `${ci.measurement.scorePct}%` : '—'}
                                </td>
                                <td className={`py-2.5 pr-3 font-medium whitespace-nowrap ${statusTone(ci.priority.band)}`}>
                                  {ci.priority.band === 'NO_PRIORITY_EVIDENCE' ? 'Pending' : ci.priority.band}
                                </td>
                                <td className="py-2.5 text-right tabular-nums text-[var(--fc-ink-muted)] whitespace-nowrap">
                                  {ci.measurement.verifiedMasteryPct !== null
                                    ? `${ci.measurement.verifiedMasteryPct}%`
                                    : 'Unassessed'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section className="fc-card p-5 flex flex-col space-y-4 min-w-0">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Clock className="w-4 h-4 text-[var(--fc-accent-text)] shrink-0" aria-hidden="true" />
                      <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Recent Activity</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSubTab('study')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Study timer
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {recentActivities.length === 0 ? (
                    <p className="text-xs text-[var(--fc-ink-muted)] py-6 text-center rounded-lg bg-[var(--fc-surface-muted)]">
                      Logged assessments, completed study sessions, and academic missions appear here automatically.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--fc-border)]">
                      {recentActivities.map((item) => {
                        const Icon =
                          item.kind === 'assessment'
                            ? ClipboardList
                            : item.kind === 'session'
                              ? Clock
                              : Target;
                        return (
                          <li key={item.id} className="py-2.5 flex items-start gap-3">
                            <span
                              className="w-7 h-7 rounded-md flex items-center justify-center shrink-0 mt-0.5"
                              style={{
                                backgroundColor: 'var(--fc-surface-tint)',
                                color: 'var(--fc-accent-text)',
                              }}
                              aria-hidden="true"
                            >
                              <Icon className="w-3.5 h-3.5" />
                            </span>
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-xs font-medium text-[var(--fc-ink)] leading-snug line-clamp-1">
                                {item.title}
                              </p>
                              <p className="text-[11px] text-[var(--fc-ink-muted)] tabular-nums">
                                {item.meta}
                              </p>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>
            </div>

            {/* Right Contextual Intelligence Rail */}
            <aside className="space-y-6">
              {/* Academic Status & Next Best Action */}
              <section className="fc-card p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Academic Status</h3>
                  </div>
                  <StatusBadge tone={riskBadge.tone} label={riskBadge.label} />
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-[var(--fc-gold-ink)]">Today&apos;s Priority Focus</p>
                  <p className="text-sm font-semibold text-[var(--fc-ink)] leading-snug">
                    {academicState.todaysFocus.headline}
                  </p>
                  <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed">
                    {academicState.todaysFocus.nextBestAction}
                  </p>
                </div>

                <ul className="space-y-2 pt-2 border-t border-[var(--fc-border)]">
                  {statusChecklist.map((entry) => (
                    <li key={entry.key} className="flex items-start gap-2 text-xs text-[var(--fc-ink-secondary)]">
                      {entry.state === 'done' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--fc-forest-ink)] shrink-0 mt-0.5" aria-hidden="true" />
                      ) : entry.state === 'warn' ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-[var(--fc-warn-ink)] shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-[var(--fc-ink-muted)] shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span className="leading-snug">{entry.label}</span>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLaunchFocusMission()}
                  className="w-full px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50 transition-opacity hover:opacity-90"
                  style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                >
                  Accept Focus as Mission
                </button>
                <p className="text-[11px] text-[var(--fc-ink-muted)] leading-snug">
                  {legacyRiskNote.note}
                </p>
              </section>

              {/* Quick Stats (Strictly Real Student Figures) */}
              <section className="fc-card p-5 space-y-3.5">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Quick Stats</h3>
                </div>

                <ul className="divide-y divide-[var(--fc-border)]">
                  {[
                    {
                      label: 'Total Credit Units',
                      value: totalCreditUnits !== null ? `${totalCreditUnits} cu` : 'Unspecified',
                      Icon: Layers,
                    },
                    {
                      label: 'Study Time (30d)',
                      value: `${academicState.study.studyMinutesLast30d} min`,
                      Icon: Clock,
                    },
                    {
                      label: 'Weekly Consistency',
                      value:
                        academicState.study.weeklyConsistencyPct !== null
                          ? `${academicState.study.weeklyConsistencyPct}%`
                          : 'No activity',
                      Icon: TrendingUp,
                    },
                    {
                      label: 'Study Streak',
                      value: `${academicState.study.currentStreakDays} day${academicState.study.currentStreakDays === 1 ? '' : 's'}`,
                      Icon: Flame,
                    },
                    {
                      label: 'Active Missions',
                      value: String(activeMissionsCount),
                      Icon: Target,
                    },
                  ].map((stat) => {
                    const Icon = stat.Icon;
                    return (
                      <li key={stat.label} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-7 h-7 rounded-md flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: 'var(--fc-surface-muted)',
                              color: 'var(--fc-accent-text)',
                            }}
                            aria-hidden="true"
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </span>
                          <span className="text-xs text-[var(--fc-ink-secondary)] truncate">{stat.label}</span>
                        </div>
                        <span className="text-xs font-semibold text-[var(--fc-ink)] tabular-nums shrink-0">
                          {stat.value}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>

              {/* Editorial FIRST CLASS Motto & Support Card */}
              <section
                className="relative overflow-hidden rounded-xl border p-5"
                style={{
                  borderColor: 'var(--fc-banner-border)',
                  backgroundColor: '#14243B',
                }}
              >
                <img
                  src={FC_IMAGERY.libraryStudy}
                  alt="Quiet university reading hall with warm lighting"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover object-center"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0"
                  style={{ background: 'var(--fc-scrim)' }}
                />
                <div className="relative z-10 space-y-3">
                  <p className="font-display text-base font-semibold leading-snug text-[#F5F2EA]">
                    &ldquo;First class isn&rsquo;t a result you hope for. It&rsquo;s a level you train for.&rdquo;
                  </p>
                  <p className="text-[11px] text-[#DFC38D]">FIRST CLASS</p>
                  {cohortSummary?.hasCohort && onNavigateToCoach ? (
                    <button
                      type="button"
                      onClick={onNavigateToCoach}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-opacity hover:opacity-90"
                      style={{ backgroundColor: '#C7A66A', color: '#14243B' }}
                    >
                      <HeartHandshake className="w-3.5 h-3.5" aria-hidden="true" />
                      Open Academic Coach
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSubTab('study')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-opacity hover:opacity-90"
                      style={{ backgroundColor: '#C7A66A', color: '#14243B' }}
                    >
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      Start Study Session
                    </button>
                  )}
                </div>
              </section>
            </aside>
          </div>

          {/* Decision-Engine Academic Missions (history preserved; never awards verified mastery) */}
          <section className="fc-card p-5 sm:p-6 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-[var(--fc-ink)]">Academic Missions ({missions.length})</h3>
              <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                Accept Today&apos;s Focus or create a custom mission. History is retained permanently; completing missions never awards verified mastery.
              </p>
            </div>

            <form onSubmit={handleCreateCustomMission} className="grid sm:grid-cols-[1fr_1.4fr_110px_auto] gap-2.5 items-end">
              <input
                required
                value={missionForm.title}
                onChange={(e) => setMissionForm({ ...missionForm, title: e.target.value })}
                className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                placeholder="Mission title"
              />
              <input
                required
                value={missionForm.objective}
                onChange={(e) => setMissionForm({ ...missionForm, objective: e.target.value })}
                className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                placeholder="Concrete outcome / action"
              />
              <input
                type="number"
                min="5"
                max="600"
                value={missionForm.targetMinutes}
                onChange={(e) => setMissionForm({ ...missionForm, targetMinutes: e.target.value })}
                className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                placeholder="Mins"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                Add Mission
              </button>
            </form>

            {missions.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">No missions launched yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--fc-border)] text-xs">
                {missions.slice(0, 12).map((m) => (
                  <li key={m.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 max-w-2xl">
                      <p className="text-sm font-medium text-[var(--fc-ink)]">{m.title}</p>
                      <p className="text-[var(--fc-ink-secondary)]">{m.objective}</p>
                      <p className="text-[var(--fc-ink-muted)] font-mono tabular-nums">
                        {m.status} · {m.targetMinutes} min · {m.source === 'focus_engine' ? 'from Focus' : 'self-created'}
                      </p>
                    </div>
                    {m.status === 'active' ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleMissionStatus(m.id, 'completed')}
                          className="px-3 py-1.5 text-xs font-medium rounded border cursor-pointer disabled:opacity-50"
                          style={{
                            backgroundColor: 'var(--fc-forest-bg)',
                            borderColor: 'var(--fc-forest-border)',
                            color: 'var(--fc-forest-ink)',
                          }}
                        >
                          Complete
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleMissionStatus(m.id, 'abandoned')}
                          className="px-3 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] text-[var(--fc-ink-secondary)] rounded cursor-pointer disabled:opacity-50"
                        >
                          Abandon
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 11 Transformation Dimensions Coverage (NO fabricated overall Transformation Score) */}
          <section className="fc-card p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-start gap-2">
                <Award className="w-4 h-4 text-[var(--fc-gold-ink)] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-base font-semibold text-[var(--fc-ink)]">
                    Transformation Dimensions Coverage (11)
                  </h3>
                  <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">{academicState.transformation.disclosure}</p>
                </div>
              </div>
              <span className="text-sm font-mono font-semibold text-[var(--fc-accent-text)] tabular-nums">
                {academicState.transformation.evidenceCoveragePct}% coverage
              </span>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {academicState.transformation.dimensions.map((dim) => (
                <div key={dim.key} className="rounded-lg bg-[var(--fc-surface-muted)] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--fc-ink)]">{dim.label}</span>
                    <span className={`text-[11px] font-mono ${statusTone(dim.status)}`}>
                      {dim.status}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-[var(--fc-ink)] mt-1 tabular-nums">{dim.valueLabel}</p>
                  <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5">{dim.note}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : null}

      {subTab === 'courses' ? (
        <div className="space-y-6">
          {/* Semester management */}
          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-[var(--fc-ink)]">Semesters (Historical Records Preserved)</h3>
              {semesters.length > 0 ? (
                <select
                  value={selectedSemesterId}
                  onChange={(e) => setSelectedSemesterId(e.target.value)}
                  className="px-3 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                >
                  {semesters.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label} ({s.status})
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            <form onSubmit={handleCreateSemester} className="grid sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Label *</label>
                <input
                  required
                  value={semForm.label}
                  onChange={(e) => setSemForm({ ...semForm, label: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  placeholder="e.g. 2026/27 Semester 1"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Academic Year *</label>
                <input
                  required
                  value={semForm.academicYear}
                  onChange={(e) => setSemForm({ ...semForm, academicYear: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Term *</label>
                <input
                  required
                  value={semForm.termName}
                  onChange={(e) => setSemForm({ ...semForm, termName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md disabled:opacity-50 cursor-pointer"
              >
                Add Semester
              </button>
            </form>

            {selectedSemesterId ? (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--fc-border)]">
                {(['active', 'completed', 'archived'] as SemesterStatus[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    disabled={busy}
                    onClick={() => handleSemesterStatus(selectedSemesterId, st)}
                    className="px-3 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                  >
                    Mark {st}
                  </button>
                ))}
              </div>
            ) : null}
          </section>

          {selectedSemesterId ? (
            <div className="space-y-6">
              {showBulkImport ? (
                <BulkCourseImportPanel
                  userId={user.uid}
                  semesterId={selectedSemesterId}
                  semesterLabel={semesters.find((s) => s.id === selectedSemesterId)?.label}
                  institution={profile?.institution}
                  department={profile?.department}
                  existingCourses={courses}
                  onCancel={() => setShowBulkImport(false)}
                  onImported={async (summary) => {
                    await loadAll();
                    setShowBulkImport(false);
                    setNoticeMsg(
                      `Imported ${summary.createdCourses} new course(s), updated ${summary.updatedCourses}, and saved ${summary.createdTopics} structured topic(s).`,
                    );
                  }}
                />
              ) : null}

              <div className="grid lg:grid-cols-2 gap-6 items-start">
              {/* Courses */}
              <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-[var(--fc-ink)]">Courses &amp; Intelligence Breakdown</h3>
                  <button
                    type="button"
                    onClick={() => setShowBulkImport((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[var(--fc-accent-text)]" />
                    Paste My Courses and Topics
                  </button>
                </div>
                <form onSubmit={handleCreateCourse} className="grid sm:grid-cols-2 gap-3">
                  <input
                    required
                    value={courseForm.code}
                    onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value })}
                    className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    placeholder="Code (e.g. CSC 201)"
                  />
                  <input
                    required
                    value={courseForm.title}
                    onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })}
                    className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    placeholder="Course title"
                  />
                  <input
                    type="number"
                    min="0"
                    max="20"
                    step="0.5"
                    value={courseForm.creditUnits}
                    onChange={(e) => setCourseForm({ ...courseForm, creditUnits: e.target.value })}
                    className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    placeholder="Credit units (optional)"
                  />
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={courseForm.selfConfidencePct}
                    onChange={(e) => setCourseForm({ ...courseForm, selfConfidencePct: e.target.value })}
                    className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    placeholder="Self-confidence % (optional)"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="sm:col-span-2 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md disabled:opacity-50 cursor-pointer"
                  >
                    Add Course
                  </button>
                </form>

                {academicState.courses.length === 0 ? (
                  <p className="text-xs text-[var(--fc-ink-muted)]">No courses added for this semester yet.</p>
                ) : (
                  <div className="divide-y divide-[var(--fc-border)]">
                    {academicState.courses.map((ci) => {
                      const topicsForCourse = courseTopics.filter(
                        (t) => t.courseId === ci.measurement.courseId,
                      );
                      return (
                      <div key={ci.measurement.courseId} className="py-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-[var(--fc-ink)]">
                              {ci.measurement.code} · {ci.measurement.title}
                            </p>
                            <p className="text-xs text-[var(--fc-ink-muted)] tabular-nums">
                              {ci.measurement.creditUnits != null ? `${ci.measurement.creditUnits} cu` : 'Credit units unspecified'} · Score: {ci.measurement.scorePct !== null ? `${ci.measurement.scorePct}%` : 'Not measured'} · Trend: {ci.measurement.trend}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void deleteAcademicCourse(user.uid, ci.measurement.courseId).then(loadAll)}
                            className="p-1 text-[var(--fc-ink-muted)] hover:text-[var(--fc-danger-ink)] cursor-pointer"
                            title="Delete course"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="text-xs text-[var(--fc-ink-secondary)] tabular-nums">
                          Priority: <span className={statusTone(ci.priority.band)}>{ci.priority.band}{ci.priority.score !== null ? ` (${ci.priority.score})` : ''}</span>
                          {' · '}
                          Readiness (presentation): {ci.readiness.readinessPct !== null ? `${ci.readiness.readinessPct}%` : 'Not measured'}
                          {' · '}
                          Verified mastery: {ci.measurement.verifiedMasteryPct !== null ? `${ci.measurement.verifiedMasteryPct}%` : 'Not assessed'}
                        </p>
                        {topicsForCourse.length > 0 ? (
                          <div className="pt-1.5 pl-3 border-l-2 border-[var(--fc-border)] space-y-0.5">
                            <p className="text-[11px] font-medium text-[var(--fc-ink-muted)]">
                              Structured topics ({topicsForCourse.length})
                            </p>
                            {topicsForCourse.map((t) => (
                              <p key={t.id} className="text-[11px] text-[var(--fc-ink-secondary)]">
                                {t.numbering ? `${t.numbering} — ` : ''}{t.title}
                                {t.subtopics.length > 0 ? ` (${t.subtopics.join(', ')})` : ''}
                              </p>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Assessments */}
              <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
                <h3 className="text-base font-semibold text-[var(--fc-ink)]">Tests &amp; Exams (Self-Reported Provenance)</h3>
                <form onSubmit={handleCreateAssessment} className="grid sm:grid-cols-2 gap-3">
                  <select
                    required
                    value={asmtForm.courseId}
                    onChange={(e) => setAsmtForm({ ...asmtForm, courseId: e.target.value })}
                    className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value="">Select course...</option>
                    {semesterCourses.map((c) => (
                      <option key={c.id} value={c.id}>{c.code} — {c.title}</option>
                    ))}
                  </select>
                  <select
                    value={asmtForm.type}
                    onChange={(e) => setAsmtForm({ ...asmtForm, type: e.target.value as CourseAssessmentType })}
                    className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value="test">Test</option>
                    <option value="exam">Exam</option>
                    <option value="assignment">Assignment</option>
                  </select>
                  <input
                    required
                    value={asmtForm.title}
                    onChange={(e) => setAsmtForm({ ...asmtForm, title: e.target.value })}
                    className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    placeholder="Title (e.g. Midterm Test 1)"
                  />
                  <input
                    required
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    value={asmtForm.scorePct}
                    onChange={(e) => setAsmtForm({ ...asmtForm, scorePct: e.target.value })}
                    className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    placeholder="Score %"
                  />
                  <input
                    required
                    type="date"
                    value={asmtForm.takenAt}
                    onChange={(e) => setAsmtForm({ ...asmtForm, takenAt: e.target.value })}
                    className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  />
                  <button
                    type="submit"
                    disabled={busy || !asmtForm.courseId}
                    className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md disabled:opacity-50 cursor-pointer"
                  >
                    Log Score
                  </button>
                </form>

                {semesterAssessments.length === 0 ? (
                  <p className="text-xs text-[var(--fc-ink-muted)]">No assessments recorded for this semester yet.</p>
                ) : (
                  <ul className="divide-y divide-[var(--fc-border)] text-xs">
                    {semesterAssessments.map((a) => {
                      const course = semesterCourses.find((c) => c.id === a.courseId);
                      return (
                        <li key={a.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-medium text-[var(--fc-ink)]">
                              {course?.code ?? 'Course'} · {a.title} ({a.type})
                            </p>
                            <p className="text-[var(--fc-ink-muted)] tabular-nums">
                              {a.scorePct}% · {a.takenAt} · {a.source.replace('_', ' ')}
                            </p>
                          </div>
                          {a.source === 'self_reported' ? (
                            <button
                              type="button"
                              onClick={() => void deleteCourseAssessment(user.uid, a.id).then(loadAll)}
                              className="p-1 text-[var(--fc-ink-muted)] hover:text-[var(--fc-danger-ink)] cursor-pointer"
                              title="Delete assessment"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {subTab === 'study' ? (
        <div className="grid lg:grid-cols-[1fr_1.2fr] gap-6 items-start">
          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <h3 className="text-base font-semibold text-[var(--fc-ink)]">Timed Study Session</h3>
            <p className="text-xs text-[var(--fc-ink-muted)]">
              Only completed sessions count toward weekly consistency (target: 5 distinct study days/week). Study time never awards verified mastery.
            </p>

            {activeSession ? (
              <div className="p-4 rounded-md border border-[var(--fc-accent)] bg-[var(--fc-surface-tint)] space-y-3">
                <p className="text-xs font-medium text-[var(--fc-accent-text)]">Active Session</p>
                <p className="text-base font-semibold text-[var(--fc-ink)]">{activeSession.focusLabel}</p>
                <p className="text-3xl font-mono font-semibold text-[var(--fc-ink)] tabular-nums">
                  {formatElapsed(activeSession.startedAtIso, nowMs)}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleFinishSession('completed')}
                    className="px-4 py-2 text-xs font-medium rounded-md border flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--fc-forest-bg)',
                      borderColor: 'var(--fc-forest-border)',
                      color: 'var(--fc-forest-ink)',
                    }}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Complete Session
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleFinishSession('abandoned')}
                    className="px-4 py-2 text-xs font-medium border border-[var(--fc-border-strong)] text-[var(--fc-ink-secondary)] rounded-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Abandon
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleStartSession} className="space-y-3">
                <div>
                  <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Focus Label *</label>
                  <input
                    required
                    value={sessionForm.focusLabel}
                    onChange={(e) => setSessionForm({ ...sessionForm, focusLabel: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    placeholder="e.g. Retrieval practice — Chapter 4"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Linked Course (optional)</label>
                  <select
                    value={sessionForm.courseId}
                    onChange={(e) => setSessionForm({ ...sessionForm, courseId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value="">General study</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>{c.code} — {c.title}</option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  Start Study Session
                </button>
              </form>
            )}
          </section>

          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <h3 className="text-base font-semibold text-[var(--fc-ink)]">Recent Sessions ({sessions.length})</h3>
            {sessions.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">No study sessions logged yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--fc-border)] text-xs">
                {sessions.slice(0, 15).map((s) => (
                  <li key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-[var(--fc-ink)]">{s.focusLabel}</p>
                      <p className="text-[var(--fc-ink-muted)] tabular-nums">
                        {s.startedAtIso.slice(0, 10)} · {s.status}
                        {s.status === 'completed' ? ` · ${s.durationMinutes} min` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
