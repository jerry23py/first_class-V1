import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, GraduationCap, BookOpen, Sparkles, ArrowRight, ArrowLeft } from 'lucide-react';
import {
  buildAcademicState,
} from '../../domain/academicEngine.ts';
import {
  DIAGNOSTIC_DOMAINS,
  diagnosticInputSchema,
  summarizeDiagnosticBaseline,
} from '../../domain/modulesEngine.ts';
import {
  createAcademicCourse,
  createAcademicSemester,
  getAcademicProfile,
  listAcademicCourses,
  listAcademicSemesters,
  listCourseTopics,
  saveAcademicProfileAndGoal,
} from '../../services/academicService.ts';
import { createAcademicDiagnostic, listMyDiagnostics } from '../../services/modulesService.ts';
import type {
  AcademicCourse,
  AcademicDiagnostic,
  AcademicSemester,
  CourseTopic,
  DiagnosticDomainKey,
  DiagnosticResponseMap,
  StudentAcademicProfile,
  UserProfile,
} from '../../types/domain.ts';
import { AcademicBanner, FC_IMAGERY } from '../common/DesignPrimitives.tsx';
import { BulkCourseImportPanel } from './BulkCourseImportPanel.tsx';

interface StudentOnboardingFlowProps {
  user: UserProfile;
  existingProfile: StudentAcademicProfile | null;
  onComplete: (completedProfile: StudentAcademicProfile) => void;
}

const EMPTY_DIAGNOSTIC: DiagnosticResponseMap = {
  performance_readiness: null,
  study_discipline: null,
  consistency: null,
  time_management: null,
  exam_preparation: null,
  academic_confidence: null,
  goal_alignment: null,
};

const STEPS = [
  'Academic Profile',
  'Diagnostic Baseline',
  'Current Semester',
  'Courses & Topics',
  'Confirm & Start',
];

export function StudentOnboardingFlow({
  user,
  existingProfile,
  onComplete,
}: StudentOnboardingFlowProps) {
  const initialStep = Math.max(0, Math.min(STEPS.length - 1, existingProfile?.onboardingStep ?? 0));
  const [step, setStep] = useState<number>(initialStep);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [profileState, setProfileState] = useState<StudentAcademicProfile | null>(existingProfile);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [courses, setCourses] = useState<AcademicCourse[]>([]);
  const [topics, setTopics] = useState<CourseTopic[]>([]);
  const [diagnostics, setDiagnostics] = useState<AcademicDiagnostic[]>([]);
  const [activeSemesterId, setActiveSemesterId] = useState('');
  const [showBulkImport, setShowBulkImport] = useState(true);

  // Step 0: Profile
  const [profileForm, setProfileForm] = useState({
    institution: existingProfile?.institution ?? '',
    faculty: existingProfile?.faculty ?? '',
    department: existingProfile?.department ?? '',
    level: existingProfile?.level ?? '100 Level',
    programmeName: existingProfile?.programmeName ?? '',
    academicInterestsText: (existingProfile?.academicInterests ?? []).join(', '),
    cgpaScale: existingProfile?.cgpaScale ?? 5,
    currentCgpa: existingProfile?.currentCgpa != null ? String(existingProfile.currentCgpa) : '',
    targetCgpa: existingProfile?.targetCgpa != null ? String(existingProfile.targetCgpa) : '',
    preferredStudyTime: existingProfile?.preferredStudyTime ?? 'evening',
    learningPreference: existingProfile?.learningPreference ?? 'mixed',
    primaryChallenge: existingProfile?.primaryChallenge ?? '',
    academicTarget: existingProfile?.academicTarget ?? '',
    goalTitle: existingProfile?.goalTitle ?? '',
  });

  // Step 1: Original Diagnostic Baseline
  const [responses, setResponses] = useState<DiagnosticResponseMap>({ ...EMPTY_DIAGNOSTIC });
  const [strengthsText, setStrengthsText] = useState('');
  const [challengesText, setChallengesText] = useState('');
  const [priorityGoalSummary, setPriorityGoalSummary] = useState(
    existingProfile?.academicTarget ?? '',
  );

  // Step 2: Current Semester
  const [semForm, setSemForm] = useState({
    label: '2026/2027 First Semester',
    academicYear: '2026/2027',
    termName: 'First Semester',
    startDate: '',
    endDate: '',
    academicTarget: existingProfile?.academicTarget ?? '',
  });

  // Step 3: Manual quick course add
  const [manualCourse, setManualCourse] = useState({
    code: '',
    title: '',
    creditUnits: '',
    lecturerOrClass: '',
    description: '',
  });

  const loadExisting = useCallback(async () => {
    try {
      const [sems, crs, tops, diags] = await Promise.all([
        listAcademicSemesters(user.uid),
        listAcademicCourses(user.uid),
        listCourseTopics(user.uid),
        listMyDiagnostics(user.uid),
      ]);
      setSemesters(sems);
      setCourses(crs);
      setTopics(tops);
      setDiagnostics(diags);
      if (sems.length > 0) {
        setActiveSemesterId((prev) => (sems.some((s) => s.id === prev) ? prev : sems[0].id));
      }
    } catch (err) {
      console.error('Failed to load onboarding state:', err);
    }
  }, [user.uid]);

  useEffect(() => {
    void loadExisting();
  }, [loadExisting]);

  const diagSummary = useMemo(() => summarizeDiagnosticBaseline(responses), [responses]);
  const originalBaseline = diagnostics[diagnostics.length - 1] ?? null;

  const previewAcademicState = useMemo(() => {
    const activeSem = semesters.find((s) => s.id === activeSemesterId) ?? semesters[0] ?? null;
    const semCourses = activeSem ? courses.filter((c) => c.semesterId === activeSem.id) : [];
    return buildAcademicState({
      profile: profileState,
      courses: semCourses,
      assessments: [],
      sessions: [],
    });
  }, [profileState, semesters, activeSemesterId, courses]);

  const persistProgress = async (nextStep: number, markComplete = false, baselineId?: string) => {
    const currentCgpaVal = profileForm.currentCgpa.trim() ? Number(profileForm.currentCgpa) : null;
    const targetCgpaVal = profileForm.targetCgpa.trim() ? Number(profileForm.targetCgpa) : null;
    await saveAcademicProfileAndGoal({
      userId: user.uid,
      existingProfile: profileState,
      input: {
        institution: profileForm.institution.trim(),
        faculty: profileForm.faculty.trim(),
        department: profileForm.department.trim(),
        level: profileForm.level.trim(),
        programmeName: profileForm.programmeName.trim() || profileForm.department.trim(),
        academicInterests: profileForm.academicInterestsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 10),
        cgpaScale: Number(profileForm.cgpaScale) || 5,
        currentCgpa: currentCgpaVal,
        targetCgpa: targetCgpaVal,
        preferredStudyTime: profileForm.preferredStudyTime,
        learningPreference: profileForm.learningPreference,
        primaryChallenge: profileForm.primaryChallenge.trim(),
        academicTarget: profileForm.academicTarget.trim(),
        goalTitle: profileForm.goalTitle.trim() || profileForm.academicTarget.trim().slice(0, 120),
        onboardingCompleted: markComplete,
        onboardingStep: nextStep,
        onboardingStartedAt: profileState?.onboardingStartedAt ?? new Date().toISOString(),
        onboardingCompletedAt: markComplete ? new Date().toISOString() : '',
        originalBaselineId: baselineId ?? profileState?.originalBaselineId ?? originalBaseline?.id ?? '',
      },
    });
    const refreshed = await getAcademicProfile(user.uid);
    if (refreshed) setProfileState(refreshed);
    return refreshed;
  };

  const handleSaveProfileStep = async () => {
    setErrorMsg(null);
    if (profileForm.institution.trim().length < 2 || profileForm.department.trim().length < 2) {
      setErrorMsg('Please enter your institution and department/programme to continue.');
      return;
    }
    setBusy(true);
    try {
      await persistProgress(1, false);
      setStep(1);
    } catch (err) {
      console.error('Failed to save profile step:', err);
      setErrorMsg(err instanceof Error ? err.message : 'Please check your academic profile details.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveBaselineStep = async () => {
    setErrorMsg(null);
    // If student already preserved an original baseline, allow proceeding cleanly without overwriting it!
    if (originalBaseline && diagSummary.answeredCount === 0 && !priorityGoalSummary.trim()) {
      setBusy(true);
      try {
        await persistProgress(2, false, originalBaseline.id);
        setStep(2);
      } finally {
        setBusy(false);
      }
      return;
    }

    const parsed = diagnosticInputSchema.safeParse({
      responses,
      learningPreference: profileForm.learningPreference,
      selfReportedStrengths: strengthsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      selfReportedChallenges: challengesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      priorityGoalSummary:
        priorityGoalSummary.trim() || profileForm.academicTarget.trim() || 'Build consistent study momentum',
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Please check your baseline entries.');
      return;
    }

    setBusy(true);
    try {
      const diagId = await createAcademicDiagnostic({
        userId: user.uid,
        ...parsed.data,
      });
      await persistProgress(2, false, profileState?.originalBaselineId || diagId);
      await loadExisting();
      setNoticeMsg('Original diagnostic baseline preserved permanently with timestamp.');
      setStep(2);
    } catch (err) {
      console.error('Failed to save baseline:', err);
      setErrorMsg('Could not save your diagnostic baseline. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSemesterStep = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      let targetSemId = activeSemesterId;
      if (!targetSemId) {
        if (semForm.label.trim().length < 2 || semForm.academicYear.trim().length < 4) {
          setErrorMsg('Enter a semester label and academic session.');
          setBusy(false);
          return;
        }
        const created = await createAcademicSemester(user.uid, {
          label: semForm.label.trim(),
          academicYear: semForm.academicYear.trim(),
          termName: semForm.termName.trim() || 'Current Semester',
          status: 'active',
          startDate: semForm.startDate,
          endDate: semForm.endDate,
          academicTarget: semForm.academicTarget.trim(),
          institution: profileForm.institution.trim(),
          department: profileForm.department.trim(),
          level: profileForm.level.trim(),
        });
        targetSemId = created.id;
        setActiveSemesterId(targetSemId);
        await loadExisting();
      }
      await persistProgress(3, false);
      setStep(3);
    } catch (err) {
      console.error('Failed to save semester:', err);
      setErrorMsg(err instanceof Error ? err.message : 'Could not save current semester details.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddManualCourse = async () => {
    if (!activeSemesterId) return;
    setErrorMsg(null);
    if (manualCourse.code.trim().length < 2 || manualCourse.title.trim().length < 2) {
      setErrorMsg('Enter both a course code and title.');
      return;
    }
    const rawCredit = manualCourse.creditUnits.trim();
    const creditUnits = rawCredit === '' ? null : Number(rawCredit);
    setBusy(true);
    try {
      await createAcademicCourse(user.uid, {
        semesterId: activeSemesterId,
        code: manualCourse.code.trim().toUpperCase(),
        title: manualCourse.title.trim(),
        creditUnits,
        lecturerOrClass: manualCourse.lecturerOrClass.trim(),
        description: manualCourse.description.trim(),
        topicCount: 0,
      });
      setManualCourse({ code: '', title: '', creditUnits: '', lecturerOrClass: '', description: '' });
      await loadExisting();
      setNoticeMsg('Course registered.');
    } catch (err) {
      console.error('Manual course add failed:', err);
      setErrorMsg(err instanceof Error ? err.message : 'Could not add course.');
    } finally {
      setBusy(false);
    }
  };

  const handleFinishOnboarding = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const completed = await persistProgress(STEPS.length - 1, true);
      if (completed) {
        onComplete(completed);
      }
    } catch (err) {
      console.error('Failed to finish onboarding:', err);
      setErrorMsg('Could not finalize your onboarding profile. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const activeSemesterCourses = courses.filter((c) => c.semesterId === activeSemesterId);

  return (
    <div className="max-w-[1000px] mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6">
      <AcademicBanner
        image={FC_IMAGERY.onboardingHall}
        imageAlt="Sunlit university atrium with curved stone staircase leading to lecture halls"
        kicker="FIRST CLASS · One-Time Academic Setup"
        title={`Welcome, ${user.displayName}`}
        subtitle="Complete this short setup before entering your Academic Command Centre. Progress saves automatically after each step so you can resume anytime."
        compact
      />

      {/* Stepper */}
      <ol className="flex flex-wrap gap-2">
        {STEPS.map((label, idx) => (
          <li
            key={label}
            className={`px-3 py-1.5 rounded-md text-xs font-medium border ${
              idx === step
                ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] border-[var(--fc-accent)]'
                : idx < step
                  ? 'bg-[var(--fc-forest-bg)] text-[var(--fc-forest-ink)] border-[var(--fc-forest-border)]'
                  : 'bg-[var(--fc-surface)] text-[var(--fc-ink-muted)] border-[var(--fc-border)]'
            }`}
          >
            {idx + 1}. {label}
          </li>
        ))}
      </ol>

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}
      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-xs text-[var(--fc-forest-ink)]" role="status">
          {noticeMsg}
        </div>
      ) : null}

      {/* STEP 0: Academic Profile */}
      {step === 0 ? (
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
            <GraduationCap className="w-4 h-4 text-[var(--fc-accent-text)]" /> Academic Profile Context
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Institution *</label>
              <input
                value={profileForm.institution}
                onChange={(e) => setProfileForm({ ...profileForm, institution: e.target.value })}
                placeholder="e.g. University of Lagos"
                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Faculty / School (optional)</label>
              <input
                value={profileForm.faculty}
                onChange={(e) => setProfileForm({ ...profileForm, faculty: e.target.value })}
                placeholder="e.g. Faculty of Science"
                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Department / Course of study *</label>
              <input
                value={profileForm.department}
                onChange={(e) => setProfileForm({ ...profileForm, department: e.target.value })}
                placeholder="e.g. Computer Science"
                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Level / Year *</label>
              <input
                value={profileForm.level}
                onChange={(e) => setProfileForm({ ...profileForm, level: e.target.value })}
                placeholder="e.g. 200 Level"
                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Programme name</label>
              <input
                value={profileForm.programmeName}
                onChange={(e) => setProfileForm({ ...profileForm, programmeName: e.target.value })}
                placeholder="e.g. B.Sc. Computer Science"
                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Academic interests (comma-separated)</label>
              <input
                value={profileForm.academicInterestsText}
                onChange={(e) => setProfileForm({ ...profileForm, academicInterestsText: e.target.value })}
                placeholder="e.g. AI, Data Analysis, Systems"
                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">CGPA scale</label>
              <select
                value={profileForm.cgpaScale}
                onChange={(e) => setProfileForm({ ...profileForm, cgpaScale: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
              >
                <option value={4}>4.0 Scale</option>
                <option value={5}>5.0 Scale</option>
                <option value={10}>10.0 Scale</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Current CGPA</label>
                <input
                  type="number"
                  step="0.01"
                  value={profileForm.currentCgpa}
                  onChange={(e) => setProfileForm({ ...profileForm, currentCgpa: e.target.value })}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Target CGPA</label>
                <input
                  type="number"
                  step="0.01"
                  value={profileForm.targetCgpa}
                  onChange={(e) => setProfileForm({ ...profileForm, targetCgpa: e.target.value })}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Academic target for this session</label>
            <input
              value={profileForm.academicTarget}
              onChange={(e) => setProfileForm({ ...profileForm, academicTarget: e.target.value })}
              placeholder="e.g. Sustain First Class standing and master core quantitative courses"
              className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveProfileStep()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Saving...' : 'Save & continue'} <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {/* STEP 1: Original Diagnostic Baseline */}
      {step === 1 ? (
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
              <ClipboardCheck className="w-4 h-4 text-[var(--fc-accent-text)]" /> Diagnostic Baseline
            </div>
            <span className="font-mono text-xs text-[var(--fc-ink-muted)] tabular-nums">
              Coverage: {diagSummary.evidenceCoveragePct}%
            </span>
          </div>
          <p className="text-xs text-[var(--fc-ink-secondary)]">
            Your starting baseline is preserved permanently with a timestamp and will never be overwritten by future profile edits or check-ins. No composite numeric score is invented.
          </p>
          {originalBaseline ? (
            <div className="p-3 rounded-md bg-[var(--fc-forest-bg)] border border-[var(--fc-forest-border)] text-xs text-[var(--fc-forest-ink)]">
              An original diagnostic baseline is already preserved ({originalBaseline.evidenceCoveragePct}% coverage). You may record a fresh snapshot or continue.
            </div>
          ) : null}
          <div className="space-y-3">
            {DIAGNOSTIC_DOMAINS.map((domain) => (
              <div key={domain.key} className="border-b border-[#F1F3F6] pb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-[var(--fc-ink)]">{domain.label}</p>
                  <p className="text-[11px] text-[var(--fc-ink-muted)]">{domain.prompt}</p>
                </div>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((rating) => (
                    <button
                      key={rating}
                      type="button"
                      onClick={() => setResponses((prev) => ({ ...prev, [domain.key as DiagnosticDomainKey]: rating }))}
                      className={`px-2.5 py-1 text-xs rounded border cursor-pointer ${
                        responses[domain.key] === rating
                          ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] border-[var(--fc-accent)]'
                          : 'bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)] border-[var(--fc-border-strong)]'
                      }`}
                    >
                      {rating}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setResponses((prev) => ({ ...prev, [domain.key as DiagnosticDomainKey]: null }))}
                    className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                      responses[domain.key] === null
                        ? 'bg-[var(--fc-surface-tint)] text-[var(--fc-ink)] border-[#94A3B8]'
                        : 'bg-[var(--fc-surface)] text-[var(--fc-ink-muted)] border-[var(--fc-border)]'
                    }`}
                  >
                    Skip
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <input
              value={strengthsText}
              onChange={(e) => setStrengthsText(e.target.value)}
              placeholder="Strengths (comma-separated, optional)"
              className="px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
            />
            <input
              value={challengesText}
              onChange={(e) => setChallengesText(e.target.value)}
              placeholder="Challenges (comma-separated, optional)"
              className="px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
            />
          </div>
          <input
            value={priorityGoalSummary}
            onChange={(e) => setPriorityGoalSummary(e.target.value)}
            placeholder="Single most important focus goal for this semester"
            className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
          />
          <div className="flex justify-between">
            <button
              type="button"
              onClick={() => setStep(0)}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveBaselineStep()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Saving...' : 'Preserve baseline & continue'} <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {/* STEP 2: Current Semester */}
      {step === 2 ? (
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
            <BookOpen className="w-4 h-4 text-[var(--fc-accent-text)]" /> Current Semester Setup
          </div>
          {semesters.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--fc-ink-secondary)]">Existing semester(s) found — select one or keep it active:</p>
              <div className="flex flex-wrap gap-2">
                {semesters.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setActiveSemesterId(s.id)}
                    className={`px-3 py-1.5 text-xs rounded border cursor-pointer ${
                      activeSemesterId === s.id
                        ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] border-[var(--fc-accent)]'
                        : 'bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)] border-[var(--fc-border-strong)]'
                    }`}
                  >
                    {s.label} ({s.status})
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Semester label *</label>
                <input
                  value={semForm.label}
                  onChange={(e) => setSemForm({ ...semForm, label: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Academic session *</label>
                <input
                  value={semForm.academicYear}
                  onChange={(e) => setSemForm({ ...semForm, academicYear: e.target.value })}
                  placeholder="e.g. 2026/2027"
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Term / semester name *</label>
                <input
                  value={semForm.termName}
                  onChange={(e) => setSemForm({ ...semForm, termName: e.target.value })}
                  placeholder="e.g. First Semester"
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Start date (optional)</label>
                <input
                  type="date"
                  value={semForm.startDate}
                  onChange={(e) => setSemForm({ ...semForm, startDate: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">End date (optional)</label>
                <input
                  type="date"
                  value={semForm.endDate}
                  onChange={(e) => setSemForm({ ...semForm, endDate: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Semester academic target (optional)</label>
                <input
                  value={semForm.academicTarget}
                  onChange={(e) => setSemForm({ ...semForm, academicTarget: e.target.value })}
                  placeholder="e.g. Complete all assignments early and target 4.5+ GPA"
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
            </div>
          )}
          <div className="flex justify-between">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveSemesterStep()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Saving...' : 'Save semester & register courses'} <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {/* STEP 3: Courses & Topics (AI Bulk Import + Manual) */}
      {step === 3 ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--fc-ink)]">
              Registered courses for this semester ({activeSemesterCourses.length})
            </h2>
            <button
              type="button"
              onClick={() => setShowBulkImport((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--fc-accent-text)]" />
              {showBulkImport ? 'Hide bulk import' : 'Paste My Courses and Topics'}
            </button>
          </div>

          {showBulkImport && activeSemesterId ? (
            <BulkCourseImportPanel
              userId={user.uid}
              semesterId={activeSemesterId}
              semesterLabel={semesters.find((s) => s.id === activeSemesterId)?.label}
              institution={profileForm.institution}
              department={profileForm.department}
              existingCourses={courses}
              onImported={async (summary) => {
                await loadExisting();
                setNoticeMsg(
                  `Imported ${summary.createdCourses} new course(s), updated ${summary.updatedCourses}, and saved ${summary.createdTopics} structured topic(s).`,
                );
                setShowBulkImport(false);
              }}
            />
          ) : null}

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <p className="text-xs font-semibold text-[var(--fc-ink)]">Add a single course manually</p>
            <div className="grid sm:grid-cols-12 gap-2.5">
              <input
                value={manualCourse.code}
                onChange={(e) => setManualCourse({ ...manualCourse, code: e.target.value.toUpperCase() })}
                placeholder="Code (e.g. CSC 201)"
                className="sm:col-span-3 px-3 py-2 text-xs font-mono border border-[var(--fc-border-strong)] rounded-md"
              />
              <input
                value={manualCourse.title}
                onChange={(e) => setManualCourse({ ...manualCourse, title: e.target.value })}
                placeholder="Course title"
                className="sm:col-span-5 px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
              />
              <input
                type="number"
                min={0}
                max={20}
                step={0.5}
                value={manualCourse.creditUnits}
                onChange={(e) => setManualCourse({ ...manualCourse, creditUnits: e.target.value })}
                placeholder="Units (optional)"
                className="sm:col-span-2 px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAddManualCourse()}
                className="sm:col-span-2 px-3 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer"
              >
                Add
              </button>
            </div>

            {activeSemesterCourses.length > 0 ? (
              <div className="divide-y divide-[var(--fc-border)] pt-2">
                {activeSemesterCourses.map((c) => {
                  const cTopics = topics.filter((t) => t.courseId === c.id);
                  return (
                    <div key={c.id} className="py-2.5 space-y-1">
                      <p className="text-xs font-semibold text-[var(--fc-ink)]">
                        {c.code} · {c.title}{' '}
                        <span className="font-normal text-[var(--fc-ink-muted)]">
                          ({c.creditUnits != null ? `${c.creditUnits} cu` : 'Credit units unspecified'})
                        </span>
                      </p>
                      {cTopics.length > 0 ? (
                        <p className="text-[11px] text-[var(--fc-ink-muted)]">
                          {cTopics.length} topic(s): {cTopics.slice(0, 4).map((t) => t.title).join(' · ')}
                          {cTopics.length > 4 ? ` +${cTopics.length - 4} more` : ''}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div className="flex justify-between">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button
              type="button"
              onClick={() => {
                void persistProgress(4, false);
                setStep(4);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
            >
              Preview Academic State &amp; finish <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {/* STEP 4: Review, Initial Academic State Preview & Confirm */}
      {step === 4 ? (
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
            <CheckCircle2 className="w-4 h-4 text-[var(--fc-forest-ink)]" /> Initial Academic State Preview
          </div>
          <div className="grid sm:grid-cols-3 gap-4 text-xs">
            <div className="p-4 rounded-md border border-[var(--fc-border)] bg-[var(--fc-surface-muted)]">
              <p className="text-[var(--fc-ink-muted)]">Registered courses</p>
              <p className="text-lg font-semibold text-[var(--fc-ink)] mt-1 tabular-nums">{activeSemesterCourses.length}</p>
              <p className="text-[11px] text-[var(--fc-ink-muted)] mt-1">
                Context only — not mastery or exam evidence.
              </p>
            </div>
            <div className="p-4 rounded-md border border-[var(--fc-border)] bg-[var(--fc-surface-muted)]">
              <p className="text-[var(--fc-ink-muted)]">Academic Performance</p>
              <p className="text-lg font-semibold text-[var(--fc-ink)] mt-1">
                {previewAcademicState.semester.scorePct !== null
                  ? `${previewAcademicState.semester.scorePct}%`
                  : 'Not measured'}
              </p>
              <p className="text-[11px] text-[var(--fc-ink-muted)] mt-1">
                Missing evidence is reported honestly, never set to zero.
              </p>
            </div>
            <div className="p-4 rounded-md border border-[var(--fc-border)] bg-[var(--fc-surface-muted)]">
              <p className="text-[var(--fc-ink-muted)]">Transformation Coverage</p>
              <p className="text-lg font-semibold text-[var(--fc-ink)] mt-1 tabular-nums">
                {previewAcademicState.transformation.evidenceCoveragePct}%
              </p>
              <p className="text-[11px] text-[var(--fc-ink-muted)] mt-1">
                {previewAcademicState.transformation.measuredCount} of 11 dimensions measured.
              </p>
            </div>
          </div>
          <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed">
            Once confirmed, you will enter the Academic Command Centre directly on this and all future logins. You can add new semesters, courses, and topics anytime without restarting onboarding.
          </p>
          <div className="flex justify-between">
            <button
              type="button"
              onClick={() => setStep(3)}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleFinishOnboarding()}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {busy ? 'Entering Command Centre...' : 'Confirm & Enter Academic Command Centre'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
