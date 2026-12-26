import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  Bell,
  BookOpen,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  GraduationCap,
  HeartHandshake,
  Lock,
  LogOut,
  Mail,
  Palette,
  Plus,
  ShieldCheck,
  Smartphone,
  Target,
  Trash2,
  User,
} from 'lucide-react';
import { APP_THEME_OPTIONS, useTheme, type AppTheme } from '../../context/ThemeContext.tsx';
import {
  buildAcademicState,
  compareDiagnosticSnapshots,
} from '../../domain/academicEngine.ts';
import {
  DIAGNOSTIC_DOMAINS,
  diagnosticInputSchema,
  summarizeDiagnosticBaseline,
} from '../../domain/modulesEngine.ts';
import {
  changeCurrentUserPassword,
  getCurrentSessionSummary,
  linkPasswordToCurrentUser,
  resetPasswordEmail,
  sendVerificationEmail,
} from '../../lib/firebase.ts';
import {
  createAcademicCourse,
  createAcademicSemester,
  listAcademicCourses,
  listAcademicSemesters,
  listCourseAssessments,
  listCourseTopics,
  listGoalHistory,
  listStudySessions,
  saveAcademicProfileAndGoal,
} from '../../services/academicService.ts';
import {
  getMyNotificationPreferences,
  saveMyNotificationPreferences,
} from '../../services/ecosystemService.ts';
import {
  createAcademicDiagnostic,
  listMyDiagnostics,
} from '../../services/modulesService.ts';
import {
  listAssignedCoachesForStudent,
  removeProfilePhoto,
  updatePersonalIdentity,
  uploadProfilePhoto,
  validateAvatarFileClient,
} from '../../services/profileService.ts';
import {
  NOTIFICATION_CATEGORY_LABELS,
  ROLE_LABELS,
  type AcademicCourse,
  type AcademicDiagnostic,
  type AcademicSemester,
  type AssignedCoachSummary,
  type CourseAssessment,
  type CourseTopic,
  type DiagnosticDomainKey,
  type DiagnosticResponseMap,
  type GoalHistoryEntry,
  type NotificationCategory,
  type NotificationPreference,
  type StudentAcademicProfile,
  type StudySession,
  type UserEnrollment,
  type UserProfile,
} from '../../types/domain.ts';
import { StatusBadge, UserAvatar } from '../common/DesignPrimitives.tsx';

export type ProfileSectionId =
  | 'overview'
  | 'personal'
  | 'academic'
  | 'diagnostic'
  | 'goals'
  | 'coach'
  | 'appearance'
  | 'notifications'
  | 'security';

interface StudentProfileCentreProps {
  user: UserProfile;
  academicProfile: StudentAcademicProfile | null;
  enrollments: UserEnrollment[];
  initialSection?: ProfileSectionId;
  onUserProfileChange: (patch: Partial<UserProfile>) => void;
  onAcademicProfileChange: (next: StudentAcademicProfile | null) => void;
  onNavigateToCourses: () => void;
  onNavigateToCoach?: () => void;
  onSignOut: () => void;
}

const SECTIONS: Array<{ id: ProfileSectionId; label: string; icon: typeof User }> = [
  { id: 'overview', label: 'Profile Overview', icon: User },
  { id: 'personal', label: 'Personal Information', icon: GraduationCap },
  { id: 'academic', label: 'Academic Information', icon: BookOpen },
  { id: 'diagnostic', label: 'Diagnostic Baseline', icon: ClipboardCheck },
  { id: 'goals', label: 'Onboarding & Goals', icon: Target },
  { id: 'coach', label: 'My Academic Coach', icon: HeartHandshake },
  { id: 'appearance', label: 'Appearance & Themes', icon: Palette },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'security', label: 'Account & Security', icon: ShieldCheck },
];

const CONFIGURABLE_NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  'risk',
  'assignment',
  'assessment_result',
  'study_reminder',
  'curriculum',
  'pod',
  'session',
  'coach_message',
  'system',
];

const EMPTY_DIAGNOSTIC: DiagnosticResponseMap = {
  performance_readiness: null,
  study_discipline: null,
  consistency: null,
  time_management: null,
  exam_preparation: null,
  academic_confidence: null,
  goal_alignment: null,
};

function formatTimestamp(val: unknown): string {
  if (!val) return 'Not recorded';
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }
  if (val instanceof Date) {
    return val.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
  const d = new Date(String(val));
  return Number.isNaN(d.getTime())
    ? String(val)
    : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function splitTags(text: string, max = 10): string[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, max);
}

const THEME_PREVIEW_STYLES: Record<
  AppTheme,
  {
    bg: string;
    header: string;
    sidebar: string;
    card: string;
    border: string;
    ink: string;
    muted: string;
    accent: string;
    gold: string;
  }
> = {
  signature: {
    bg: '#F4F2EC',
    header: '#14243B',
    sidebar: '#FFFFFF',
    card: '#FFFFFF',
    border: '#D9D5C9',
    ink: '#14243B',
    muted: '#5D6675',
    accent: '#14243B',
    gold: '#C7A66A',
  },
  light: {
    bg: '#F6F7F9',
    header: '#FFFFFF',
    sidebar: '#FFFFFF',
    card: '#FFFFFF',
    border: '#DCE1E8',
    ink: '#132238',
    muted: '#596579',
    accent: '#1E467A',
    gold: '#B39052',
  },
  dark: {
    bg: '#0E1520',
    header: '#121C2A',
    sidebar: '#142031',
    card: '#18263A',
    border: '#2A3B52',
    ink: '#EDF1F6',
    muted: '#9FB0C6',
    accent: '#3B6EA5',
    gold: '#D2B378',
  },
};

export function StudentProfileCentre({
  user,
  academicProfile,
  enrollments,
  initialSection = 'overview',
  onUserProfileChange,
  onAcademicProfileChange,
  onNavigateToCourses,
  onNavigateToCoach,
  onSignOut,
}: StudentProfileCentreProps) {
  const { theme, setTheme } = useTheme();
  const [section, setSection] = useState<ProfileSectionId>(initialSection);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Loaded domain records (single source of truth — zero duplication)
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [courses, setCourses] = useState<AcademicCourse[]>([]);
  const [topics, setTopics] = useState<CourseTopic[]>([]);
  const [assessments, setAssessments] = useState<CourseAssessment[]>([]);
  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [diagnostics, setDiagnostics] = useState<AcademicDiagnostic[]>([]);
  const [goalHistory, setGoalHistory] = useState<GoalHistoryEntry[]>([]);
  const [coaches, setCoaches] = useState<AssignedCoachSummary[]>([]);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreference | null>(null);

  // Unsaved-change tracking
  const [personalDirty, setPersonalDirty] = useState(false);
  const [goalsDirty, setGoalsDirty] = useState(false);
  const [notifDirty, setNotifDirty] = useState(false);

  // Personal Information draft
  const [displayName, setDisplayName] = useState(user.displayName);
  const [phoneNumber, setPhoneNumber] = useState(user.phoneNumber ?? '');
  const [institution, setInstitution] = useState(academicProfile?.institution ?? '');
  const [faculty, setFaculty] = useState(academicProfile?.faculty ?? '');
  const [department, setDepartment] = useState(academicProfile?.department ?? '');
  const [programmeName, setProgrammeName] = useState(academicProfile?.programmeName ?? '');
  const [level, setLevel] = useState(academicProfile?.level ?? '');
  const [interestsText, setInterestsText] = useState(
    (academicProfile?.academicInterests ?? []).join(', '),
  );

  // Future Semester / Course inline add
  const [showAddSemester, setShowAddSemester] = useState(false);
  const [newSemLabel, setNewSemLabel] = useState('');
  const [newSemYear, setNewSemYear] = useState('2026/2027');
  const [newSemTerm, setNewSemTerm] = useState('Second Semester');
  const [newSemStart, setNewSemStart] = useState('');
  const [newSemEnd, setNewSemEnd] = useState('');
  const [showAddCourse, setShowAddCourse] = useState(false);
  const [newCourseSemId, setNewCourseSemId] = useState('');
  const [newCourseCode, setNewCourseCode] = useState('');
  const [newCourseTitle, setNewCourseTitle] = useState('');
  const [newCourseUnits, setNewCourseUnits] = useState('');

  // Diagnostic re-assessment form (append-only — never overwrites original!)
  const [showNewDiagnostic, setShowNewDiagnostic] = useState(false);
  const [diagResponses, setDiagResponses] = useState<DiagnosticResponseMap>({ ...EMPTY_DIAGNOSTIC });
  const [diagLearningPref, setDiagLearningPref] =
    useState<AcademicDiagnostic['learningPreference']>('mixed');
  const [diagStrengths, setDiagStrengths] = useState('');
  const [diagChallenges, setDiagChallenges] = useState('');
  const [diagPriority, setDiagPriority] = useState('');

  // Onboarding & Goals draft
  const [targetCgpa, setTargetCgpa] = useState(
    academicProfile?.targetCgpa != null ? String(academicProfile.targetCgpa) : '',
  );
  const [academicTarget, setAcademicTarget] = useState(academicProfile?.academicTarget ?? '');
  const [studyHabits, setStudyHabits] = useState(academicProfile?.studyHabits ?? '');
  const [preferredStudyTime, setPreferredStudyTime] = useState<
    NonNullable<StudentAcademicProfile['preferredStudyTime']>
  >(academicProfile?.preferredStudyTime ?? 'flexible');
  const [learningPreference, setLearningPreference] = useState<
    NonNullable<StudentAcademicProfile['learningPreference']>
  >(academicProfile?.learningPreference ?? 'mixed');
  const [primaryChallenge, setPrimaryChallenge] = useState(academicProfile?.primaryChallenge ?? '');
  const [challengesText, setChallengesText] = useState(
    (academicProfile?.academicChallenges ?? []).join(', '),
  );
  const [supportNeedsText, setSupportNeedsText] = useState(
    (academicProfile?.supportNeeds ?? []).join(', '),
  );
  const [goalTitle, setGoalTitle] = useState(academicProfile?.goalTitle ?? '');
  const [goalType, setGoalType] = useState<'numeric' | 'qualitative'>(
    academicProfile?.goalType ?? 'numeric',
  );
  const [goalDirection, setGoalDirection] = useState<'increasing' | 'decreasing'>(
    academicProfile?.goalDirection ?? 'increasing',
  );
  const [goalUnit, setGoalUnit] = useState(academicProfile?.goalUnit ?? '');
  const [goalBaseline, setGoalBaseline] = useState(
    academicProfile?.goalBaseline != null ? String(academicProfile.goalBaseline) : '',
  );
  const [goalCurrent, setGoalCurrent] = useState(
    academicProfile?.goalCurrent != null ? String(academicProfile.goalCurrent) : '',
  );
  const [goalTarget, setGoalTarget] = useState(
    academicProfile?.goalTarget != null ? String(academicProfile.goalTarget) : '',
  );
  const [goalReason, setGoalReason] = useState('');

  // Notification preferences draft
  const [inAppEnabled, setInAppEnabled] = useState(true);
  const [mutedCategories, setMutedCategories] = useState<NotificationCategory[]>([]);
  const [quietHoursStart, setQuietHoursStart] = useState('');
  const [quietHoursEnd, setQuietHoursEnd] = useState('');
  const [timezone, setTimezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  );

  // Security password change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [sessionSummary, setSessionSummary] = useState(() => getCurrentSessionSummary());

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  // Warn browser unload if form changes are unsaved
  const hasUnsavedChanges = personalDirty || goalsDirty || notifDirty;
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges]);

  // Sync draft fields when parent props refresh (if clean)
  useEffect(() => {
    if (!personalDirty) {
      setDisplayName(user.displayName);
      setPhoneNumber(user.phoneNumber ?? '');
      setInstitution(academicProfile?.institution ?? '');
      setFaculty(academicProfile?.faculty ?? '');
      setDepartment(academicProfile?.department ?? '');
      setProgrammeName(academicProfile?.programmeName ?? '');
      setLevel(academicProfile?.level ?? '');
      setInterestsText((academicProfile?.academicInterests ?? []).join(', '));
    }
  }, [user.displayName, user.phoneNumber, academicProfile, personalDirty]);

  useEffect(() => {
    if (!goalsDirty && academicProfile) {
      setTargetCgpa(academicProfile.targetCgpa != null ? String(academicProfile.targetCgpa) : '');
      setAcademicTarget(academicProfile.academicTarget ?? '');
      setStudyHabits(academicProfile.studyHabits ?? '');
      setPreferredStudyTime(academicProfile.preferredStudyTime ?? 'flexible');
      setLearningPreference(academicProfile.learningPreference ?? 'mixed');
      setPrimaryChallenge(academicProfile.primaryChallenge ?? '');
      setChallengesText((academicProfile.academicChallenges ?? []).join(', '));
      setSupportNeedsText((academicProfile.supportNeeds ?? []).join(', '));
      setGoalTitle(academicProfile.goalTitle ?? '');
      setGoalType(academicProfile.goalType ?? 'numeric');
      setGoalDirection(academicProfile.goalDirection ?? 'increasing');
      setGoalUnit(academicProfile.goalUnit ?? '');
      setGoalBaseline(academicProfile.goalBaseline != null ? String(academicProfile.goalBaseline) : '');
      setGoalCurrent(academicProfile.goalCurrent != null ? String(academicProfile.goalCurrent) : '');
      setGoalTarget(academicProfile.goalTarget != null ? String(academicProfile.goalTarget) : '');
    }
  }, [academicProfile, goalsDirty]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [sems, crs, tops, ass, sess, diags, hist, pref, assigned] = await Promise.all([
        listAcademicSemesters(user.uid),
        listAcademicCourses(user.uid),
        listCourseTopics(user.uid),
        listCourseAssessments(user.uid),
        listStudySessions(user.uid),
        listMyDiagnostics(user.uid),
        listGoalHistory(user.uid),
        getMyNotificationPreferences(user.uid),
        listAssignedCoachesForStudent(user.uid, enrollments),
      ]);
      setSemesters(sems);
      setNewCourseSemId((prev) => prev || sems.find((s) => s.status === 'active')?.id || sems[0]?.id || '');
      setCourses(crs);
      setTopics(tops);
      setAssessments(ass);
      setSessions(sess);
      setDiagnostics(diags);
      setGoalHistory(hist);
      setCoaches(assigned);
      setNotifPrefs(pref);
      if (pref) {
        setInAppEnabled(pref.inAppEnabled);
        setMutedCategories(Array.isArray(pref.mutedCategories) ? pref.mutedCategories : []);
        setQuietHoursStart(pref.quietHoursStart ?? '');
        setQuietHoursEnd(pref.quietHoursEnd ?? '');
        setTimezone(pref.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
      }
    } catch (err) {
      console.error('Failed to load profile centre data:', err);
      setErrorMsg('Unable to load all profile records right now. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [user.uid, enrollments]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeSemester = useMemo(
    () => semesters.find((s) => s.status === 'active') ?? semesters[0] ?? null,
    [semesters],
  );

  const diagnosticComparison = useMemo(
    () => compareDiagnosticSnapshots(diagnostics, academicProfile?.originalBaselineId),
    [diagnostics, academicProfile?.originalBaselineId],
  );

  const currentAcademicState = useMemo(
    () =>
      buildAcademicState({
        profile: academicProfile,
        courses: activeSemester
          ? courses.filter((c) => c.semesterId === activeSemester.id)
          : courses,
        assessments: activeSemester
          ? assessments.filter((a) => a.semesterId === activeSemester.id)
          : assessments,
        sessions,
      }),
    [academicProfile, courses, assessments, sessions, activeSemester],
  );

  // Earliest recorded goal target acts as the preserved original target
  const originalGoalEntry = useMemo(
    () => (goalHistory.length > 0 ? goalHistory[goalHistory.length - 1] : null),
    [goalHistory],
  );

  const switchSection = (next: ProfileSectionId) => {
    if (next === section) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    setSection(next);
  };

  // --- Handlers ---

  const handlePhotoSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateAvatarFileClient(file);
    if (err) {
      setErrorMsg(err);
      return;
    }
    setBusyKey('photo');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const photoUrl = await uploadProfilePhoto(user.uid, file);
      onUserProfileChange({ photoUrl });
      setNoticeMsg('Profile photograph updated.');
    } catch (uploadErr) {
      setErrorMsg(uploadErr instanceof Error ? uploadErr.message : 'Unable to upload profile photo.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemovePhoto = async () => {
    setBusyKey('photo_remove');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await removeProfilePhoto(user.uid);
      onUserProfileChange({ photoUrl: '' });
      setNoticeMsg('Profile photograph removed. Using your default avatar.');
    } catch (removeErr) {
      setErrorMsg(removeErr instanceof Error ? removeErr.message : 'Unable to remove profile photo.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSavePersonal = async (e: FormEvent) => {
    e.preventDefault();
    setBusyKey('personal');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const savedIdentity = await updatePersonalIdentity(user.uid, {
        displayName,
        phoneNumber,
      });
      onUserProfileChange(savedIdentity);

      if (academicProfile) {
        const nextAcademicInput = {
          institution: institution.trim(),
          faculty: faculty.trim(),
          department: department.trim(),
          level: level.trim(),
          programmeName: programmeName.trim(),
          academicInterests: splitTags(interestsText, 10),
          cgpaScale: academicProfile.cgpaScale,
          currentCgpa: academicProfile.currentCgpa ?? null,
          targetCgpa: academicProfile.targetCgpa ?? null,
          studyHabits: academicProfile.studyHabits ?? '',
          preferredStudyTime: academicProfile.preferredStudyTime ?? 'flexible',
          learningPreference: academicProfile.learningPreference ?? 'mixed',
          confidenceLevel: academicProfile.confidenceLevel ?? null,
          primaryChallenge: academicProfile.primaryChallenge ?? '',
          academicChallenges: academicProfile.academicChallenges ?? [],
          supportNeeds: academicProfile.supportNeeds ?? [],
          goalTitle: academicProfile.goalTitle ?? '',
          goalType: academicProfile.goalType ?? 'numeric',
          goalDirection: academicProfile.goalDirection ?? 'increasing',
          goalUnit: academicProfile.goalUnit ?? '',
          goalBaseline: academicProfile.goalBaseline ?? null,
          goalCurrent: academicProfile.goalCurrent ?? null,
          goalTarget: academicProfile.goalTarget ?? null,
          goalCompletedMilestones: academicProfile.goalCompletedMilestones ?? null,
          goalTotalMilestones: academicProfile.goalTotalMilestones ?? null,
          goalUpdatedReason: academicProfile.goalUpdatedReason ?? '',
          onboardingCompleted: academicProfile.onboardingCompleted,
          onboardingStep: academicProfile.onboardingStep ?? null,
          onboardingStartedAt: academicProfile.onboardingStartedAt ?? '',
          onboardingCompletedAt: academicProfile.onboardingCompletedAt ?? '',
          originalBaselineId: academicProfile.originalBaselineId ?? '',
          academicTarget: academicProfile.academicTarget ?? '',
        };
        await saveAcademicProfileAndGoal({
          userId: user.uid,
          input: nextAcademicInput,
          existingProfile: academicProfile,
          originalGoalTarget: originalGoalEntry?.originalTarget ?? originalGoalEntry?.goalTarget ?? null,
        });
        onAcademicProfileChange({
          ...academicProfile,
          institution: nextAcademicInput.institution,
          faculty: nextAcademicInput.faculty,
          department: nextAcademicInput.department,
          level: nextAcademicInput.level,
          programmeName: nextAcademicInput.programmeName,
          academicInterests: nextAcademicInput.academicInterests,
        });
      }
      setPersonalDirty(false);
      setNoticeMsg('Personal information saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save personal information.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddSemester = async (e: FormEvent) => {
    e.preventDefault();
    setBusyKey('semester');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const created = await createAcademicSemester(user.uid, {
        label: newSemLabel,
        academicYear: newSemYear,
        termName: newSemTerm,
        status: semesters.length === 0 ? 'active' : 'completed',
        startDate: newSemStart,
        endDate: newSemEnd,
        institution: academicProfile?.institution ?? '',
        department: academicProfile?.department ?? '',
        level: academicProfile?.level ?? '',
      });
      setSemesters((prev) => [...prev, created]);
      setNewCourseSemId(created.id);
      setShowAddSemester(false);
      setNewSemLabel('');
      setNewSemStart('');
      setNewSemEnd('');
      setNoticeMsg(`Semester "${created.label}" added without modifying historical records.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add semester.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddCourse = async (e: FormEvent) => {
    e.preventDefault();
    setBusyKey('course');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const parsedUnits = newCourseUnits.trim() === '' ? null : Number(newCourseUnits);
      const id = await createAcademicCourse(user.uid, {
        semesterId: newCourseSemId,
        code: newCourseCode,
        title: newCourseTitle,
        creditUnits: parsedUnits,
      });
      const updated = await listAcademicCourses(user.uid);
      setCourses(updated);
      setShowAddCourse(false);
      setNewCourseCode('');
      setNewCourseTitle('');
      setNewCourseUnits('');
      setNoticeMsg(`Course added (${id}). Historical academic records remain preserved.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add course.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveNewDiagnostic = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const parsed = diagnosticInputSchema.safeParse({
      responses: diagResponses,
      learningPreference: diagLearningPref,
      selfReportedStrengths: splitTags(diagStrengths, 8),
      selfReportedChallenges: splitTags(diagChallenges, 8),
      priorityGoalSummary: diagPriority,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check your diagnostic ratings.');
      return;
    }
    setBusyKey('diagnostic');
    try {
      await createAcademicDiagnostic({ userId: user.uid, ...parsed.data });
      const fresh = await listMyDiagnostics(user.uid);
      setDiagnostics(fresh);
      setShowNewDiagnostic(false);
      setDiagResponses({ ...EMPTY_DIAGNOSTIC });
      setDiagStrengths('');
      setDiagChallenges('');
      setDiagPriority('');
      setNoticeMsg('New dated diagnostic recorded. Your original diagnostic baseline remains unchanged.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save new diagnostic snapshot.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveGoals = async (e: FormEvent) => {
    e.preventDefault();
    if (!academicProfile) {
      setErrorMsg('Complete academic onboarding first to manage goals.');
      return;
    }
    setBusyKey('goals');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const parsedTargetCgpa = targetCgpa.trim() === '' ? null : Number(targetCgpa);
      const parsedBaseline = goalBaseline.trim() === '' ? null : Number(goalBaseline);
      const parsedCurrent = goalCurrent.trim() === '' ? null : Number(goalCurrent);
      const parsedTarget = goalTarget.trim() === '' ? null : Number(goalTarget);

      const nextPayload = {
        institution: academicProfile.institution,
        faculty: academicProfile.faculty ?? '',
        department: academicProfile.department,
        level: academicProfile.level,
        programmeName: academicProfile.programmeName,
        academicInterests: academicProfile.academicInterests ?? [],
        cgpaScale: academicProfile.cgpaScale,
        currentCgpa: academicProfile.currentCgpa ?? null,
        targetCgpa: parsedTargetCgpa,
        studyHabits: studyHabits.trim(),
        preferredStudyTime,
        learningPreference,
        confidenceLevel: academicProfile.confidenceLevel ?? null,
        primaryChallenge: primaryChallenge.trim(),
        academicChallenges: splitTags(challengesText, 10),
        supportNeeds: splitTags(supportNeedsText, 10),
        goalTitle: goalTitle.trim(),
        goalType,
        goalDirection,
        goalUnit: goalUnit.trim(),
        goalBaseline: parsedBaseline,
        goalCurrent: parsedCurrent,
        goalTarget: parsedTarget,
        goalCompletedMilestones: academicProfile.goalCompletedMilestones ?? null,
        goalTotalMilestones: academicProfile.goalTotalMilestones ?? null,
        goalUpdatedReason: goalReason.trim(),
        onboardingCompleted: academicProfile.onboardingCompleted,
        onboardingStep: academicProfile.onboardingStep ?? null,
        onboardingStartedAt: academicProfile.onboardingStartedAt ?? '',
        onboardingCompletedAt: academicProfile.onboardingCompletedAt ?? '',
        originalBaselineId: academicProfile.originalBaselineId ?? '',
        academicTarget: academicTarget.trim(),
      };

      const preservedOriginalTarget =
        originalGoalEntry?.originalTarget ?? originalGoalEntry?.goalTarget ?? academicProfile.goalTarget ?? null;

      await saveAcademicProfileAndGoal({
        userId: user.uid,
        input: nextPayload,
        existingProfile: academicProfile,
        originalGoalTarget: preservedOriginalTarget,
      });

      const refreshedHistory = await listGoalHistory(user.uid);
      setGoalHistory(refreshedHistory);
      onAcademicProfileChange({
        ...academicProfile,
        targetCgpa: parsedTargetCgpa,
        academicTarget: nextPayload.academicTarget,
        studyHabits: nextPayload.studyHabits,
        preferredStudyTime,
        learningPreference,
        primaryChallenge: nextPayload.primaryChallenge,
        academicChallenges: nextPayload.academicChallenges,
        supportNeeds: nextPayload.supportNeeds,
        goalTitle: nextPayload.goalTitle,
        goalType,
        goalDirection,
        goalUnit: nextPayload.goalUnit,
        goalBaseline: parsedBaseline,
        goalCurrent: parsedCurrent,
        goalTarget: parsedTarget,
        goalUpdatedReason: nextPayload.goalUpdatedReason,
      });
      setGoalReason('');
      setGoalsDirty(false);
      setNoticeMsg('Onboarding preferences and goals saved. Goal change history preserved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update goals.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleMutedCategory = (cat: NotificationCategory) => {
    setMutedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
    setNotifDirty(true);
  };

  const handleSaveNotifications = async (e: FormEvent) => {
    e.preventDefault();
    setBusyKey('notifications');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await saveMyNotificationPreferences({
        userId: user.uid,
        inAppEnabled,
        emailEnabled: false,
        pushEnabled: false,
        quietHoursStart,
        quietHoursEnd,
        timezone,
        mutedCategories,
      });
      setNotifPrefs({
        userId: user.uid,
        inAppEnabled,
        emailEnabled: false,
        pushEnabled: false,
        quietHoursStart,
        quietHoursEnd,
        timezone,
        mutedCategories,
      });
      setNotifDirty(false);
      setNoticeMsg('Notification preferences saved to your account.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save notification preferences.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    if (newPassword !== confirmPassword) {
      setErrorMsg('New password and confirmation do not match.');
      return;
    }
    setBusyKey('password');
    try {
      await changeCurrentUserPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNoticeMsg('Your password has been updated.');
    } catch (err) {
      const code =
        typeof (err as { code?: unknown })?.code === 'string'
          ? (err as { code: string }).code
          : '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setErrorMsg('Your current password was incorrect. Please try again.');
      } else if (code === 'auth/weak-password') {
        setErrorMsg('Choose a stronger password with at least 8 characters.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to change your password.');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleLinkPassword = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    if (newPassword.length < 8) {
      setErrorMsg('Choose a password with at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('New password and confirmation do not match.');
      return;
    }
    setBusyKey('link_password');
    try {
      const updatedSummary = await linkPasswordToCurrentUser(newPassword);
      setSessionSummary(updatedSummary);
      setNewPassword('');
      setConfirmPassword('');
      setNoticeMsg(
        `Password set up successfully. You can now sign in with either Google or ${user.email} and your password.`,
      );
    } catch (err) {
      const code =
        typeof (err as { code?: unknown })?.code === 'string'
          ? (err as { code: string }).code
          : '';
      if (code === 'auth/weak-password') {
        setErrorMsg('Choose a stronger password with at least 8 characters.');
      } else if (code === 'auth/provider-already-linked' || code === 'auth/credential-already-in-use') {
        setSessionSummary(getCurrentSessionSummary());
        setErrorMsg('A password is already linked to this account. You can update it below.');
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setErrorMsg('Google confirmation was cancelled. Please try again to set up your password.');
      } else if (code === 'auth/operation-not-allowed') {
        setErrorMsg('Email & Password sign-in is currently disabled in Firebase Authentication.');
      } else if (code === 'auth/requires-recent-login') {
        setErrorMsg('Please sign out and sign back in with Google, then try setting up your password again.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to set up your password.');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleSendResetEmail = async () => {
    setBusyKey('reset_email');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await resetPasswordEmail(user.email);
      setNoticeMsg(`A password reset link has been sent to ${user.email}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleResendVerification = async () => {
    setBusyKey('verify_email');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await sendVerificationEmail();
      setNoticeMsg(`Verification email sent to ${user.email}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send verification email.');
    } finally {
      setBusyKey(null);
    }
  };

  const liveDiagSummary = useMemo(
    () => summarizeDiagnosticBaseline(diagResponses),
    [diagResponses],
  );

  return (
    <div className="space-y-6">
      {/* Persistent Profile Identity Header */}
      <section className="fc-card p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <div className="flex items-center gap-4 min-w-0">
          <UserAvatar name={user.displayName} photoUrl={user.photoUrl} size="lg" />
          <div className="min-w-0 space-y-1">
            <h1 className="font-display text-2xl font-semibold text-[var(--fc-ink)] truncate">
              {user.displayName}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--fc-ink-secondary)] truncate">
              {user.email}
            </p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--fc-ink-muted)]">
              <span>{ROLE_LABELS[user.primaryRole]}</span>
              {academicProfile?.programmeName ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{academicProfile.programmeName}</span>
                </>
              ) : null}
              {academicProfile?.level ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{academicProfile.level}</span>
                </>
              ) : null}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <StatusBadge
            tone={user.status === 'active' ? 'success' : user.status === 'suspended' ? 'danger' : 'warning'}
            label={user.status === 'active' ? 'Active account' : user.status === 'suspended' ? 'Suspended' : 'Inactive'}
          />
          {hasUnsavedChanges ? (
            <StatusBadge tone="warning" label="Unsaved changes" />
          ) : null}
        </div>
      </section>

      {errorMsg ? (
        <div
          role="alert"
          className="p-4 rounded-lg border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)] flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {noticeMsg ? (
        <div
          role="status"
          className="p-3.5 rounded-lg border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-sm text-[var(--fc-forest-ink)] flex items-start gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{noticeMsg}</span>
        </div>
      ) : null}

      {/* Mobile Compact Section Picker */}
      <div className="lg:hidden">
        <label htmlFor="profile-section-select" className="block text-xs font-medium text-[var(--fc-ink-muted)] mb-1.5">
          Profile section
        </label>
        <select
          id="profile-section-select"
          value={section}
          onChange={(e) => switchSection(e.target.value as ProfileSectionId)}
          className="w-full px-3 py-2.5 text-sm rounded-lg border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
        >
          {SECTIONS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      {/* Main Split: Left Section Nav (Desktop) + Content */}
      <div className="grid lg:grid-cols-[236px_1fr] gap-6 items-start">
        <nav
          aria-label="Profile and settings sections"
          className="hidden lg:block fc-card p-3 space-y-1 sticky top-20"
        >
          {SECTIONS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchSection(item.id)}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-[13px] font-medium transition-colors cursor-pointer"
                style={
                  active
                    ? { backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }
                    : { color: 'var(--fc-ink-secondary)' }
                }
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 space-y-6">
          {loading ? (
            <div className="fc-card p-6 space-y-3">
              <div className="h-5 w-48 rounded bg-[var(--fc-surface-muted)] animate-pulse" />
              <div className="h-24 w-full rounded bg-[var(--fc-surface-muted)] animate-pulse" />
            </div>
          ) : null}

          {/* SECTION 1: PROFILE OVERVIEW */}
          {!loading && section === 'overview' ? (
            <div className="space-y-6">
              <section className="fc-card p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--fc-border)] pb-5">
                  <div className="flex items-center gap-4">
                    <UserAvatar name={user.displayName} photoUrl={user.photoUrl} size="xl" />
                    <div className="space-y-1">
                      <h2 className="font-display text-xl font-semibold text-[var(--fc-ink)]">
                        Profile Photograph
                      </h2>
                      <p className="text-xs text-[var(--fc-ink-muted)]">
                        PNG, JPEG, or WebP up to 2 MB. Leave empty to display your initials avatar.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handlePhotoSelected(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={busyKey === 'photo'}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-60"
                      style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                    >
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      {busyKey === 'photo'
                        ? 'Uploading...'
                        : user.photoUrl
                          ? 'Change photo'
                          : 'Upload photo'}
                    </button>
                    {user.photoUrl ? (
                      <button
                        type="button"
                        disabled={busyKey === 'photo_remove'}
                        onClick={() => void handleRemovePhoto()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer disabled:opacity-60"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Remove
                      </button>
                    ) : null}
                  </div>
                </div>

                <dl className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-5 text-sm">
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Full name</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">{user.displayName}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Email address</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5 break-all">{user.email}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Institution</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {academicProfile?.institution || 'Not set'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Department</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {academicProfile?.department || 'Not set'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Academic programme</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {academicProfile?.programmeName || 'Not set'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Current academic level</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {academicProfile?.level || 'Not set'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Current semester</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {activeSemester ? activeSemester.label : 'No active semester'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Account status</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5 capitalize">
                      {user.status}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Assigned Academic Coach</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {coaches.length > 0 ? coaches[0].displayName : 'Not assigned yet'}
                    </dd>
                  </div>
                </dl>

                <div className="pt-4 border-t border-[var(--fc-border)] flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() => switchSection('personal')}
                    className="px-4 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                  >
                    Edit personal details
                  </button>
                  <button
                    type="button"
                    onClick={() => switchSection('academic')}
                    className="px-4 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                  >
                    View academic record
                  </button>
                  <button
                    type="button"
                    onClick={() => switchSection('diagnostic')}
                    className="px-4 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                  >
                    Open diagnostic baseline
                  </button>
                </div>
              </section>
            </div>
          ) : null}

          {/* SECTION 2: PERSONAL INFORMATION */}
          {!loading && section === 'personal' ? (
            <form onSubmit={(e) => void handleSavePersonal(e)} className="fc-card p-6 space-y-5">
              <div className="border-b border-[var(--fc-border)] pb-4">
                <h2 className="font-display text-xl font-semibold text-[var(--fc-ink)]">
                  Personal Information
                </h2>
                <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                  Update your permitted identity and academic profile details. Verified email identifiers remain protected.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>Full name</span>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={displayName}
                    onChange={(e) => {
                      setDisplayName(e.target.value);
                      setPersonalDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>Email address (verified identifier — read-only)</span>
                  <input
                    type="email"
                    value={user.email}
                    readOnly
                    disabled
                    className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink-muted)]"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>Phone number</span>
                  <input
                    type="tel"
                    maxLength={40}
                    placeholder="+234 ..."
                    value={phoneNumber}
                    onChange={(e) => {
                      setPhoneNumber(e.target.value);
                      setPersonalDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>Academic level</span>
                  <input
                    type="text"
                    required={Boolean(academicProfile)}
                    disabled={!academicProfile}
                    maxLength={40}
                    value={level}
                    onChange={(e) => {
                      setLevel(e.target.value);
                      setPersonalDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] disabled:bg-[var(--fc-surface-muted)]"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>Institution</span>
                  <input
                    type="text"
                    required={Boolean(academicProfile)}
                    disabled={!academicProfile}
                    maxLength={140}
                    value={institution}
                    onChange={(e) => {
                      setInstitution(e.target.value);
                      setPersonalDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] disabled:bg-[var(--fc-surface-muted)]"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>School / Faculty</span>
                  <input
                    type="text"
                    disabled={!academicProfile}
                    maxLength={120}
                    value={faculty}
                    onChange={(e) => {
                      setFaculty(e.target.value);
                      setPersonalDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] disabled:bg-[var(--fc-surface-muted)]"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>Department</span>
                  <input
                    type="text"
                    required={Boolean(academicProfile)}
                    disabled={!academicProfile}
                    maxLength={120}
                    value={department}
                    onChange={(e) => {
                      setDepartment(e.target.value);
                      setPersonalDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] disabled:bg-[var(--fc-surface-muted)]"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>Programme of study</span>
                  <input
                    type="text"
                    required={Boolean(academicProfile)}
                    disabled={!academicProfile}
                    maxLength={140}
                    value={programmeName}
                    onChange={(e) => {
                      setProgrammeName(e.target.value);
                      setPersonalDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] disabled:bg-[var(--fc-surface-muted)]"
                  />
                </label>
              </div>

              <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                <span>Academic interests (comma-separated, up to 10)</span>
                <input
                  type="text"
                  disabled={!academicProfile}
                  placeholder="Algorithms, Applied Economics, Public Health"
                  value={interestsText}
                  onChange={(e) => {
                    setInterestsText(e.target.value);
                    setPersonalDirty(true);
                  }}
                  className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] disabled:bg-[var(--fc-surface-muted)]"
                />
              </label>

              <div className="pt-4 border-t border-[var(--fc-border)] flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[var(--fc-ink-muted)]">
                  Saving updates your core profile record. Original diagnostic baseline and email verification remain untouched.
                </p>
                <div className="flex items-center gap-2">
                  {personalDirty ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPersonalDirty(false);
                        setNoticeMsg(null);
                      }}
                      className="px-3.5 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] cursor-pointer"
                    >
                      Discard
                    </button>
                  ) : null}
                  <button
                    type="submit"
                    disabled={busyKey === 'personal'}
                    className="px-4 py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-60"
                    style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                  >
                    {busyKey === 'personal' ? 'Saving...' : 'Save changes'}
                  </button>
                </div>
              </div>
            </form>
          ) : null}

          {/* SECTION 3: ACADEMIC INFORMATION */}
          {!loading && section === 'academic' ? (
            <div className="space-y-6">
              <section className="fc-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--fc-border)] pb-4">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-[var(--fc-ink)]">
                      Academic Record &amp; Semesters
                    </h2>
                    <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                      Connected directly to your canonical semesters, courses, and topics. Add future terms without overwriting historical records.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddSemester((p) => !p)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Add semester
                    </button>
                    <button
                      type="button"
                      disabled={semesters.length === 0}
                      onClick={() => setShowAddCourse((p) => !p)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-50"
                      style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Add course
                    </button>
                  </div>
                </div>

                {showAddSemester ? (
                  <form
                    onSubmit={(e) => void handleAddSemester(e)}
                    className="p-4 rounded-lg bg-[var(--fc-surface-muted)] space-y-3"
                  >
                    <p className="text-xs font-semibold text-[var(--fc-ink)]">Register a new semester</p>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <input
                        type="text"
                        required
                        placeholder="Label (e.g. 2026/2027 Second Semester)"
                        value={newSemLabel}
                        onChange={(e) => setNewSemLabel(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Session (e.g. 2026/2027)"
                        value={newSemYear}
                        onChange={(e) => setNewSemYear(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Term (e.g. Second Semester)"
                        value={newSemTerm}
                        onChange={(e) => setNewSemTerm(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                      <input
                        type="date"
                        value={newSemStart}
                        onChange={(e) => setNewSemStart(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                      <input
                        type="date"
                        value={newSemEnd}
                        onChange={(e) => setNewSemEnd(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={busyKey === 'semester'}
                        className="px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer"
                        style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                      >
                        {busyKey === 'semester' ? 'Adding...' : 'Save semester'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddSemester(false)}
                        className="px-3 py-2 text-xs font-medium text-[var(--fc-ink-muted)] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : null}

                {showAddCourse ? (
                  <form
                    onSubmit={(e) => void handleAddCourse(e)}
                    className="p-4 rounded-lg bg-[var(--fc-surface-muted)] space-y-3"
                  >
                    <p className="text-xs font-semibold text-[var(--fc-ink)]">Add course to a semester</p>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <select
                        required
                        value={newCourseSemId}
                        onChange={(e) => setNewCourseSemId(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      >
                        {semesters.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        required
                        placeholder="Course code (e.g. CSC301)"
                        value={newCourseCode}
                        onChange={(e) => setNewCourseCode(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Course title"
                        value={newCourseTitle}
                        onChange={(e) => setNewCourseTitle(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                      <input
                        type="number"
                        min="0"
                        max="30"
                        step="1"
                        placeholder="Credit units (optional)"
                        value={newCourseUnits}
                        onChange={(e) => setNewCourseUnits(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={busyKey === 'course'}
                        className="px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer"
                        style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                      >
                        {busyKey === 'course' ? 'Adding...' : 'Save course'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddCourse(false)}
                        className="px-3 py-2 text-xs font-medium text-[var(--fc-ink-muted)] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : null}

                <dl className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4 text-sm">
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Institution</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {academicProfile?.institution || 'Not set'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Department</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {academicProfile?.department || 'Not set'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Programme &amp; level</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {academicProfile
                        ? `${academicProfile.programmeName} · ${academicProfile.level}`
                        : 'Not set'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Academic session</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {activeSemester?.academicYear || 'Not configured'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Current semester</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5">
                      {activeSemester?.label || 'No active semester'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Semester dates</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-0.5 tabular-nums">
                      {activeSemester?.startDate || activeSemester?.endDate
                        ? `${activeSemester.startDate || 'TBD'} to ${activeSemester.endDate || 'TBD'}`
                        : 'Not recorded'}
                    </dd>
                  </div>
                </dl>

                <div className="pt-4 border-t border-[var(--fc-border)] space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--fc-ink)]">
                      Registered courses by semester ({courses.length} total)
                    </h3>
                    <button
                      type="button"
                      onClick={onNavigateToCourses}
                      className="text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                    >
                      Open full Courses &amp; Topics manager
                    </button>
                  </div>

                  {semesters.length === 0 ? (
                    <p className="text-sm text-[var(--fc-ink-muted)]">
                      No semesters registered yet. Add a semester above to begin tracking courses.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {semesters.map((sem) => {
                        const semCourses = courses.filter((c) => c.semesterId === sem.id);
                        return (
                          <div key={sem.id} className="space-y-2 border-b border-[var(--fc-border)] pb-4 last:border-b-0 last:pb-0">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <p className="font-semibold text-[var(--fc-ink)]">
                                {sem.label}
                                <span className="font-normal text-[var(--fc-ink-muted)] ml-2 tabular-nums">
                                  {sem.academicYear} · {sem.status}
                                </span>
                              </p>
                              <span className="text-[var(--fc-ink-muted)] tabular-nums">
                                {semCourses.length} course{semCourses.length === 1 ? '' : 's'}
                              </span>
                            </div>
                            {semCourses.length === 0 ? (
                              <p className="text-xs text-[var(--fc-ink-muted)]">No courses registered for this semester.</p>
                            ) : (
                              <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                  <thead>
                                    <tr className="text-[var(--fc-ink-muted)] border-b border-[var(--fc-border)]">
                                      <th className="py-2 pr-3 font-medium">Code</th>
                                      <th className="py-2 pr-3 font-medium">Title</th>
                                      <th className="py-2 pr-3 font-medium">Units</th>
                                      <th className="py-2 font-medium">Topics</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[var(--fc-border)]">
                                    {semCourses.map((course) => {
                                      const courseTopics = topics.filter((t) => t.courseId === course.id);
                                      return (
                                        <tr key={course.id}>
                                          <td className="py-2.5 pr-3 font-mono font-medium text-[var(--fc-ink)] whitespace-nowrap">
                                            {course.code}
                                          </td>
                                          <td className="py-2.5 pr-3 text-[var(--fc-ink)]">
                                            {course.title}
                                            {courseTopics.length > 0 ? (
                                              <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5 line-clamp-1">
                                                {courseTopics.map((t) => t.title).join(' · ')}
                                              </p>
                                            ) : null}
                                          </td>
                                          <td className="py-2.5 pr-3 tabular-nums text-[var(--fc-ink-secondary)]">
                                            {course.creditUnits != null ? course.creditUnits : '—'}
                                          </td>
                                          <td className="py-2.5 tabular-nums text-[var(--fc-ink-secondary)]">
                                            {courseTopics.length}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            </div>
          ) : null}

          {/* SECTION 4: DIAGNOSTIC BASELINE */}
          {!loading && section === 'diagnostic' ? (
            <div className="space-y-6">
              <section className="fc-card p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--fc-border)] pb-4">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-[var(--fc-ink)]">
                      Diagnostic Baseline &amp; Longitudinal Comparison
                    </h2>
                    <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                      Your original diagnostic baseline is permanently preserved and never overwritten by profile edits. Recording a new diagnostic saves a new dated snapshot.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNewDiagnostic((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer shrink-0"
                    style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Record new diagnostic
                  </button>
                </div>

                {showNewDiagnostic ? (
                  <form
                    onSubmit={(e) => void handleSaveNewDiagnostic(e)}
                    className="p-4 rounded-lg bg-[var(--fc-surface-muted)] space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[var(--fc-ink)]">
                        New dated diagnostic snapshot (retains original baseline)
                      </p>
                      <span className="text-xs text-[var(--fc-ink-muted)] tabular-nums">
                        Coverage: {liveDiagSummary.evidenceCoveragePct}% ({liveDiagSummary.answeredCount}/{liveDiagSummary.totalDomains} domains)
                      </span>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      {DIAGNOSTIC_DOMAINS.map((dom) => (
                        <div key={dom.key} className="space-y-1">
                          <label className="block text-xs font-medium text-[var(--fc-ink)]">
                            {dom.label}
                          </label>
                          <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((rating) => {
                              const active = diagResponses[dom.key as DiagnosticDomainKey] === rating;
                              return (
                                <button
                                  key={rating}
                                  type="button"
                                  onClick={() =>
                                    setDiagResponses((prev) => ({
                                      ...prev,
                                      [dom.key as DiagnosticDomainKey]: rating,
                                    }))
                                  }
                                  className="w-8 h-8 rounded text-xs font-semibold border cursor-pointer tabular-nums"
                                  style={
                                    active
                                      ? {
                                          backgroundColor: 'var(--fc-accent)',
                                          color: 'var(--fc-accent-ink)',
                                          borderColor: 'var(--fc-accent)',
                                        }
                                      : {
                                          backgroundColor: 'var(--fc-surface)',
                                          color: 'var(--fc-ink)',
                                          borderColor: 'var(--fc-border-strong)',
                                        }
                                  }
                                >
                                  {rating}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() =>
                                setDiagResponses((prev) => ({
                                  ...prev,
                                  [dom.key as DiagnosticDomainKey]: null,
                                }))
                              }
                              className="px-2 h-8 text-[11px] text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] cursor-pointer"
                            >
                              Skip
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        placeholder="Strengths (comma-separated)"
                        value={diagStrengths}
                        onChange={(e) => setDiagStrengths(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                      <input
                        type="text"
                        placeholder="Weaknesses / challenges (comma-separated)"
                        value={diagChallenges}
                        onChange={(e) => setDiagChallenges(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                      <select
                        value={diagLearningPref}
                        onChange={(e) =>
                          setDiagLearningPref(e.target.value as AcademicDiagnostic['learningPreference'])
                        }
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      >
                        <option value="mixed">Mixed learning</option>
                        <option value="visual">Visual learning</option>
                        <option value="reading">Reading / notes</option>
                        <option value="practice">Practice / problem solving</option>
                        <option value="discussion">Group discussion</option>
                      </select>
                      <input
                        type="text"
                        placeholder="Priority focus summary"
                        value={diagPriority}
                        onChange={(e) => setDiagPriority(e.target.value)}
                        className="px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={busyKey === 'diagnostic'}
                        className="px-4 py-2 text-xs font-medium rounded-md cursor-pointer"
                        style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                      >
                        {busyKey === 'diagnostic' ? 'Saving...' : 'Save dated snapshot'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowNewDiagnostic(false)}
                        className="px-3 py-2 text-xs font-medium text-[var(--fc-ink-muted)] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : null}

                {/* Four distinct views: Original / Latest / Current State / Progress since baseline */}
                <div className="grid md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-lg bg-[var(--fc-surface-muted)] space-y-1.5">
                    <p className="text-xs font-semibold text-[var(--fc-accent-text)] inline-flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      Original Baseline (Preserved)
                    </p>
                    <p className="text-sm font-semibold text-[var(--fc-ink)]">
                      {diagnosticComparison.original
                        ? formatTimestamp(diagnosticComparison.original.createdAt)
                        : 'Not yet recorded'}
                    </p>
                    <p className="text-xs text-[var(--fc-ink-muted)] tabular-nums">
                      {diagnosticComparison.original
                        ? `Evidence coverage: ${diagnosticComparison.original.evidenceCoveragePct}%`
                        : 'Complete a diagnostic to establish baseline.'}
                    </p>
                  </div>

                  <div className="p-4 rounded-lg bg-[var(--fc-surface-muted)] space-y-1.5">
                    <p className="text-xs font-semibold text-[var(--fc-ink-secondary)]">
                      Latest Diagnostic
                    </p>
                    <p className="text-sm font-semibold text-[var(--fc-ink)]">
                      {diagnosticComparison.latest
                        ? formatTimestamp(diagnosticComparison.latest.createdAt)
                        : 'None recorded'}
                    </p>
                    <p className="text-xs text-[var(--fc-ink-muted)] tabular-nums">
                      {diagnosticComparison.hasMultipleSnapshots
                        ? `Evidence coverage: ${diagnosticComparison.latest?.evidenceCoveragePct ?? 0}% (${diagnostics.length} snapshots)`
                        : 'Matches original baseline'}
                    </p>
                  </div>

                  <div className="p-4 rounded-lg bg-[var(--fc-surface-muted)] space-y-1.5">
                    <p className="text-xs font-semibold text-[var(--fc-ink-secondary)]">
                      Current Academic State
                    </p>
                    <p className="text-sm font-semibold text-[var(--fc-ink)] tabular-nums">
                      {currentAcademicState.semester.status === 'MEASURED' &&
                      currentAcademicState.semester.scorePct != null
                        ? `${currentAcademicState.semester.scorePct}% semester avg`
                        : 'Not yet measured'}
                    </p>
                    <p className="text-xs text-[var(--fc-ink-muted)] tabular-nums">
                      Risk band: {currentAcademicState.risk.band} · Study: {currentAcademicState.study.studyTrend}
                    </p>
                  </div>
                </div>

                {diagnosticComparison.original ? (
                  <div className="space-y-4">
                    <div className="grid sm:grid-cols-2 gap-4 text-xs">
                      <div className="space-y-1">
                        <p className="font-semibold text-[var(--fc-ink)]">Identified strengths (original baseline)</p>
                        <p className="text-[var(--fc-ink-secondary)]">
                          {diagnosticComparison.original.selfReportedStrengths.length > 0
                            ? diagnosticComparison.original.selfReportedStrengths.join(' · ')
                            : 'None recorded'}
                        </p>
                      </div>
                      <div className="space-y-1">
                        <p className="font-semibold text-[var(--fc-ink)]">Identified weaknesses (original baseline)</p>
                        <p className="text-[var(--fc-ink-secondary)]">
                          {diagnosticComparison.original.selfReportedChallenges.length > 0
                            ? diagnosticComparison.original.selfReportedChallenges.join(' · ')
                            : 'None recorded'}
                        </p>
                      </div>
                    </div>

                    <div className="overflow-x-auto pt-2 border-t border-[var(--fc-border)]">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="text-[var(--fc-ink-muted)] border-b border-[var(--fc-border)]">
                            <th className="py-2 pr-3 font-medium">Baseline dimension</th>
                            <th className="py-2 pr-3 font-medium">Original</th>
                            <th className="py-2 pr-3 font-medium">Latest</th>
                            <th className="py-2 font-medium">Progress since baseline</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--fc-border)]">
                          {diagnosticComparison.domains.map((row) => (
                            <tr key={row.key}>
                              <td className="py-2.5 pr-3 text-[var(--fc-ink)]">{row.label}</td>
                              <td className="py-2.5 pr-3 tabular-nums text-[var(--fc-ink-secondary)]">
                                {row.original != null ? `${row.original}/5` : 'Not rated'}
                              </td>
                              <td className="py-2.5 pr-3 tabular-nums text-[var(--fc-ink-secondary)]">
                                {row.latest != null ? `${row.latest}/5` : 'Not rated'}
                              </td>
                              <td className="py-2.5 tabular-nums font-medium">
                                {row.delta == null ? (
                                  <span className="text-[var(--fc-ink-muted)]">Not enough evidence</span>
                                ) : row.delta > 0 ? (
                                  <span style={{ color: 'var(--fc-forest-ink)' }}>+{row.delta}</span>
                                ) : row.delta < 0 ? (
                                  <span style={{ color: 'var(--fc-danger-ink)' }}>{row.delta}</span>
                                ) : (
                                  <span className="text-[var(--fc-ink-secondary)]">0 (no change)</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <p className="text-xs text-[var(--fc-ink-muted)]">
                      Individual baseline responses are preserved as self-reported evidence. Composite diagnostic scores are intentionally omitted until an approved scoring instrument is validated.
                    </p>
                  </div>
                ) : null}
              </section>
            </div>
          ) : null}

          {/* SECTION 5: ONBOARDING & GOALS */}
          {!loading && section === 'goals' ? (
            <div className="space-y-6">
              <form onSubmit={(e) => void handleSaveGoals(e)} className="fc-card p-6 space-y-5">
                <div className="border-b border-[var(--fc-border)] pb-4">
                  <h2 className="font-display text-xl font-semibold text-[var(--fc-ink)]">
                    Onboarding &amp; Academic Goals
                  </h2>
                  <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                    Review your onboarding responses and update your academic goals. Every target change is appended to your immutable goal history.
                  </p>
                </div>

                {!academicProfile ? (
                  <p className="text-sm text-[var(--fc-ink-muted)]">
                    Complete academic onboarding to configure your academic goals and study preferences.
                  </p>
                ) : (
                  <>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                        <span>Target CGPA (Scale: {academicProfile.cgpaScale.toFixed(1)})</span>
                        <input
                          type="number"
                          min="0"
                          max={academicProfile.cgpaScale}
                          step="0.01"
                          value={targetCgpa}
                          onChange={(e) => {
                            setTargetCgpa(e.target.value);
                            setGoalsDirty(true);
                          }}
                          className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                        />
                      </label>

                      <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                        <span>Preferred study time</span>
                        <select
                          value={preferredStudyTime}
                          onChange={(e) => {
                            setPreferredStudyTime(
                              e.target.value as NonNullable<StudentAcademicProfile['preferredStudyTime']>,
                            );
                            setGoalsDirty(true);
                          }}
                          className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                        >
                          <option value="morning">Morning</option>
                          <option value="afternoon">Afternoon</option>
                          <option value="evening">Evening</option>
                          <option value="night">Night</option>
                          <option value="flexible">Flexible</option>
                        </select>
                      </label>

                      <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                        <span>Learning preference</span>
                        <select
                          value={learningPreference}
                          onChange={(e) => {
                            setLearningPreference(
                              e.target.value as NonNullable<StudentAcademicProfile['learningPreference']>,
                            );
                            setGoalsDirty(true);
                          }}
                          className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                        >
                          <option value="mixed">Mixed</option>
                          <option value="visual">Visual</option>
                          <option value="reading">Reading</option>
                          <option value="practice">Practice</option>
                          <option value="discussion">Discussion</option>
                        </select>
                      </label>

                      <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                        <span>Semester academic target summary</span>
                        <input
                          type="text"
                          maxLength={300}
                          value={academicTarget}
                          onChange={(e) => {
                            setAcademicTarget(e.target.value);
                            setGoalsDirty(true);
                          }}
                          className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                        />
                      </label>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4">
                      <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                        <span>Academic challenges (comma-separated)</span>
                        <input
                          type="text"
                          value={challengesText}
                          onChange={(e) => {
                            setChallengesText(e.target.value);
                            setGoalsDirty(true);
                          }}
                          placeholder="Time management, Exam anxiety"
                          className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                        />
                      </label>

                      <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                        <span>Areas where you need support (comma-separated)</span>
                        <input
                          type="text"
                          value={supportNeedsText}
                          onChange={(e) => {
                            setSupportNeedsText(e.target.value);
                            setGoalsDirty(true);
                          }}
                          placeholder="Accountability, Study planning, Calculus"
                          className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                        />
                      </label>
                    </div>

                    <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                      <span>Study habits &amp; routine</span>
                      <textarea
                        rows={2}
                        maxLength={400}
                        value={studyHabits}
                        onChange={(e) => {
                          setStudyHabits(e.target.value);
                          setGoalsDirty(true);
                        }}
                        className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                    </label>

                    <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                      <span>Primary academic challenge</span>
                      <textarea
                        rows={2}
                        maxLength={400}
                        value={primaryChallenge}
                        onChange={(e) => {
                          setPrimaryChallenge(e.target.value);
                          setGoalsDirty(true);
                        }}
                        className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                    </label>

                    <div className="pt-4 border-t border-[var(--fc-border)] space-y-4">
                      <h3 className="text-sm font-semibold text-[var(--fc-ink)]">
                        Active Goal &amp; Target Tracking
                      </h3>
                      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)] sm:col-span-2">
                          <span>Goal title</span>
                          <input
                            type="text"
                            maxLength={160}
                            value={goalTitle}
                            onChange={(e) => {
                              setGoalTitle(e.target.value);
                              setGoalsDirty(true);
                            }}
                            className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                          />
                        </label>
                        <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                          <span>Goal type</span>
                          <select
                            value={goalType}
                            onChange={(e) => {
                              setGoalType(e.target.value as 'numeric' | 'qualitative');
                              setGoalsDirty(true);
                            }}
                            className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                          >
                            <option value="numeric">Numeric</option>
                            <option value="qualitative">Qualitative</option>
                          </select>
                        </label>
                        <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                          <span>Original baseline value</span>
                          <input
                            type="number"
                            step="any"
                            value={goalBaseline}
                            onChange={(e) => {
                              setGoalBaseline(e.target.value);
                              setGoalsDirty(true);
                            }}
                            className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                          />
                        </label>
                        <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                          <span>Current value</span>
                          <input
                            type="number"
                            step="any"
                            value={goalCurrent}
                            onChange={(e) => {
                              setGoalCurrent(e.target.value);
                              setGoalsDirty(true);
                            }}
                            className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                          />
                        </label>
                        <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                          <span>New target</span>
                          <input
                            type="number"
                            step="any"
                            value={goalTarget}
                            onChange={(e) => {
                              setGoalTarget(e.target.value);
                              setGoalsDirty(true);
                            }}
                            className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                          />
                        </label>
                        <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                          <span>Direction</span>
                          <select
                            value={goalDirection}
                            onChange={(e) => {
                              setGoalDirection(e.target.value as 'increasing' | 'decreasing');
                              setGoalsDirty(true);
                            }}
                            className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                          >
                            <option value="increasing">Higher is better</option>
                            <option value="decreasing">Lower is better</option>
                          </select>
                        </label>
                        <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                          <span>Unit (optional)</span>
                          <input
                            type="text"
                            maxLength={32}
                            placeholder="CGPA, %, hrs/wk"
                            value={goalUnit}
                            onChange={(e) => {
                              setGoalUnit(e.target.value);
                              setGoalsDirty(true);
                            }}
                            className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                          />
                        </label>
                        <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                          <span>Reason for change</span>
                          <input
                            type="text"
                            maxLength={300}
                            placeholder="Mid-semester adjustment"
                            value={goalReason}
                            onChange={(e) => {
                              setGoalReason(e.target.value);
                              setGoalsDirty(true);
                            }}
                            className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="pt-4 border-t border-[var(--fc-border)] flex justify-end gap-2">
                      <button
                        type="submit"
                        disabled={busyKey === 'goals'}
                        className="px-4 py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-60"
                        style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                      >
                        {busyKey === 'goals' ? 'Saving...' : 'Save goals & preferences'}
                      </button>
                    </div>
                  </>
                )}
              </form>

              <section className="fc-card p-6 space-y-4">
                <h3 className="text-base font-semibold text-[var(--fc-ink)]">
                  Preserved Goal History ({goalHistory.length})
                </h3>
                {goalHistory.length === 0 ? (
                  <p className="text-sm text-[var(--fc-ink-muted)]">
                    No goal history snapshots recorded yet. Saving a goal records its original and future target revisions automatically.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-[var(--fc-ink-muted)] border-b border-[var(--fc-border)]">
                          <th className="py-2 pr-3 font-medium">Effective date</th>
                          <th className="py-2 pr-3 font-medium">Goal</th>
                          <th className="py-2 pr-3 font-medium">Original</th>
                          <th className="py-2 pr-3 font-medium">Previous</th>
                          <th className="py-2 pr-3 font-medium">New target</th>
                          <th className="py-2 font-medium">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--fc-border)]">
                        {goalHistory.map((entry) => (
                          <tr key={entry.id}>
                            <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap text-[var(--fc-ink-secondary)]">
                              {entry.effectiveDate || formatTimestamp(entry.recordedAt)}
                            </td>
                            <td className="py-2.5 pr-3 font-medium text-[var(--fc-ink)]">
                              {entry.goalTitle}
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums text-[var(--fc-ink-secondary)]">
                              {entry.originalTarget != null ? `${entry.originalTarget}${entry.goalUnit ? ` ${entry.goalUnit}` : ''}` : '—'}
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums text-[var(--fc-ink-secondary)]">
                              {entry.previousTarget != null ? `${entry.previousTarget}${entry.goalUnit ? ` ${entry.goalUnit}` : ''}` : '—'}
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums font-medium text-[var(--fc-ink)]">
                              {entry.goalTarget != null ? `${entry.goalTarget}${entry.goalUnit ? ` ${entry.goalUnit}` : ''}` : '—'}
                            </td>
                            <td className="py-2.5 text-[var(--fc-ink-muted)]">
                              {entry.reason || 'Recorded'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          ) : null}

          {/* SECTION 6: MY ACADEMIC COACH */}
          {!loading && section === 'coach' ? (
            <section className="fc-card p-6 space-y-5">
              <div className="border-b border-[var(--fc-border)] pb-4">
                <h2 className="font-display text-xl font-semibold text-[var(--fc-ink)]">
                  My Academic Coach
                </h2>
                <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                  Official Academic Coach assignments are managed by programme administrators and cannot be modified by students.
                </p>
              </div>

              {coaches.length === 0 ? (
                <div className="py-8 text-center space-y-2">
                  <HeartHandshake className="w-8 h-8 mx-auto text-[var(--fc-ink-muted)]" aria-hidden="true" />
                  <p className="text-sm font-medium text-[var(--fc-ink)]">
                    You haven&apos;t been assigned an Academic Coach yet.
                  </p>
                  <p className="text-xs text-[var(--fc-ink-muted)] max-w-md mx-auto">
                    When you are enrolled in a cohort with an active Academic Coach, their profile, session schedule, and coaching follow-ups will appear here.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  {coaches.map((coach) => (
                    <div
                      key={`${coach.cohortId}_${coach.coachUserId}`}
                      className="p-5 rounded-lg bg-[var(--fc-surface-muted)] space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-center gap-3.5">
                          <UserAvatar
                            name={coach.displayName}
                            photoUrl={coach.photoUrl}
                            size="lg"
                          />
                          <div>
                            <h3 className="text-base font-semibold text-[var(--fc-ink)]">
                              {coach.displayName}
                            </h3>
                            <p className="text-xs text-[var(--fc-ink-secondary)]">
                              Academic Coach · {coach.cohortName}
                            </p>
                            <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5 tabular-nums">
                              Assigned {formatTimestamp(coach.assignedAt)}
                            </p>
                          </div>
                        </div>
                        {onNavigateToCoach ? (
                          <button
                            type="button"
                            onClick={onNavigateToCoach}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer self-start sm:self-center"
                            style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                          >
                            <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                            Open Coach workspace
                          </button>
                        ) : null}
                      </div>

                      <div className="grid sm:grid-cols-3 gap-3 text-xs pt-3 border-t border-[var(--fc-border)]">
                        <div>
                          <p className="text-[var(--fc-ink-muted)] inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                            Upcoming live sessions
                          </p>
                          <p className="text-sm font-semibold text-[var(--fc-ink)] mt-0.5 tabular-nums">
                            {coach.upcomingSessionsCount}
                          </p>
                        </div>
                        <div>
                          <p className="text-[var(--fc-ink-muted)]">Coaching interventions</p>
                          <p className="text-sm font-semibold text-[var(--fc-ink)] mt-0.5 tabular-nums">
                            {coach.interventionsCount}
                          </p>
                        </div>
                        <div>
                          <p className="text-[var(--fc-ink-muted)]">Contact channel</p>
                          <p className="text-sm font-medium text-[var(--fc-ink)] mt-0.5">
                            Cohort live sessions &amp; follow-ups
                          </p>
                        </div>
                      </div>

                      {coach.recentFollowUps.length > 0 ? (
                        <div className="space-y-2 pt-3 border-t border-[var(--fc-border)]">
                          <p className="text-xs font-semibold text-[var(--fc-ink)]">Recent follow-ups</p>
                          <ul className="space-y-2">
                            {coach.recentFollowUps.map((fu) => (
                              <li key={fu.id} className="text-xs text-[var(--fc-ink-secondary)]">
                                <span className="font-medium text-[var(--fc-ink)]">{fu.sessionTitle}:</span>{' '}
                                {fu.text}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {/* SECTION 7: APPEARANCE & THEMES */}
          {!loading && section === 'appearance' ? (
            <section className="fc-card p-6 space-y-5">
              <div className="border-b border-[var(--fc-border)] pb-4">
                <h2 className="font-display text-xl font-semibold text-[var(--fc-ink)]">
                  Appearance &amp; Themes
                </h2>
                <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                  Select a visual theme for FIRST CLASS. Your choice saves directly to your account and applies across every device and session. New accounts default to FIRST CLASS Signature.
                </p>
              </div>

              <div className="grid md:grid-cols-3 gap-4">
                {APP_THEME_OPTIONS.map((opt) => {
                  const selected = theme === opt.id;
                  const p = THEME_PREVIEW_STYLES[opt.id];
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setTheme(opt.id);
                        setNoticeMsg(`Theme switched to ${opt.label}.`);
                      }}
                      className="text-left rounded-xl border p-3 space-y-3 transition-colors cursor-pointer"
                      style={{
                        borderColor: selected ? 'var(--fc-gold)' : 'var(--fc-border-strong)',
                        backgroundColor: selected ? 'var(--fc-surface-muted)' : 'var(--fc-surface)',
                      }}
                    >
                      {/* Realistic miniature UI preview */}
                      <div
                        className="rounded-lg overflow-hidden border h-28 flex flex-col"
                        style={{ backgroundColor: p.bg, borderColor: p.border }}
                        aria-hidden="true"
                      >
                        <div
                          className="h-5 px-2.5 flex items-center justify-between"
                          style={{ backgroundColor: p.header }}
                        >
                          <span className="w-10 h-1.5 rounded-full" style={{ backgroundColor: p.gold }} />
                          <span className="w-4 h-1.5 rounded-full opacity-60" style={{ backgroundColor: p.muted }} />
                        </div>
                        <div className="flex-1 p-2 flex gap-2">
                          <div
                            className="w-9 rounded border p-1 space-y-1"
                            style={{ backgroundColor: p.sidebar, borderColor: p.border }}
                          >
                            <div className="h-1.5 rounded-full" style={{ backgroundColor: p.accent }} />
                            <div className="h-1.5 rounded-full opacity-40" style={{ backgroundColor: p.muted }} />
                            <div className="h-1.5 rounded-full opacity-40" style={{ backgroundColor: p.muted }} />
                          </div>
                          <div className="flex-1 space-y-1.5">
                            <div
                              className="h-9 rounded border p-1.5 space-y-1"
                              style={{ backgroundColor: p.card, borderColor: p.border }}
                            >
                              <div className="h-1.5 w-12 rounded-full" style={{ backgroundColor: p.ink }} />
                              <div className="h-1 w-16 rounded-full opacity-50" style={{ backgroundColor: p.muted }} />
                            </div>
                            <div className="flex gap-1.5">
                              <div className="h-5 flex-1 rounded border" style={{ backgroundColor: p.card, borderColor: p.border }} />
                              <div className="h-5 flex-1 rounded border" style={{ backgroundColor: p.card, borderColor: p.border }} />
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-start justify-between gap-2 px-1">
                        <div>
                          <p className="text-sm font-semibold text-[var(--fc-ink)]">{opt.label}</p>
                          <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5 leading-snug">
                            {opt.description}
                          </p>
                        </div>
                        {selected ? (
                          <span
                            className="w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0"
                            style={{ backgroundColor: 'var(--fc-gold)', color: '#14243B' }}
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* SECTION 8: NOTIFICATION SETTINGS */}
          {!loading && section === 'notifications' ? (
            <form onSubmit={(e) => void handleSaveNotifications(e)} className="fc-card p-6 space-y-6">
              <div className="border-b border-[var(--fc-border)] pb-4">
                <h2 className="font-display text-xl font-semibold text-[var(--fc-ink)]">
                  Notification Preferences
                </h2>
                <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                  Choose which updates you receive across supported channels. Critical security and account verification notices remain mandatory.
                </p>
              </div>

              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Delivery channels</h3>
                <div className="divide-y divide-[var(--fc-border)] rounded-lg border border-[var(--fc-border)] px-4">
                  <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
                    <span className="flex items-start gap-2.5">
                      <Bell className="w-4 h-4 mt-0.5 text-[var(--fc-accent-text)] shrink-0" aria-hidden="true" />
                      <span>
                        <strong className="block text-sm font-medium text-[var(--fc-ink)]">
                          In-app notifications
                        </strong>
                        <span className="text-xs text-[var(--fc-ink-muted)]">
                          Active inside your FIRST CLASS workspace and Reports &amp; Opportunities centre.
                        </span>
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={inAppEnabled}
                      onChange={(e) => {
                        setInAppEnabled(e.target.checked);
                        setNotifDirty(true);
                      }}
                      className="w-4 h-4 accent-[var(--fc-accent)] cursor-pointer shrink-0"
                    />
                  </label>

                  <div className="py-3.5 flex items-center justify-between gap-4 opacity-70">
                    <span className="flex items-start gap-2.5">
                      <Mail className="w-4 h-4 mt-0.5 text-[var(--fc-ink-muted)] shrink-0" aria-hidden="true" />
                      <span>
                        <strong className="block text-sm font-medium text-[var(--fc-ink)]">
                          Email notifications
                        </strong>
                        <span className="text-xs text-[var(--fc-ink-muted)]">
                          Unavailable until an email delivery provider is configured for this environment.
                        </span>
                      </span>
                    </span>
                    <StatusBadge tone="neutral" label="Not configured" />
                  </div>

                  <div className="py-3.5 flex items-center justify-between gap-4 opacity-70">
                    <span className="flex items-start gap-2.5">
                      <Smartphone className="w-4 h-4 mt-0.5 text-[var(--fc-ink-muted)] shrink-0" aria-hidden="true" />
                      <span>
                        <strong className="block text-sm font-medium text-[var(--fc-ink)]">
                          Push notifications
                        </strong>
                        <span className="text-xs text-[var(--fc-ink-muted)]">
                          Unavailable until browser/mobile push infrastructure is configured.
                        </span>
                      </span>
                    </span>
                    <StatusBadge tone="neutral" label="Not configured" />
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Notification categories</h3>
                <div className="grid sm:grid-cols-2 gap-2.5">
                  {CONFIGURABLE_NOTIFICATION_CATEGORIES.map((cat) => {
                    const enabled = !mutedCategories.includes(cat);
                    return (
                      <label
                        key={cat}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] cursor-pointer text-xs font-medium text-[var(--fc-ink)]"
                      >
                        <span>{NOTIFICATION_CATEGORY_LABELS[cat]}</span>
                        <input
                          type="checkbox"
                          checked={enabled}
                          disabled={!inAppEnabled}
                          onChange={() => handleToggleMutedCategory(cat)}
                          className="w-4 h-4 accent-[var(--fc-accent)] cursor-pointer shrink-0 disabled:opacity-50"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-4 pt-2">
                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>Timezone</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={timezone}
                    onChange={(e) => {
                      setTimezone(e.target.value);
                      setNotifDirty(true);
                    }}
                    className="w-full px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                  />
                </label>
                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>Quiet hours start (optional)</span>
                  <input
                    type="time"
                    value={quietHoursStart}
                    onChange={(e) => {
                      setQuietHoursStart(e.target.value);
                      setNotifDirty(true);
                    }}
                    className="w-full px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                  />
                </label>
                <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                  <span>Quiet hours end (optional)</span>
                  <input
                    type="time"
                    value={quietHoursEnd}
                    onChange={(e) => {
                      setQuietHoursEnd(e.target.value);
                      setNotifDirty(true);
                    }}
                    className="w-full px-3 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                  />
                </label>
              </div>

              <div className="pt-4 border-t border-[var(--fc-border)] flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[var(--fc-ink-muted)]">
                  {notifPrefs
                    ? 'Preferences synced to your account.'
                    : 'Using default preferences until saved.'}
                </p>
                <button
                  type="submit"
                  disabled={busyKey === 'notifications'}
                  className="px-4 py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-60"
                  style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                >
                  {busyKey === 'notifications' ? 'Saving...' : 'Save notification preferences'}
                </button>
              </div>
            </form>
          ) : null}

          {/* SECTION 9: ACCOUNT & SECURITY */}
          {!loading && section === 'security' ? (
            <div className="space-y-6">
              <section className="fc-card p-6 space-y-4">
                <div className="border-b border-[var(--fc-border)] pb-4">
                  <h2 className="font-display text-xl font-semibold text-[var(--fc-ink)]">
                    Account &amp; Security
                  </h2>
                  <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                    Managed through your authenticated account session. Passwords, tokens, and internal keys are never displayed.
                  </p>
                </div>

                <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-4 text-sm">
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Email verification</dt>
                    <dd className="mt-1">
                      <StatusBadge
                        tone={sessionSummary?.emailVerified ? 'success' : 'warning'}
                        label={sessionSummary?.emailVerified ? 'Verified email' : 'Verification pending'}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Sign-in method</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-1">
                      {sessionSummary?.providerIds.length
                        ? sessionSummary.providerIds
                            .map((p) => (p === 'google.com' ? 'Google Sign-In' : p === 'password' ? 'Email & Password' : p))
                            .join(', ')
                        : 'Authenticated session'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Account created</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-1 tabular-nums">
                      {sessionSummary?.createdAt ? formatTimestamp(sessionSummary.createdAt) : 'Not available'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--fc-ink-muted)]">Current session sign-in</dt>
                    <dd className="font-medium text-[var(--fc-ink)] mt-1 tabular-nums">
                      {sessionSummary?.lastSignInAt ? formatTimestamp(sessionSummary.lastSignInAt) : 'Active now'}
                    </dd>
                  </div>
                </dl>

                {!sessionSummary?.emailVerified ? (
                  <div className="pt-2">
                    <button
                      type="button"
                      disabled={busyKey === 'verify_email'}
                      onClick={() => void handleResendVerification()}
                      className="px-3.5 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] cursor-pointer"
                    >
                      {busyKey === 'verify_email' ? 'Sending...' : 'Resend verification email'}
                    </button>
                  </div>
                ) : null}
              </section>

              <section className="fc-card p-6 space-y-4">
                <h3 className="text-base font-semibold text-[var(--fc-ink)]">Password management</h3>
                {sessionSummary?.hasPasswordProvider ? (
                  <form onSubmit={(e) => void handleChangePassword(e)} className="space-y-4 max-w-md">
                    <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                      <span>Current password</span>
                      <input
                        type="password"
                        required
                        autoComplete="current-password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                    </label>
                    <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                      <span>New password (min 8 characters)</span>
                      <input
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                    </label>
                    <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                      <span>Confirm new password</span>
                      <input
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                      />
                    </label>
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="submit"
                        disabled={busyKey === 'password'}
                        className="px-4 py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-60"
                        style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                      >
                        {busyKey === 'password' ? 'Updating...' : 'Update password'}
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === 'reset_email'}
                        onClick={() => void handleSendResetEmail()}
                        className="px-3.5 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] cursor-pointer"
                      >
                        Email reset link
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-4 max-w-md">
                    <p className="text-sm text-[var(--fc-ink-secondary)]">
                      Your account currently uses Google Sign-In. Set up a password below if you also want to sign in with{' '}
                      <span className="font-medium text-[var(--fc-ink)]">{user.email}</span> and a password. You may be asked to confirm with Google.
                    </p>
                    <form onSubmit={(e) => void handleLinkPassword(e)} className="space-y-4">
                      <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                        <span>New password (min 8 characters)</span>
                        <input
                          type="password"
                          required
                          minLength={8}
                          autoComplete="new-password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                        />
                      </label>
                      <label className="block space-y-1.5 text-xs font-medium text-[var(--fc-ink-secondary)]">
                        <span>Confirm new password</span>
                        <input
                          type="password"
                          required
                          minLength={8}
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          className="w-full px-3 py-2 text-sm rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={busyKey === 'link_password'}
                        className="px-4 py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-60"
                        style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
                      >
                        {busyKey === 'link_password' ? 'Setting up...' : 'Set up password'}
                      </button>
                    </form>
                    <p className="text-xs text-[var(--fc-ink-muted)]">
                      Google Sign-In will stay active, and your Google password remains managed in your Google account.
                    </p>
                  </div>
                )}
              </section>

              <section className="fc-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold text-[var(--fc-ink)]">Sign out of this session</h3>
                  <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                    Ends your current browser session securely. Multi-device session listing is not provided by the current authentication layer.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md border cursor-pointer shrink-0 self-start sm:self-center"
                  style={{
                    borderColor: 'var(--fc-danger-border)',
                    backgroundColor: 'var(--fc-danger-bg)',
                    color: 'var(--fc-danger-ink)',
                  }}
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  Sign out
                </button>
              </section>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
