import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Compass,
  ExternalLink,
  Flag,
  Flame,
  HelpCircle,
  LogOut,
  MessageSquare,
  Pin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  Users,
} from 'lucide-react';
import {
  DEFAULT_COMMUNITY_CONFIG,
  buildAnonymousAlias,
  computeMemberCheckInCounts,
  computePodGoalStats,
  computePodMatchScore,
  computePodStreakDays,
  getInitials,
  normalizeGroupToken,
  rankLeaderboardEntries,
} from '../../domain/communityEngine.ts';
import { isSafeHttpUrl } from '../../domain/engine.ts';
import { buildIcsEventContent } from '../../domain/modulesEngine.ts';
import { getAcademicProfile } from '../../services/academicService.ts';
import {
  createPodActivity,
  declineCommunityPodSuggestion,
  getCommunityConfig,
  getCommunityPodById,
  getCommunityProfile,
  joinOrAcceptCommunityPod,
  leaveCommunityPod,
  listChallengeCompletions,
  listCommunityPodMembers,
  listDiscoverableCommunityPods,
  listMyCommunityPodIndices,
  listOptedInLeaderboardEntries,
  listPodActivities,
  saveCommunityProfile,
  submitPodReport,
  suggestOrCreatePodForStudent,
  syncMyLeaderboardEntry,
  toggleChallengeCompletion,
  updatePodActivityModeration,
} from '../../services/communityService.ts';
import {
  POD_ACTIVITY_KIND_LABELS,
  POD_REPORT_REASON_LABELS,
  type CommunityConfig,
  type CommunityPod,
  type CommunityPodIndex,
  type CommunityPodMembership,
  type CommunityProfile,
  type LeaderboardEntry,
  type LeaderboardScope,
  type PodActivity,
  type PodActivityKind,
  type PodChallengeCompletion,
  type PodReportReason,
  type UserProfile,
} from '../../types/domain.ts';

interface AcademicCommunityPanelProps {
  user: UserProfile;
  cohortId: string;
}

type CommunityTab = 'my_pod' | 'activities' | 'discover' | 'leaderboard';
type ActivityFilter = 'all' | PodActivityKind;

function downloadIcs(activity: PodActivity) {
  if (!activity.scheduledAt) return;
  const content = buildIcsEventContent({
    uid: `cpod_${activity.id}`,
    title: activity.title,
    description: activity.body,
    scheduledAt: activity.scheduledAt,
    durationMinutes: activity.durationMinutes ?? 60,
    location: activity.resourceUrl,
  });
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${activity.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'study-session'}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatDateTime(ts: unknown): string {
  if (!ts) return 'Just now';
  if (ts instanceof Date) return ts.toLocaleDateString();
  const obj = ts as { seconds?: number; toDate?: () => Date };
  if (typeof obj.toDate === 'function') return obj.toDate().toLocaleString();
  if (typeof obj.seconds === 'number') return new Date(obj.seconds * 1000).toLocaleString();
  return 'Recently';
}

function formatScheduledLabel(raw?: string): string {
  if (!raw) return 'Date to be confirmed';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw.replace('T', ' ');
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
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

const INPUT_CLS =
  'w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] placeholder:text-[var(--fc-ink-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--fc-focus-ring)]/40';

const INPUT_SM_CLS =
  'w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] placeholder:text-[var(--fc-ink-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--fc-focus-ring)]/40';

export function AcademicCommunityPanel({ user, cohortId }: AcademicCommunityPanelProps) {
  const [subTab, setSubTab] = useState<CommunityTab>('my_pod');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [config, setConfig] = useState<CommunityConfig>({ ...DEFAULT_COMMUNITY_CONFIG });
  const [profile, setProfile] = useState<CommunityProfile | null>(null);
  const [indices, setIndices] = useState<CommunityPodIndex[]>([]);
  const [discoverablePods, setDiscoverablePods] = useState<CommunityPod[]>([]);
  const [podDetailsMap, setPodDetailsMap] = useState<Record<string, CommunityPod>>({});
  const [selectedPodId, setSelectedPodId] = useState('');
  const [members, setMembers] = useState<CommunityPodMembership[]>([]);
  const [activities, setActivities] = useState<PodActivity[]>([]);
  const [completions, setCompletions] = useState<PodChallengeCompletion[]>([]);

  // Leaderboard state
  const [leaderboardEntries, setLeaderboardEntries] = useState<LeaderboardEntry[]>([]);
  const [lbScope, setLbScope] = useState<LeaderboardScope>('pod');
  const [showFormula, setShowFormula] = useState(false);

  // Filters
  const [discoverFilter, setDiscoverFilter] = useState('');
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');
  const [activitySearch, setActivitySearch] = useState('');

  // Composer ref for quick shortcuts from My Study Pod
  const composerTitleRef = useRef<HTMLInputElement | null>(null);

  // Community Profile / Preferences form
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [prefForm, setPrefForm] = useState({
    displayName: user.displayName || user.email.split('@')[0] || 'Scholar',
    institution: '',
    faculty: '',
    department: '',
    courseOfStudy: '',
    academicLevel: '100 Level',
    academicInterestsText: '',
    studyPodOptIn: true,
    leaderboardOptIn: false,
    leaderboardDisplayMode: 'anonymous' as CommunityProfile['leaderboardDisplayMode'],
    podNotificationsEnabled: true,
    challengeNotificationsEnabled: true,
    leaderboardNotificationsEnabled: false,
  });

  // Reassignment modal/inline note
  const [reassignPodId, setReassignPodId] = useState<string | null>(null);
  const [reassignNote, setReassignNote] = useState('');

  // Activity composer
  const [actForm, setActForm] = useState({
    kind: 'discussion' as PodActivityKind,
    title: '',
    body: '',
    resourceUrl: '',
    scheduledAt: '',
    durationMinutes: '60',
    targetCount: '1',
  });

  // Report modal state
  const [reportingActivity, setReportingActivity] = useState<PodActivity | null>(null);
  const [reportReason, setReportReason] = useState<PodReportReason>('off_topic');
  const [reportDetails, setReportDetails] = useState('');

  const flashNotice = (msg: string) => {
    setNoticeMsg(msg);
    setTimeout(() => setNoticeMsg(null), 5000);
  };

  const openComposerForKind = (kind: PodActivityKind) => {
    setActForm((prev) => ({ ...prev, kind }));
    setSubTab('activities');
    setTimeout(() => {
      composerTitleRef.current?.focus();
      composerTitleRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const loadCommunityData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [cfg, acadProf, commProf, myIdx, discPods, lbRows] = await Promise.all([
        getCommunityConfig(),
        getAcademicProfile(user.uid).catch(() => null),
        getCommunityProfile(user.uid).catch(() => null),
        listMyCommunityPodIndices(user.uid).catch(() => []),
        listDiscoverableCommunityPods().catch(() => []),
        listOptedInLeaderboardEntries().catch(() => []),
      ]);

      setConfig(cfg);
      setIndices(myIdx);
      setDiscoverablePods(discPods);
      setLeaderboardEntries(lbRows);

      const detailMap: Record<string, CommunityPod> = {};
      for (const p of discPods) {
        detailMap[p.id] = p;
      }
      const missingIds = myIdx.map((i) => i.podId).filter((id) => !detailMap[id]);
      if (missingIds.length > 0) {
        const fetched = await Promise.all(
          missingIds.slice(0, 10).map((id) => getCommunityPodById(id).catch(() => null)),
        );
        for (const p of fetched) {
          if (p) detailMap[p.id] = p;
        }
      }
      setPodDetailsMap(detailMap);

      const resolvedProfile: CommunityProfile | null = commProf ?? null;
      setProfile(resolvedProfile);

      if (resolvedProfile) {
        setPrefForm({
          displayName: resolvedProfile.displayName,
          institution: resolvedProfile.institution,
          faculty: resolvedProfile.faculty,
          department: resolvedProfile.department,
          courseOfStudy: resolvedProfile.courseOfStudy,
          academicLevel: resolvedProfile.academicLevel,
          academicInterestsText: resolvedProfile.academicInterests.join(', '),
          studyPodOptIn: resolvedProfile.studyPodOptIn,
          leaderboardOptIn: resolvedProfile.leaderboardOptIn,
          leaderboardDisplayMode: resolvedProfile.leaderboardDisplayMode,
          podNotificationsEnabled: resolvedProfile.podNotificationsEnabled,
          challengeNotificationsEnabled: resolvedProfile.challengeNotificationsEnabled,
          leaderboardNotificationsEnabled: resolvedProfile.leaderboardNotificationsEnabled,
        });
      } else {
        setPrefForm((prev) => ({
          ...prev,
          displayName: user.displayName || prev.displayName,
          institution: acadProf?.institution ?? '',
          faculty: acadProf?.faculty ?? '',
          department: acadProf?.department ?? '',
          courseOfStudy: acadProf?.programmeName ?? '',
          academicLevel: acadProf?.level ?? '100 Level',
          academicInterestsText: (acadProf?.academicInterests ?? []).join(', '),
        }));
        setPrefsOpen(true);
      }

      const active = myIdx.filter((i) => i.status === 'active');
      if (active.length > 0) {
        setSelectedPodId((prev) =>
          active.some((i) => i.podId === prev) ? prev : active[0].podId,
        );
      } else {
        setSelectedPodId('');
      }
    } catch (err) {
      console.error('Failed to load Academic Community:', err);
      setErrorMsg('Unable to load Study Pod data right now.');
    } finally {
      setLoading(false);
    }
  }, [user.uid, user.displayName]);

  useEffect(() => {
    void loadCommunityData();
  }, [loadCommunityData]);

  const loadSelectedPodData = useCallback(async (podId: string) => {
    if (!podId) {
      setMembers([]);
      setActivities([]);
      setCompletions([]);
      return;
    }
    try {
      const [mems, acts, cmps] = await Promise.all([
        listCommunityPodMembers(podId),
        listPodActivities(podId),
        listChallengeCompletions(podId),
      ]);
      setMembers(mems);
      setActivities(acts);
      setCompletions(cmps);
    } catch (err) {
      console.error('Failed to load Study Pod details:', err);
    }
  }, []);

  useEffect(() => {
    void loadSelectedPodData(selectedPodId);
  }, [selectedPodId, loadSelectedPodData]);

  const activeIndices = useMemo(() => indices.filter((i) => i.status === 'active'), [indices]);
  const suggestedIndices = useMemo(() => indices.filter((i) => i.status === 'suggested'), [indices]);
  const activePodIds = useMemo(() => activeIndices.map((i) => i.podId), [activeIndices]);
  const selectedPod = selectedPodId ? podDetailsMap[selectedPodId] ?? null : null;
  const activeMembers = useMemo(() => members.filter((m) => m.status === 'active'), [members]);
  const myMembership = activeMembers.find((m) => m.userId === user.uid) ?? null;
  const isPodLeader = myMembership?.roleInPod === 'leader';

  // Real derived overview metrics (zero fabricated values)
  const visibleActivities = useMemo(
    () => activities.filter((a) => !a.isModeratedHidden),
    [activities],
  );
  const goalActivities = useMemo(
    () => visibleActivities.filter((a) => a.kind === 'goal' || a.kind === 'challenge'),
    [visibleActivities],
  );
  const sessionActivities = useMemo(
    () =>
      visibleActivities
        .filter((a) => a.kind === 'session')
        .sort((a, b) => (a.scheduledAt || '9999').localeCompare(b.scheduledAt || '9999')),
    [visibleActivities],
  );
  const pinnedAndRecentPosts = useMemo(
    () =>
      [...visibleActivities]
        .filter((a) => a.kind === 'announcement' || a.kind === 'discussion' || a.kind === 'resource' || a.isPinned)
        .sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned))),
    [visibleActivities],
  );
  const goalStats = useMemo(
    () => computePodGoalStats(visibleActivities, completions, user.uid),
    [visibleActivities, completions, user.uid],
  );
  const podStreakDays = useMemo(
    () => computePodStreakDays(completions),
    [completions],
  );
  const memberCheckInCounts = useMemo(
    () => computeMemberCheckInCounts(completions),
    [completions],
  );

  // Scoped pod leaderboard always computed for My Study Pod overview
  const podRankedRows = useMemo(
    () => (selectedPodId ? rankLeaderboardEntries(leaderboardEntries, 'pod', selectedPodId) : []),
    [leaderboardEntries, selectedPodId],
  );
  const myPodRank = useMemo(
    () => podRankedRows.find((r) => r.entry.userId === user.uid)?.rank ?? null,
    [podRankedRows, user.uid],
  );

  const ensureSavedProfile = async (): Promise<CommunityProfile> => {
    const interests = prefForm.academicInterestsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);
    const payload: CommunityProfile = {
      userId: user.uid,
      displayName: prefForm.displayName.trim() || user.displayName || 'Scholar',
      institution: prefForm.institution.trim(),
      faculty: prefForm.faculty.trim(),
      department: prefForm.department.trim(),
      courseOfStudy: prefForm.courseOfStudy.trim(),
      academicLevel: prefForm.academicLevel.trim(),
      academicInterests: interests,
      originCohortId: cohortId || profile?.originCohortId,
      studyPodOptIn: prefForm.studyPodOptIn,
      leaderboardOptIn: prefForm.leaderboardOptIn,
      leaderboardDisplayMode: prefForm.leaderboardDisplayMode,
      podNotificationsEnabled: prefForm.podNotificationsEnabled,
      challengeNotificationsEnabled: prefForm.challengeNotificationsEnabled,
      leaderboardNotificationsEnabled: prefForm.leaderboardNotificationsEnabled,
    };
    await saveCommunityProfile(user.uid, payload);
    setProfile(payload);
    return payload;
  };

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const saved = await ensureSavedProfile();
      await syncMyLeaderboardEntry({
        userId: user.uid,
        profile: saved,
        activePodIds,
        cohortId,
        config,
      });
      setPrefsOpen(false);
      flashNotice('Study Pod profile and privacy preferences saved.');
      await loadCommunityData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save community preferences.');
    } finally {
      setBusy(false);
    }
  };

  const handleSuggestPod = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const savedProfile = profile ?? (await ensureSavedProfile());
      const res = await suggestOrCreatePodForStudent({
        profile: savedProfile,
        existingIndices: indices,
        config,
      });
      flashNotice(
        res.createdNew
          ? `Created and matched you to a new right-sized Study Pod: "${res.podName}".`
          : `Suggested Study Pod "${res.podName}" (${res.matchScore}% match). Review and accept or decline below.`,
      );
      setSubTab('my_pod');
      await loadCommunityData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not find a suitable Study Pod.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinOrAccept = async (pod: CommunityPod, idx?: CommunityPodIndex) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const savedProfile = profile ?? (await ensureSavedProfile());
      const evalRes = computePodMatchScore(savedProfile, pod, config);
      await joinOrAcceptCommunityPod({
        pod,
        profile: savedProfile,
        existingStatus: idx?.status ?? null,
        roleInPod: idx?.roleInPod ?? 'member',
        matchScore: idx?.matchScore ?? evalRes.score,
        matchReasons: idx?.matchReasons ?? evalRes.reasons,
      });
      flashNotice(`You joined "${pod.name}". Welcome to your Study Pod.`);
      setSelectedPodId(pod.id);
      setSubTab('my_pod');
      await loadCommunityData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not join Study Pod.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeclineSuggestion = async (idx: CommunityPodIndex) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await declineCommunityPodSuggestion({
        podId: idx.podId,
        podName: idx.podName,
        userId: user.uid,
        displayName: profile?.displayName ?? user.displayName,
        roleInPod: idx.roleInPod,
        matchScore: idx.matchScore,
        matchReasons: idx.matchReasons,
      });
      flashNotice(`Declined suggestion for "${idx.podName}". Your enrolment and mastery are unaffected.`);
      await loadCommunityData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not decline suggestion.');
    } finally {
      setBusy(false);
    }
  };

  const handleLeavePod = async (idx: CommunityPodIndex, reason: 'left' | 'reassignment_requested') => {
    const pod = podDetailsMap[idx.podId];
    if (!pod) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await leaveCommunityPod({
        pod,
        userId: user.uid,
        roleInPod: idx.roleInPod,
        matchScore: idx.matchScore,
        matchReasons: idx.matchReasons,
        reason,
        reassignmentNote: reason === 'reassignment_requested' ? reassignNote : undefined,
      });
      setReassignPodId(null);
      setReassignNote('');
      flashNotice(
        reason === 'reassignment_requested'
          ? `Reassignment request submitted for "${pod.name}". You may also join another eligible pod anytime.`
          : `You left "${pod.name}". Your programme enrolment and academic records are unaffected.`,
      );
      await loadCommunityData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to leave pod.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPodId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await createPodActivity({
        input: {
          podId: selectedPodId,
          kind: actForm.kind,
          title: actForm.title,
          body: actForm.body,
          resourceUrl: actForm.resourceUrl.trim() || undefined,
          scheduledAt: actForm.kind === 'session' ? actForm.scheduledAt.trim() || undefined : undefined,
          durationMinutes: actForm.kind === 'session' ? Number(actForm.durationMinutes) || 60 : undefined,
          targetCount: actForm.kind === 'challenge' || actForm.kind === 'goal' ? Number(actForm.targetCount) || 1 : undefined,
        },
        userId: user.uid,
        authorName: profile?.displayName ?? user.displayName ?? 'Scholar',
      });
      setActForm({
        kind: actForm.kind,
        title: '',
        body: '',
        resourceUrl: '',
        scheduledAt: '',
        durationMinutes: '60',
        targetCount: '1',
      });
      flashNotice('Posted to your Study Pod.');
      await loadSelectedPodData(selectedPodId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not post pod activity.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleChallenge = async (activity: PodActivity, alreadyDone: boolean) => {
    if (!selectedPodId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await toggleChallengeCompletion({
        podId: selectedPodId,
        activityId: activity.id,
        userId: user.uid,
        displayName: profile?.displayName ?? user.displayName ?? 'Scholar',
        completed: !alreadyDone,
      });
      await loadSelectedPodData(selectedPodId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update check-in status.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingActivity) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await submitPodReport({
        input: {
          podId: reportingActivity.podId,
          targetActivityId: reportingActivity.id,
          targetUserId: reportingActivity.userId,
          reason: reportReason,
          details: reportDetails,
        },
        reportedBy: user.uid,
        reporterName: profile?.displayName ?? user.displayName ?? 'Member',
      });
      setReportingActivity(null);
      setReportDetails('');
      flashNotice('Report submitted to platform moderators for review.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not submit report.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshLeaderboard = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const saved = profile ?? (await ensureSavedProfile());
      await syncMyLeaderboardEntry({
        userId: user.uid,
        profile: saved,
        activePodIds,
        cohortId,
        config,
      });
      const rows = await listOptedInLeaderboardEntries();
      setLeaderboardEntries(rows);
      flashNotice(
        saved.leaderboardOptIn
          ? 'Your leaderboard standing has been recalculated from verified records.'
          : 'You are opted out of the Academic Leaderboard. Your standing is hidden from peers.',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not refresh leaderboard standing.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLeaderboardOptIn = async (
    nextOptIn: boolean,
    nextMode?: CommunityProfile['leaderboardDisplayMode'],
  ) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const base = profile ?? (await ensureSavedProfile());
      const updated: CommunityProfile = {
        ...base,
        leaderboardOptIn: nextOptIn,
        leaderboardDisplayMode: nextMode ?? base.leaderboardDisplayMode,
      };
      await saveCommunityProfile(user.uid, updated);
      setProfile(updated);
      setPrefForm((prev) => ({
        ...prev,
        leaderboardOptIn: nextOptIn,
        leaderboardDisplayMode: updated.leaderboardDisplayMode,
      }));
      await syncMyLeaderboardEntry({
        userId: user.uid,
        profile: updated,
        activePodIds,
        cohortId,
        config,
      });
      const rows = await listOptedInLeaderboardEntries();
      setLeaderboardEntries(rows);
      flashNotice(
        nextOptIn
          ? `Leaderboard participation enabled (${updated.leaderboardDisplayMode === 'anonymous' ? `shown as ${buildAnonymousAlias(user.uid)}` : 'shown by display name'}).`
          : 'You opted out of the Academic Leaderboard. Participation is strictly optional.',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update leaderboard preference.');
    } finally {
      setBusy(false);
    }
  };

  const leaderboardFilterValue = useMemo(() => {
    if (lbScope === 'pod') return selectedPodId;
    if (lbScope === 'cohort') return cohortId || profile?.originCohortId || '';
    return profile?.department || profile?.courseOfStudy || '';
  }, [lbScope, selectedPodId, cohortId, profile]);

  const rankedRows = useMemo(
    () => rankLeaderboardEntries(leaderboardEntries, lbScope, leaderboardFilterValue),
    [leaderboardEntries, lbScope, leaderboardFilterValue],
  );

  const filteredDiscoverPods = useMemo(() => {
    const q = normalizeGroupToken(discoverFilter);
    const activeSet = new Set(activePodIds);
    return discoverablePods
      .filter((pod) => !activeSet.has(pod.id))
      .map((pod) => ({
        pod,
        eval: profile
          ? computePodMatchScore(profile, pod, config)
          : { eligible: true, score: 50, reasons: ['Complete community profile for personalized match score'] },
      }))
      .filter((item) => {
        if (!q) return true;
        const hay = normalizeGroupToken(
          `${item.pod.name} ${item.pod.institution} ${item.pod.faculty} ${item.pod.department} ${item.pod.courseOfStudy} ${item.pod.academicLevel} ${item.pod.academicInterests.join(' ')}`,
        );
        return hay.includes(q);
      })
      .sort((a, b) => b.eval.score - a.eval.score || a.pod.name.localeCompare(b.pod.name));
  }, [discoverablePods, discoverFilter, activePodIds, profile, config]);

  const filteredActivities = useMemo(() => {
    const q = normalizeGroupToken(activitySearch);
    return visibleActivities.filter((act) => {
      if (activityFilter !== 'all' && act.kind !== activityFilter) return false;
      if (!q) return true;
      const hay = normalizeGroupToken(`${act.title} ${act.body} ${act.authorName} ${POD_ACTIVITY_KIND_LABELS[act.kind]}`);
      return hay.includes(q);
    });
  }, [visibleActivities, activityFilter, activitySearch]);

  const activityKindCounts = useMemo(() => {
    const map: Record<string, number> = { all: visibleActivities.length };
    for (const a of visibleActivities) {
      map[a.kind] = (map[a.kind] ?? 0) + 1;
    }
    return map;
  }, [visibleActivities]);

  if (loading) {
    return (
      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-10 text-center text-sm text-[var(--fc-ink-muted)]">
        Loading Study Pod…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 pb-1">
        <div>
          <h2 className="font-display text-2xl sm:text-[1.75rem] font-semibold tracking-tight text-[var(--fc-ink)]">
            Study Pod
          </h2>
          <p className="text-sm text-[var(--fc-ink-secondary)] mt-1 max-w-2xl leading-relaxed">
            Structured peer accountability across cohorts · Shared study goals, resources, live sessions, and optional transparent standings.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPrefsOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] text-[var(--fc-ink)] bg-[var(--fc-surface)] hover:bg-[var(--fc-surface-muted)] cursor-pointer transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--fc-accent-text)]" />
            {prefsOpen ? 'Hide Preferences' : 'Preferences & Privacy'}
          </button>
          <button
            type="button"
            disabled={busy || !prefForm.studyPodOptIn}
            onClick={() => void handleSuggestPod()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Find My Best Pod
          </button>
        </div>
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

      {/* Community Profile & Privacy Preferences */}
      {prefsOpen && (
        <form
          onSubmit={handleSavePreferences}
          className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-6 space-y-5"
          style={{ boxShadow: 'var(--fc-shadow-card)' }}
        >
          <div className="flex items-start justify-between gap-4 border-b border-[var(--fc-border)] pb-3">
            <div>
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Matching &amp; Privacy Preferences</h3>
              <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                Only non-sensitive academic fields are used for pod matching. Email, phone, CGPA, risk scores, coaching notes, and raw exam scores are never exposed to peers.
              </p>
            </div>
            <ShieldCheck className="w-5 h-5 text-[var(--fc-accent-text)] shrink-0" />
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Display Name *</label>
              <input
                required
                value={prefForm.displayName}
                onChange={(e) => setPrefForm({ ...prefForm, displayName: e.target.value })}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Institution</label>
              <input
                value={prefForm.institution}
                onChange={(e) => setPrefForm({ ...prefForm, institution: e.target.value })}
                placeholder="e.g. University of Lagos"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">School / Faculty</label>
              <input
                value={prefForm.faculty}
                onChange={(e) => setPrefForm({ ...prefForm, faculty: e.target.value })}
                placeholder="e.g. Faculty of Science"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Department</label>
              <input
                value={prefForm.department}
                onChange={(e) => setPrefForm({ ...prefForm, department: e.target.value })}
                placeholder="e.g. Computer Science"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Course of Study</label>
              <input
                value={prefForm.courseOfStudy}
                onChange={(e) => setPrefForm({ ...prefForm, courseOfStudy: e.target.value })}
                placeholder="e.g. Software Engineering"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Academic Level</label>
              <input
                value={prefForm.academicLevel}
                onChange={(e) => setPrefForm({ ...prefForm, academicLevel: e.target.value })}
                placeholder="e.g. 200 Level"
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">
              Academic Interests (comma-separated, up to 10)
            </label>
            <input
              value={prefForm.academicInterestsText}
              onChange={(e) => setPrefForm({ ...prefForm, academicInterestsText: e.target.value })}
              placeholder="e.g. Machine Learning, Exam Strategy, Research Writing"
              className={INPUT_CLS}
            />
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-3 border-t border-[var(--fc-border)]">
            <label className="flex items-start gap-2.5 text-xs text-[var(--fc-ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={prefForm.studyPodOptIn}
                onChange={(e) => setPrefForm({ ...prefForm, studyPodOptIn: e.target.checked })}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium block">Participate in Study Pods</span>
                <span className="text-[var(--fc-ink-muted)]">Opting out never affects enrolment, mastery, or curriculum access.</span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-xs text-[var(--fc-ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={prefForm.leaderboardOptIn}
                onChange={(e) => setPrefForm({ ...prefForm, leaderboardOptIn: e.target.checked })}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium block">Appear on Pod Standings</span>
                <span className="text-[var(--fc-ink-muted)]">Optional motivational standing only.</span>
              </span>
            </label>
            <div>
              <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Standings Display Name</label>
              <select
                value={prefForm.leaderboardDisplayMode}
                onChange={(e) =>
                  setPrefForm({
                    ...prefForm,
                    leaderboardDisplayMode: e.target.value as CommunityProfile['leaderboardDisplayMode'],
                  })
                }
                className={INPUT_SM_CLS}
              >
                <option value="anonymous">Anonymous ({buildAnonymousAlias(user.uid)})</option>
                <option value="named">Show my display name ({prefForm.displayName || 'Named'})</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-5 pt-2 border-t border-[var(--fc-border)] text-xs text-[var(--fc-ink-secondary)]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefForm.podNotificationsEnabled}
                onChange={(e) => setPrefForm({ ...prefForm, podNotificationsEnabled: e.target.checked })}
              />
              Pod activity notifications
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefForm.challengeNotificationsEnabled}
                onChange={(e) => setPrefForm({ ...prefForm, challengeNotificationsEnabled: e.target.checked })}
              />
              Shared goal reminders
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefForm.leaderboardNotificationsEnabled}
                onChange={(e) => setPrefForm({ ...prefForm, leaderboardNotificationsEnabled: e.target.checked })}
              />
              Standings updates
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Saving…' : 'Save Preferences'}
            </button>
          </div>
        </form>
      )}

      {/* Sub-Navigation */}
      <div className="inline-flex flex-wrap rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface)] p-1 gap-1">
        {(
          [
            { id: 'my_pod', label: activeIndices.length > 0 ? `My Study Pod (${activeIndices.length})` : 'My Study Pod', icon: Users },
            { id: 'activities', label: 'Discussions & Resources', icon: MessageSquare },
            { id: 'discover', label: 'Discover Pods', icon: Compass },
            { id: 'leaderboard', label: 'Pod Standings', icon: Award },
          ] as Array<{ id: CommunityTab; label: string; icon: typeof Users }>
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
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: MY STUDY POD */}
      {subTab === 'my_pod' && (
        <div className="space-y-6">
          {/* Suggested Pod Invitations */}
          {suggestedIndices.length > 0 && (
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border-strong)] rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Suggested Peer Study Pods</h3>
                  <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                    Participation is voluntary. Accept to join, or decline without affecting your cohort or grades.
                  </p>
                </div>
              </div>
              <div className="divide-y divide-[var(--fc-border)]">
                {suggestedIndices.map((idx) => {
                  const pod = podDetailsMap[idx.podId];
                  return (
                    <div key={idx.podId} className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-[var(--fc-ink)]">
                          {idx.podName}
                          <span className="ml-2 text-xs font-mono tabular-nums text-[var(--fc-accent-text)]">
                            {idx.matchScore}% match
                          </span>
                        </p>
                        <p className="text-xs text-[var(--fc-ink-muted)]">
                          {idx.matchReasons.join(' · ')}
                          {pod ? ` · ${pod.activeMemberCount}/${pod.maxCapacity} members` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy || !pod}
                          onClick={() => pod && void handleJoinOrAccept(pod, idx)}
                          className="px-3 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                        >
                          Accept &amp; Join
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeclineSuggestion(idx)}
                          className="px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Empty State or Active Pod Workspace */}
          {activeIndices.length === 0 ? (
            <div
              className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-10 text-center space-y-3"
              style={{ boxShadow: 'var(--fc-shadow-card)' }}
            >
              <div className="w-12 h-12 rounded-xl bg-[var(--fc-surface-tint)] border border-[var(--fc-border)] flex items-center justify-center mx-auto">
                <Users className="w-6 h-6 text-[var(--fc-accent-text)]" />
              </div>
              <h3 className="font-display text-xl font-semibold text-[var(--fc-ink)]">No active Study Pod yet</h3>
              <p className="text-sm text-[var(--fc-ink-secondary)] max-w-md mx-auto leading-relaxed">
                Study Pods pair you with compatible peers across cohorts for shared weekly goals, resource exchange, study sessions, and peer accountability.
              </p>
              <div className="flex flex-wrap justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busy || !prefForm.studyPodOptIn}
                  onClick={() => void handleSuggestPod()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Find My Best Pod
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('discover')}
                  className="px-4 py-2 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] text-[var(--fc-ink)] bg-[var(--fc-surface)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                >
                  Browse Eligible Pods
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Compact Pod Switcher when enrolled in multiple Study Pods */}
              {activeIndices.length > 1 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[var(--fc-ink-muted)] mr-1">Your Pods:</span>
                  {activeIndices.map((idx) => (
                    <button
                      key={idx.podId}
                      type="button"
                      onClick={() => setSelectedPodId(idx.podId)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
                        selectedPodId === idx.podId
                          ? 'bg-[var(--fc-surface-tint)] border-[var(--fc-border-strong)] text-[var(--fc-ink)]'
                          : 'bg-[var(--fc-surface)] border-[var(--fc-border)] text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
                      }`}
                    >
                      {idx.podName}
                      <span className="ml-1.5 text-[var(--fc-ink-muted)] capitalize">· {idx.roleInPod}</span>
                    </button>
                  ))}
                </div>
              )}

              {selectedPod && (
                <>
                  {/* POD HERO BANNER (inspired by reference: identity & key pod metrics) */}
                  <div
                    className="rounded-xl border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] p-6 sm:p-7 flex flex-col md:flex-row md:items-center md:justify-between gap-6"
                    style={{
                      boxShadow: 'var(--fc-shadow-card)',
                      backgroundImage:
                        'radial-gradient(circle at 92% 18%, var(--fc-surface-tint), transparent 55%)',
                    }}
                  >
                    <div className="flex items-start gap-4 min-w-0">
                      <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-[var(--fc-forest-bg)] border border-[var(--fc-forest-border)] text-[var(--fc-forest-ink)] flex items-center justify-center shrink-0 font-display text-lg font-semibold">
                        {getInitials(selectedPod.name)}
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-display text-xl sm:text-2xl font-semibold text-[var(--fc-ink)] leading-tight truncate">
                          {selectedPod.name}
                        </h3>
                        <p className="text-xs sm:text-sm text-[var(--fc-ink-muted)] mt-1.5 tabular-nums">
                          {activeMembers.length || selectedPod.activeMemberCount}/{selectedPod.maxCapacity} Members
                          {' · '}
                          {myPodRank !== null ? `Rank #${myPodRank} in Pod` : 'Unranked (opt in)'}
                          {podStreakDays > 0 ? ` · ${podStreakDays}-day pod streak` : ' · No active streak yet'}
                        </p>
                        {selectedPod.description && (
                          <p className="text-xs text-[var(--fc-ink-secondary)] mt-2 max-w-2xl leading-relaxed">
                            {selectedPod.description}
                          </p>
                        )}
                        <p className="text-xs text-[var(--fc-ink-muted)] mt-1.5">
                          {selectedPod.institution || 'Cross-institution'}
                          {selectedPod.department ? ` · ${selectedPod.department}` : ''}
                          {selectedPod.academicLevel ? ` · ${selectedPod.academicLevel}` : ''}
                        </p>
                      </div>
                    </div>

                    {/* Prominent Real Metrics on Right */}
                    <div className="flex items-center gap-6 sm:gap-7 shrink-0 border-t md:border-t-0 md:border-l border-[var(--fc-border)] pt-4 md:pt-0 md:pl-7">
                      <div className="text-left md:text-center min-w-[76px]">
                        <div
                          className={`font-display text-3xl sm:text-4xl font-semibold tabular-nums leading-none ${
                            podStreakDays > 0 ? 'text-[var(--fc-forest-ink)]' : 'text-[var(--fc-ink-muted)]'
                          }`}
                        >
                          {podStreakDays}
                        </div>
                        <div className="inline-flex items-center gap-1 text-xs text-[var(--fc-ink-muted)] mt-1.5">
                          <Flame className={`w-3.5 h-3.5 ${podStreakDays > 0 ? 'text-[var(--fc-gold-ink)]' : 'text-[var(--fc-ink-muted)]'}`} />
                          Day Streak
                        </div>
                      </div>
                      <div className="h-10 w-px bg-[var(--fc-border)]" />
                      <div className="text-left md:text-center min-w-[76px]">
                        <div className="font-display text-3xl sm:text-4xl font-semibold tabular-nums leading-none text-[var(--fc-ink)]">
                          {goalStats.totalGoals > 0
                            ? `${goalStats.myCompletedGoals}/${goalStats.totalGoals}`
                            : '0'}
                        </div>
                        <div className="inline-flex items-center gap-1 text-xs text-[var(--fc-ink-muted)] mt-1.5">
                          <Target className="w-3.5 h-3.5 text-[var(--fc-accent-text)]" />
                          Goals Done
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* PRIMARY TWO-COLUMN GRID (Pod Rankings + Pod Weekly Goals) */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
                    {/* Left: Pod Rankings */}
                    <section
                      className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 flex flex-col"
                      style={{ boxShadow: 'var(--fc-shadow-card)' }}
                    >
                      <div className="flex items-center justify-between gap-3 mb-4">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--fc-ink-muted)] flex items-center gap-2">
                          <Trophy className="w-4 h-4 text-[var(--fc-gold-ink)]" />
                          Pod Rankings — Current
                        </h4>
                        <button
                          type="button"
                          onClick={() => {
                            setLbScope('pod');
                            setSubTab('leaderboard');
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                        >
                          Full standings
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>

                      {podRankedRows.length === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-4 rounded-lg bg-[var(--fc-surface-muted)]/60 border border-dashed border-[var(--fc-border-strong)] space-y-2.5">
                          <Award className="w-6 h-6 text-[var(--fc-ink-muted)]" />
                          <p className="text-sm font-medium text-[var(--fc-ink)]">No opted-in standings yet</p>
                          <p className="text-xs text-[var(--fc-ink-muted)] max-w-xs leading-relaxed">
                            Rankings are strictly optional. Opt in to appear (named or anonymous) based on verified activity and consistency.
                          </p>
                          {!profile?.leaderboardOptIn && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleLeaderboardOptIn(true)}
                              className="mt-1 px-3.5 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                            >
                              Opt In to Pod Standings
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-2.5 flex-1">
                          {podRankedRows.slice(0, 5).map((row, idx) => {
                            const isMe = row.entry.userId === user.uid;
                            const checkIns = memberCheckInCounts[row.entry.userId] ?? 0;
                            return (
                              <div
                                key={row.entry.userId}
                                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border transition-colors ${
                                  isMe
                                    ? 'bg-[var(--fc-surface-tint)] border-[var(--fc-border-strong)]'
                                    : 'bg-[var(--fc-surface-elevated)] border-[var(--fc-border)]'
                                }`}
                              >
                                <span
                                  className={`w-8 h-7 rounded-md flex items-center justify-center text-xs font-mono font-semibold tabular-nums shrink-0 ${getRankBadgeClass(row.rank)}`}
                                >
                                  #{row.rank}
                                </span>
                                <span
                                  className={`w-9 h-9 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 ${getAvatarToneClass(idx)}`}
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
                                  <p className="text-xs text-[var(--fc-ink-muted)] tabular-nums truncate">
                                    {row.entry.scoreBreakdown.consistentParticipation} consistency
                                    {' · '}
                                    {row.entry.scoreBreakdown.collaborativeContributions} collab
                                    {checkIns > 0 ? ` · ${checkIns} check-ins` : ''}
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <p className="font-mono text-lg font-semibold tabular-nums text-[var(--fc-ink)] leading-none">
                                    {row.entry.totalPoints}
                                  </p>
                                  <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5">pts</p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      <p className="text-[11px] text-[var(--fc-ink-muted)] mt-4 pt-3 border-t border-[var(--fc-border)]">
                        Motivational standing only · Never grants competency mastery or exposes grades.
                      </p>
                    </section>

                    {/* Right: Pod Weekly Goals Interactive Checklist */}
                    <section
                      className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 flex flex-col"
                      style={{ boxShadow: 'var(--fc-shadow-card)' }}
                    >
                      <div className="flex items-center justify-between gap-3 mb-4">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--fc-ink-muted)] flex items-center gap-2">
                          <Target className="w-4 h-4 text-[var(--fc-accent-text)]" />
                          Pod Weekly Goals
                        </h4>
                        <button
                          type="button"
                          onClick={() => openComposerForKind('goal')}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Goal
                        </button>
                      </div>

                      {goalStats.totalGoals > 0 && (
                        <div className="mb-4">
                          <div className="flex items-center justify-between text-xs text-[var(--fc-ink-muted)] mb-1.5 tabular-nums">
                            <span>Your check-ins</span>
                            <span className="font-medium text-[var(--fc-ink)]">
                              {goalStats.myCompletedGoals} of {goalStats.totalGoals} ({goalStats.completionPercent}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[var(--fc-surface-muted)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[var(--fc-forest-ink)] transition-all duration-300"
                              style={{ width: `${goalStats.completionPercent}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {goalActivities.length === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-4 rounded-lg bg-[var(--fc-surface-muted)]/60 border border-dashed border-[var(--fc-border-strong)] space-y-2.5">
                          <CheckCircle2 className="w-6 h-6 text-[var(--fc-ink-muted)]" />
                          <p className="text-sm font-medium text-[var(--fc-ink)]">No shared goals posted yet</p>
                          <p className="text-xs text-[var(--fc-ink-muted)] max-w-xs leading-relaxed">
                            Set a weekly target or study challenge so pod members can check in together and stay accountable.
                          </p>
                          <button
                            type="button"
                            onClick={() => openComposerForKind('goal')}
                            className="mt-1 inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Create First Pod Goal
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2 flex-1">
                          {goalActivities.slice(0, 6).map((goal) => {
                            const compCount = completions.filter((c) => c.activityId === goal.id).length;
                            const isDone = goalStats.myCompletedActivityIds.has(goal.id);
                            return (
                              <button
                                key={goal.id}
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleChallenge(goal, isDone)}
                                className={`w-full text-left flex items-start gap-3 px-3 py-2.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-60 ${
                                  isDone
                                    ? 'bg-[var(--fc-forest-bg)]/50 border-[var(--fc-forest-border)]'
                                    : 'bg-[var(--fc-surface-elevated)] border-[var(--fc-border)] hover:bg-[var(--fc-surface-muted)]'
                                }`}
                              >
                                <span
                                  className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center shrink-0 border transition-colors ${
                                    isDone
                                      ? 'bg-[var(--fc-forest-ink)] border-[var(--fc-forest-ink)] text-[var(--fc-surface)]'
                                      : 'border-[var(--fc-border-strong)] bg-[var(--fc-surface)]'
                                  }`}
                                >
                                  {isDone && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p
                                    className={`text-sm font-medium leading-snug ${
                                      isDone
                                        ? 'line-through text-[var(--fc-ink-muted)]'
                                        : 'text-[var(--fc-ink)]'
                                    }`}
                                  >
                                    {goal.title}
                                  </p>
                                  <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5 tabular-nums">
                                    {POD_ACTIVITY_KIND_LABELS[goal.kind]}
                                    {' · '}
                                    {compCount} {compCount === 1 ? 'check-in' : 'check-ins'}
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {goalActivities.length > 6 && (
                        <button
                          type="button"
                          onClick={() => {
                            setActivityFilter('goal');
                            setSubTab('activities');
                          }}
                          className="mt-3 pt-3 border-t border-[var(--fc-border)] text-xs font-medium text-[var(--fc-accent-text)] hover:underline text-left cursor-pointer"
                        >
                          View all {goalActivities.length} goals &amp; challenges →
                        </button>
                      )}
                    </section>
                  </div>

                  {/* SECONDARY TWO-COLUMN ROW (Sessions + Pinned/Recent Discussions) */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
                    {/* Upcoming Study Sessions */}
                    <section
                      className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 flex flex-col"
                      style={{ boxShadow: 'var(--fc-shadow-card)' }}
                    >
                      <div className="flex items-center justify-between gap-3 mb-4">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--fc-ink-muted)] flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-[var(--fc-accent-text)]" />
                          Study Sessions
                        </h4>
                        <button
                          type="button"
                          onClick={() => openComposerForKind('session')}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Schedule Session
                        </button>
                      </div>

                      {sessionActivities.length === 0 ? (
                        <p className="text-xs text-[var(--fc-ink-muted)] py-4 leading-relaxed">
                          No study sessions scheduled yet. Organise a focused peer review block with a meeting link and downloadable calendar invite.
                        </p>
                      ) : (
                        <div className="divide-y divide-[var(--fc-border)]">
                          {sessionActivities.slice(0, 3).map((sess) => (
                            <div key={sess.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-sm font-medium text-[var(--fc-ink)] truncate">{sess.title}</p>
                                  <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5 tabular-nums">
                                    {formatScheduledLabel(sess.scheduledAt)} · {sess.durationMinutes ?? 60} min · {sess.authorName}
                                  </p>
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-xs">
                                {sess.resourceUrl && isSafeHttpUrl(sess.resourceUrl) && (
                                  <a
                                    href={sess.resourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-medium text-[var(--fc-accent-text)] hover:underline"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    Join Link
                                  </a>
                                )}
                                {sess.scheduledAt && (
                                  <button
                                    type="button"
                                    onClick={() => downloadIcs(sess)}
                                    className="inline-flex items-center gap-1 font-medium text-[var(--fc-ink-secondary)] hover:text-[var(--fc-ink)] cursor-pointer"
                                  >
                                    <Calendar className="w-3 h-3" />
                                    Export .ics
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Pinned & Recent Discussions / Resources */}
                    <section
                      className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 flex flex-col"
                      style={{ boxShadow: 'var(--fc-shadow-card)' }}
                    >
                      <div className="flex items-center justify-between gap-3 mb-4">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--fc-ink-muted)] flex items-center gap-2">
                          <BookOpen className="w-4 h-4 text-[var(--fc-accent-text)]" />
                          Recent Discussions &amp; Resources
                        </h4>
                        <button
                          type="button"
                          onClick={() => {
                            setActivityFilter('all');
                            setSubTab('activities');
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                        >
                          Open Feed
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>

                      {pinnedAndRecentPosts.length === 0 ? (
                        <p className="text-xs text-[var(--fc-ink-muted)] py-4 leading-relaxed">
                          No discussions or learning resources shared yet. Post notes, questions, or curated reading links for your pod.
                        </p>
                      ) : (
                        <div className="divide-y divide-[var(--fc-border)]">
                          {pinnedAndRecentPosts.slice(0, 3).map((post) => (
                            <div key={post.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                              <p className="text-[11px] font-medium text-[var(--fc-accent-text)]">
                                {post.isPinned ? 'Pinned · ' : ''}
                                {POD_ACTIVITY_KIND_LABELS[post.kind]}
                              </p>
                              <p className="text-sm font-medium text-[var(--fc-ink)] truncate">{post.title}</p>
                              <p className="text-xs text-[var(--fc-ink-muted)] line-clamp-1">{post.body}</p>
                              <p className="text-[11px] text-[var(--fc-ink-muted)]">
                                {post.authorName} · {formatDateTime(post.createdAt)}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>

                  {/* POD MEMBERS & CONTROLS */}
                  <section
                    className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 sm:p-6 space-y-4"
                    style={{ boxShadow: 'var(--fc-shadow-card)' }}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--fc-ink-muted)]">
                          Pod Members ({activeMembers.length})
                        </h4>
                        <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                          Emails, phone numbers, CGPA, risk scores, and coaching notes are never visible to pod peers.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setReassignPodId(reassignPodId === selectedPod.id ? null : selectedPod.id)}
                          className="px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                        >
                          Request Reassignment
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const idx = activeIndices.find((i) => i.podId === selectedPod.id);
                            if (idx) void handleLeavePod(idx, 'left');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--fc-danger-border)] text-[var(--fc-danger-ink)] hover:bg-[var(--fc-danger-bg)] cursor-pointer"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Leave Pod
                        </button>
                      </div>
                    </div>

                    {reassignPodId === selectedPod.id && (
                      <div className="bg-[var(--fc-surface-muted)] border border-[var(--fc-border)] rounded-lg p-4 space-y-3">
                        <p className="text-xs font-medium text-[var(--fc-ink)]">
                          Request reassignment to a different Study Pod
                        </p>
                        <textarea
                          rows={2}
                          value={reassignNote}
                          onChange={(e) => setReassignNote(e.target.value)}
                          placeholder="Optional note (e.g. schedule preference, course focus)…"
                          className={INPUT_SM_CLS}
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              const idx = activeIndices.find((i) => i.podId === selectedPod.id);
                              if (idx) void handleLeavePod(idx, 'reassignment_requested');
                            }}
                            className="px-3 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] cursor-pointer"
                          >
                            Submit Reassignment Request
                          </button>
                          <button
                            type="button"
                            onClick={() => setReassignPodId(null)}
                            className="px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] text-[var(--fc-ink-secondary)] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {activeMembers.map((m, idx) => {
                        const memberChecks = memberCheckInCounts[m.userId] ?? 0;
                        return (
                          <div
                            key={m.userId}
                            className="flex items-center gap-3 px-3 py-2.5 rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface-elevated)]"
                          >
                            <span
                              className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 ${getAvatarToneClass(idx)}`}
                            >
                              {getInitials(m.displayName)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium text-[var(--fc-ink)] truncate">
                                {m.displayName}
                                {m.userId === user.uid && (
                                  <span className="ml-1.5 text-xs font-normal text-[var(--fc-ink-muted)]">(You)</span>
                                )}
                              </p>
                              <p className="text-xs text-[var(--fc-ink-muted)] capitalize tabular-nums">
                                {m.roleInPod}
                                {memberChecks > 0 ? ` · ${memberChecks} check-ins` : ''}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* Honest Future Enhancements Note (No Fake AI Buttons) */}
                  <div className="rounded-lg border border-dashed border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)]/50 px-4 py-3 text-xs text-[var(--fc-ink-muted)] leading-relaxed">
                    <span className="font-medium text-[var(--fc-ink-secondary)]">Roadmap note:</span>{' '}
                    Threaded inline replies, direct file attachments, real-time mention notifications, and AI-assisted study tools (discussion summaries, practice questions, revision plans) are planned for a future phase and are not yet enabled in Study Pods.
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DISCUSSIONS & RESOURCES */}
      {subTab === 'activities' && (
        <div className="space-y-5">
          {!selectedPodId ? (
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-10 text-center text-sm text-[var(--fc-ink-muted)]">
              Join or accept a Study Pod in <strong>My Study Pod</strong> to share discussions, goals, challenges, study sessions, and resources.
            </div>
          ) : (
            <>
              {activeIndices.length > 1 && (
                <div className="flex items-center gap-2">
                  <label className="text-xs text-[var(--fc-ink-muted)]">Active Pod:</label>
                  <select
                    value={selectedPodId}
                    onChange={(e) => setSelectedPodId(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                  >
                    {activeIndices.map((i) => (
                      <option key={i.podId} value={i.podId}>{i.podName}</option>
                    ))}
                  </select>
                </div>
              )}

              {/* Activity Composer */}
              <form
                onSubmit={handleCreateActivity}
                className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 space-y-4"
                style={{ boxShadow: 'var(--fc-shadow-card)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[var(--fc-ink)]">
                    Post to {selectedPod?.name}
                  </h3>
                  <select
                    value={actForm.kind}
                    onChange={(e) => setActForm({ ...actForm, kind: e.target.value as PodActivityKind })}
                    className="px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                  >
                    {Object.entries(POD_ACTIVITY_KIND_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>{label}</option>
                    ))}
                  </select>
                </div>
                <input
                  ref={composerTitleRef}
                  required
                  value={actForm.title}
                  onChange={(e) => setActForm({ ...actForm, title: e.target.value })}
                  placeholder="Short title…"
                  className={INPUT_CLS}
                />
                <textarea
                  required
                  rows={3}
                  value={actForm.body}
                  onChange={(e) => setActForm({ ...actForm, body: e.target.value })}
                  placeholder="Share discussion notes, a weekly study goal, accountability check-in, curated resource, or study challenge…"
                  className={INPUT_CLS}
                />
                <div className="grid sm:grid-cols-2 gap-3">
                  {(actForm.kind === 'resource' || actForm.kind === 'session') && (
                    <input
                      value={actForm.resourceUrl}
                      onChange={(e) => setActForm({ ...actForm, resourceUrl: e.target.value })}
                      placeholder="https:// resource or meeting link (optional)"
                      className={INPUT_SM_CLS}
                    />
                  )}
                  {actForm.kind === 'session' && (
                    <div className="flex gap-2">
                      <input
                        type="datetime-local"
                        value={actForm.scheduledAt}
                        onChange={(e) => setActForm({ ...actForm, scheduledAt: e.target.value })}
                        className={`flex-1 ${INPUT_SM_CLS}`}
                      />
                      <input
                        type="number"
                        min={15}
                        max={240}
                        value={actForm.durationMinutes}
                        onChange={(e) => setActForm({ ...actForm, durationMinutes: e.target.value })}
                        className="w-20 px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                        placeholder="min"
                      />
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-[var(--fc-ink-muted)]">
                    Pod activities support peer learning and never automatically grant academic mastery.
                  </span>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                  >
                    Post Activity
                  </button>
                </div>
              </form>

              {/* Category Filter & Search */}
              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-4 space-y-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-[var(--fc-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={activitySearch}
                    onChange={(e) => setActivitySearch(e.target.value)}
                    placeholder="Search discussions, goals, resources, or authors…"
                    className="w-full pl-9 pr-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] placeholder:text-[var(--fc-ink-muted)]"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActivityFilter('all')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
                      activityFilter === 'all'
                        ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] border-[var(--fc-accent)]'
                        : 'bg-[var(--fc-surface)] border-[var(--fc-border)] text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
                    }`}
                  >
                    All ({activityKindCounts.all ?? 0})
                  </button>
                  {(Object.entries(POD_ACTIVITY_KIND_LABELS) as Array<[PodActivityKind, string]>).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setActivityFilter(k)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
                        activityFilter === k
                          ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] border-[var(--fc-accent)]'
                          : 'bg-[var(--fc-surface)] border-[var(--fc-border)] text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
                      }`}
                    >
                      {label} ({activityKindCounts[k] ?? 0})
                    </button>
                  ))}
                </div>
              </div>

              {/* Activity Feed */}
              <div className="space-y-3">
                {filteredActivities.length === 0 ? (
                  <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-8 text-center text-sm text-[var(--fc-ink-muted)]">
                    {visibleActivities.length === 0
                      ? 'No pod activities yet. Start a discussion, share a study goal, or propose a shared challenge.'
                      : 'No posts match your current search or category filter.'}
                  </div>
                ) : (
                  filteredActivities.map((act, idx) => {
                    const challengeComps = completions.filter((c) => c.activityId === act.id);
                    const iCompleted = challengeComps.some((c) => c.userId === user.uid);
                    return (
                      <article
                        key={act.id}
                        className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 space-y-3"
                        style={{ boxShadow: 'var(--fc-shadow-card)' }}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            <span
                              className={`w-9 h-9 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 mt-0.5 ${getAvatarToneClass(idx)}`}
                            >
                              {getInitials(act.authorName)}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-[var(--fc-accent-text)]">
                                {act.isPinned ? 'Pinned · ' : ''}
                                {POD_ACTIVITY_KIND_LABELS[act.kind]}
                              </p>
                              <h4 className="text-sm font-semibold text-[var(--fc-ink)] mt-0.5">{act.title}</h4>
                              <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                                {act.authorName} · {formatDateTime(act.createdAt)}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {isPodLeader && (
                              <button
                                type="button"
                                title={act.isPinned ? 'Unpin' : 'Pin'}
                                onClick={() =>
                                  void updatePodActivityModeration({
                                    podId: act.podId,
                                    activityId: act.id,
                                    isPinned: !act.isPinned,
                                  }).then(() => loadSelectedPodData(selectedPodId))
                                }
                                className="p-1.5 text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] cursor-pointer"
                              >
                                <Pin className={`w-3.5 h-3.5 ${act.isPinned ? 'text-[var(--fc-gold-ink)]' : ''}`} />
                              </button>
                            )}
                            <button
                              type="button"
                              title="Report activity"
                              onClick={() => setReportingActivity(act)}
                              className="p-1.5 text-[var(--fc-ink-muted)] hover:text-[var(--fc-danger-ink)] cursor-pointer"
                            >
                              <Flag className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <p className="text-sm text-[var(--fc-ink-secondary)] whitespace-pre-line leading-relaxed">
                          {act.body}
                        </p>

                        {act.resourceUrl && isSafeHttpUrl(act.resourceUrl) && (
                          <a
                            href={act.resourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--fc-accent-text)] hover:underline"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Open shared resource / link
                          </a>
                        )}

                        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[var(--fc-border)]">
                          {act.kind === 'session' && act.scheduledAt && (
                            <button
                              type="button"
                              onClick={() => downloadIcs(act)}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                            >
                              <Calendar className="w-3.5 h-3.5" />
                              Export .ics ({formatScheduledLabel(act.scheduledAt)})
                            </button>
                          )}

                          {(act.kind === 'challenge' || act.kind === 'goal') && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleChallenge(act, iCompleted)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
                                iCompleted
                                  ? 'bg-[var(--fc-forest-bg)] border-[var(--fc-forest-border)] text-[var(--fc-forest-ink)]'
                                  : 'bg-[var(--fc-surface)] border-[var(--fc-border-strong)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)]'
                              }`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {iCompleted ? 'Checked in' : 'Mark check-in'} ({challengeComps.length})
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* Report Modal */}
          {reportingActivity && (
            <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
              <form
                onSubmit={handleSubmitReport}
                className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl max-w-md w-full p-6 space-y-4"
                style={{ boxShadow: 'var(--fc-shadow-overlay)' }}
              >
                <h3 className="text-base font-semibold text-[var(--fc-ink)]">Report Study Pod Activity</h3>
                <p className="text-xs text-[var(--fc-ink-muted)]">
                  Reporting &ldquo;{reportingActivity.title}&rdquo;. Reports are reviewed privately by platform moderators.
                </p>
                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value as PodReportReason)}
                  className={INPUT_CLS}
                >
                  {Object.entries(POD_REPORT_REASON_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                  placeholder="Briefly describe the concern…"
                  className={INPUT_CLS}
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setReportingActivity(null)}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] text-[var(--fc-ink-secondary)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-burgundy)] text-white hover:opacity-90 cursor-pointer"
                  >
                    Submit Report
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DISCOVER PODS */}
      {subTab === 'discover' && (
        <div className="space-y-4">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[var(--fc-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={discoverFilter}
                onChange={(e) => setDiscoverFilter(e.target.value)}
                placeholder="Filter by institution, faculty, department, course, level, or interest…"
                className="w-full pl-9 pr-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] placeholder:text-[var(--fc-ink-muted)]"
              />
            </div>
            <span className="text-xs text-[var(--fc-ink-muted)] whitespace-nowrap tabular-nums">
              {filteredDiscoverPods.length} pod(s) available
            </span>
          </div>

          {filteredDiscoverPods.length === 0 ? (
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-10 text-center text-sm text-[var(--fc-ink-muted)]">
              No matching open pods found right now. Click <strong>Find My Best Pod</strong> above to create a right-sized pod for your academic group.
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {filteredDiscoverPods.map(({ pod, eval: ev }) => {
                const capacityPct = Math.min(100, Math.round((pod.activeMemberCount / Math.max(1, pod.maxCapacity)) * 100));
                return (
                  <div
                    key={pod.id}
                    className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 flex flex-col justify-between gap-4"
                    style={{ boxShadow: 'var(--fc-shadow-card)' }}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[var(--fc-ink)]">{pod.name}</h3>
                        <span className="text-xs font-mono font-semibold tabular-nums text-[var(--fc-accent-text)] whitespace-nowrap">
                          {ev.score}% match
                        </span>
                      </div>
                      <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed">{pod.description}</p>
                      <p className="text-xs text-[var(--fc-ink-muted)]">
                        {pod.institution || 'Open'}
                        {pod.department ? ` · ${pod.department}` : ''}
                        {pod.academicLevel ? ` · ${pod.academicLevel}` : ''}
                      </p>
                      <p className="text-xs text-[var(--fc-ink-muted)]">{ev.reasons.join(' · ')}</p>
                    </div>
                    <div className="space-y-2.5 pt-3 border-t border-[var(--fc-border)]">
                      <div className="h-1.5 w-full rounded-full bg-[var(--fc-surface-muted)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--fc-accent)]"
                          style={{ width: `${capacityPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                          {pod.activeMemberCount}/{pod.maxCapacity} members
                        </span>
                        <button
                          type="button"
                          disabled={busy || !ev.eligible}
                          onClick={() => void handleJoinOrAccept(pod)}
                          className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-40 cursor-pointer"
                        >
                          {pod.activeMemberCount >= pod.maxCapacity ? 'Full' : 'Join Pod'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: POD STANDINGS / ACADEMIC LEADERBOARDS */}
      {subTab === 'leaderboard' && (
        <div className="space-y-5">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Pod &amp; Academic Standings</h3>
                <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5 max-w-2xl leading-relaxed">
                  Community motivation only — rankings never award or remove Demonstrated mastery, and never expose risk scores, wellbeing reports, coaching notes, or raw exam scores.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowFormula((v) => !v)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] text-[var(--fc-ink)] bg-[var(--fc-surface)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  How Scoring Works
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRefreshLeaderboard()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh My Standing
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--fc-border)]">
              <div className="inline-flex rounded-md border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] p-0.5 gap-0.5">
                {(
                  [
                    { id: 'pod', label: 'Study Pod' },
                    { id: 'cohort', label: 'Cohort' },
                    { id: 'department', label: 'Course / Department' },
                  ] as Array<{ id: LeaderboardScope; label: string }>
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setLbScope(s.id)}
                    className={`px-3 py-1 text-xs font-medium rounded cursor-pointer transition-colors ${
                      lbScope === s.id
                        ? 'bg-[var(--fc-surface)] text-[var(--fc-ink)]'
                        : 'text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 text-[var(--fc-ink)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(profile?.leaderboardOptIn)}
                    disabled={busy}
                    onChange={(e) => void handleToggleLeaderboardOptIn(e.target.checked)}
                  />
                  Show me on leaderboard
                </label>
                {profile?.leaderboardOptIn && (
                  <select
                    value={profile.leaderboardDisplayMode}
                    disabled={busy}
                    onChange={(e) =>
                      void handleToggleLeaderboardOptIn(
                        true,
                        e.target.value as CommunityProfile['leaderboardDisplayMode'],
                      )
                    }
                    className="px-2 py-1 border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] text-[var(--fc-ink)] text-xs"
                  >
                    <option value="anonymous">Anonymous ({buildAnonymousAlias(user.uid)})</option>
                    <option value="named">Named ({profile.displayName})</option>
                  </select>
                )}
              </div>
            </div>
          </div>

          {showFormula && (
            <div className="bg-[var(--fc-surface-muted)] border border-[var(--fc-border)] rounded-xl p-5 space-y-2 text-xs text-[var(--fc-ink-secondary)]">
              <p className="font-semibold text-[var(--fc-ink)]">
                Transparent Scoring Formula ({config.formulaVersion})
              </p>
              <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 list-disc list-inside">
                <li>Verified demonstrated competencies: <strong>{config.leaderboardWeights.competencyAchievements} pts</strong> each (unique)</li>
                <li>Mastery progression (Developing): <strong>{config.leaderboardWeights.masteryProgression} pts</strong> each (unique)</li>
                <li>Consistent study days: <strong>{config.leaderboardWeights.consistentParticipation} pts</strong> / distinct day (max 30 days)</li>
                <li>Completed activities: <strong>{config.leaderboardWeights.completedActivities} pts</strong> each (deduplicated, cap {config.maxDailyActivityCount}/day)</li>
                <li>Academic improvement trend: <strong>{config.leaderboardWeights.academicImprovement} pts</strong> / improving course (max 5)</li>
                <li>Collaborative pod contributions: <strong>{config.leaderboardWeights.collaborativeContributions} pts</strong> each (cap {config.maxWeeklyCollaborativeCount}/week)</li>
              </ul>
              <p className="text-[var(--fc-ink-muted)] pt-1">
                Strictly excluded: confidential risk scores, wellbeing reports, private coaching notes, CGPA, and raw exam scores.
              </p>
            </div>
          )}

          {/* Standings Table */}
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl overflow-hidden">
            {!leaderboardFilterValue ? (
              <div className="p-8 text-center text-sm text-[var(--fc-ink-muted)]">
                {lbScope === 'pod'
                  ? 'Join a Study Pod to view your Study Pod standings.'
                  : lbScope === 'cohort'
                    ? 'You are not enrolled in a cohort yet.'
                    : 'Add your department or course of study in Preferences & Privacy to view this scope.'}
              </div>
            ) : rankedRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-[var(--fc-ink-muted)]">
                No opted-in students appear in this scope yet. Opt in and click <strong>Refresh My Standing</strong> to participate.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--fc-surface-muted)] border-b border-[var(--fc-border)] text-[var(--fc-ink-muted)]">
                    <tr>
                      <th className="py-3 px-4 font-medium">Rank</th>
                      <th className="py-3 px-4 font-medium">Learner</th>
                      <th className="py-3 px-4 font-medium text-right">Competency</th>
                      <th className="py-3 px-4 font-medium text-right">Consistency</th>
                      <th className="py-3 px-4 font-medium text-right">Activities</th>
                      <th className="py-3 px-4 font-medium text-right">Collaboration</th>
                      <th className="py-3 px-4 font-medium text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--fc-border)]">
                    {rankedRows.map((row, idx) => (
                      <tr
                        key={row.entry.userId}
                        className={
                          row.entry.userId === user.uid
                            ? 'bg-[var(--fc-surface-tint)]'
                            : 'hover:bg-[var(--fc-surface-muted)]'
                        }
                      >
                        <td className="py-3 px-4 font-mono font-semibold text-[var(--fc-ink)] tabular-nums">
                          #{row.rank}
                        </td>
                        <td className="py-3 px-4 font-medium text-[var(--fc-ink)]">
                          <span className="inline-flex items-center gap-2.5">
                            <span
                              className={`w-7 h-7 rounded-md inline-flex items-center justify-center text-[11px] font-semibold shrink-0 ${getAvatarToneClass(idx)}`}
                            >
                              {getInitials(row.displayLabel)}
                            </span>
                            <span>
                              {row.displayLabel}
                              {row.entry.userId === user.uid && (
                                <span className="ml-1.5 text-[var(--fc-accent-text)]">(You)</span>
                              )}
                            </span>
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--fc-ink-secondary)]">
                          {row.entry.scoreBreakdown.competencyAchievements + row.entry.scoreBreakdown.masteryProgression}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--fc-ink-secondary)]">
                          {row.entry.scoreBreakdown.consistentParticipation}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--fc-ink-secondary)]">
                          {row.entry.scoreBreakdown.completedActivities}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--fc-ink-secondary)]">
                          {row.entry.scoreBreakdown.collaborativeContributions}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-[var(--fc-accent-text)] tabular-nums">
                          {row.entry.totalPoints}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
