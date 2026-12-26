import { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, MessageSquare, Plus, Radio, Users, X } from 'lucide-react';
import { FirstClassLiveRoom } from '../live/FirstClassLiveRoom.tsx';
import { LiveAttendanceLedgerPanel } from '../live/LiveAttendanceLedgerPanel.tsx';
import { LiveSessionInteractionDrawer } from '../student/LiveSessionInteractionDrawer.tsx';
import {
  fetchLiveInfrastructureStatus,
  type LiveInfrastructureStatus,
} from '../../services/liveRoomService.ts';
import {
  ATTENDANCE_STATUSES,
  COMMITMENT_STATUS_LABELS,
  getDefaultRecordingPolicy,
  isSafeMeetingLink,
  liveSessionInputSchema,
  studyPodInputSchema,
  summarizeAttendance,
  validateRecordingPolicy,
  followUpInputSchema,
} from '../../domain/livePodsEngine.ts';
import {
  listCohortMemberships,
  listDeliveredWeeksForCohort,
} from '../../services/firestoreService.ts';
import {
  addSessionFollowUp,
  assignUserToPod,
  createLiveSession,
  createStudyPodWithLeader,
  listAttendanceForSession,
  listLiveSessionsForCohort,
  listPodCommitments,
  listPodMembers,
  listSessionFollowUps,
  listStudyPodsForCohort,
  recordAttendance,
  updateLiveSessionStatus,
} from '../../services/livePodsService.ts';
import {
  ATTENDANCE_STATUS_LABELS,
  RECORDING_POLICY_LABELS,
  SESSION_TYPE_LABELS,
  SessionType,
  type AttendanceRecord,
  type AttendanceStatus,
  type Cohort,
  type CohortMembership,
  type DeliveredWeek,
  type LiveSession,
  type PodCommitment,
  type PodMembership,
  type RecordingPolicy,
  type SessionFollowUp,
  type StudyPod,
  type UserProfile,
} from '../../types/domain.ts';

interface AdminLivePodsPanelProps {
  actor: UserProfile;
  cohorts: Cohort[];
  users: UserProfile[];
}

export function AdminLivePodsPanel({ actor, cohorts, users }: AdminLivePodsPanelProps) {
  const [subTab, setSubTab] = useState<'sessions' | 'attendance' | 'pods'>('sessions');
  const [selectedCohortId, setSelectedCohortId] = useState(cohorts[0]?.id ?? '');
  const [weeks, setWeeks] = useState<DeliveredWeek[]>([]);
  const [memberships, setMemberships] = useState<CohortMembership[]>([]);
  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [followUps, setFollowUps] = useState<SessionFollowUp[]>([]);
  const [pods, setPods] = useState<StudyPod[]>([]);
  const [selectedPodId, setSelectedPodId] = useState('');
  const [podMembers, setPodMembers] = useState<PodMembership[]>([]);
  const [commitments, setCommitments] = useState<PodCommitment[]>([]);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Live session scheduling form
  const [sessionForm, setSessionForm] = useState({
    weekId: '',
    moduleId: '',
    topic: '',
    sessionType: SessionType.COHORT_SESSION as SessionType,
    title: '',
    description: '',
    objectives: '',
    facilitatorId: actor.uid,
    scheduledAt: '2027-01-15T16:00',
    durationMinutes: 60,
    materialsUrl: '',
    meetingUrl: '',
    recordingUrl: '',
    venue: '',
    prepNotes: '',
    allowParticipantMic: true,
    allowParticipantScreenShare: false,
    recordingPolicy: getDefaultRecordingPolicy(SessionType.COHORT_SESSION),
    recordingConsentRequired: true,
    isPublished: true,
  });
  const [openModerationSessionId, setOpenModerationSessionId] = useState<string | null>(null);
  const [hostingSession, setHostingSession] = useState<LiveSession | null>(null);
  const [liveStatus, setLiveStatus] = useState<LiveInfrastructureStatus | null>(null);

  useEffect(() => {
    void fetchLiveInfrastructureStatus()
      .then(setLiveStatus)
      .catch(() => setLiveStatus(null));
  }, []);

  // Attendance draft notes
  const [attNotes, setAttNotes] = useState<Record<string, string>>({});
  const [followUpText, setFollowUpText] = useState('');

  // Pod form & member assignment
  const [podForm, setPodForm] = useState({
    name: '',
    description: '',
    leaderUserId: '',
    meetingSchedule: '',
  });
  const [assignUserId, setAssignUserId] = useState('');
  const [assignRole, setAssignRole] = useState<'member' | 'leader'>('member');

  useEffect(() => {
    if (!selectedCohortId && cohorts.length > 0) {
      setSelectedCohortId(cohorts[0].id);
    }
  }, [cohorts, selectedCohortId]);

  const loadCohortData = useCallback(async () => {
    if (!selectedCohortId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [dwks, mems, sess, pds] = await Promise.all([
        listDeliveredWeeksForCohort(selectedCohortId, true),
        listCohortMemberships(selectedCohortId),
        listLiveSessionsForCohort(selectedCohortId, true),
        listStudyPodsForCohort(selectedCohortId),
      ]);
      setWeeks(dwks);
      setMemberships(mems);
      setSessions(sess);
      setPods(pds);

      setSessionForm((prev) => ({
        ...prev,
        weekId: dwks.some((w) => w.weekId === prev.weekId) ? prev.weekId : dwks[0]?.weekId ?? '',
      }));
      setSelectedSessionId((prev) => (sess.some((s) => s.id === prev) ? prev : sess[0]?.id ?? ''));
      setSelectedPodId((prev) => (pds.some((p) => p.id === prev) ? prev : pds[0]?.id ?? ''));
    } catch (err) {
      console.error('Failed to load live sessions and pods:', err);
      setErrorMsg('Unable to load live sessions or Study Pods for this cohort.');
    } finally {
      setLoading(false);
    }
  }, [selectedCohortId]);

  useEffect(() => {
    void loadCohortData();
  }, [loadCohortData]);

  useEffect(() => {
    if (!selectedCohortId || !selectedSessionId) {
      setAttendance([]);
      setFollowUps([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [att, fups] = await Promise.all([
          listAttendanceForSession(selectedCohortId, selectedSessionId),
          listSessionFollowUps(selectedCohortId, selectedSessionId),
        ]);
        if (cancelled) return;
        setAttendance(att);
        setFollowUps(fups);
        setAttNotes((prev) => {
          const next = { ...prev };
          for (const rec of att) {
            if (next[rec.userId] === undefined) next[rec.userId] = rec.note ?? '';
          }
          return next;
        });
      } catch (err) {
        console.error('Failed to load session details:', err);
        if (!cancelled) setErrorMsg('Could not load attendance or follow-up notes for this session.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedCohortId, selectedSessionId]);

  useEffect(() => {
    if (!selectedCohortId || !selectedPodId) {
      setPodMembers([]);
      setCommitments([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [pmems, cmts] = await Promise.all([
          listPodMembers(selectedCohortId, selectedPodId),
          listPodCommitments(selectedCohortId, selectedPodId),
        ]);
        if (cancelled) return;
        setPodMembers(pmems);
        setCommitments(cmts);
      } catch (err) {
        console.error('Failed to load Study Pod details:', err);
        if (!cancelled) setErrorMsg('Could not load Study Pod roster or commitments.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedCohortId, selectedPodId]);

  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? null,
    [sessions, selectedSessionId],
  );
  const selectedPod = useMemo(
    () => pods.find((p) => p.id === selectedPodId) ?? null,
    [pods, selectedPodId],
  );
  const attendanceMap = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const r of attendance) map.set(r.userId, r);
    return map;
  }, [attendance]);
  const attendanceSummary = useMemo(() => summarizeAttendance(attendance), [attendance]);

  const handleSessionTypeChange = (nextType: SessionType) => {
    const defaultPolicy = getDefaultRecordingPolicy(nextType);
    setSessionForm((prev) => ({
      ...prev,
      sessionType: nextType,
      recordingPolicy: defaultPolicy,
      recordingConsentRequired: true,
    }));
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCohortId) return;
    const facilitator = users.find((u) => u.uid === sessionForm.facilitatorId) ?? actor;

    const policyCheck = validateRecordingPolicy(
      sessionForm.sessionType,
      sessionForm.recordingPolicy,
      sessionForm.recordingConsentRequired,
    );
    if (!policyCheck.valid) {
      setErrorMsg(policyCheck.reason ?? 'Invalid recording consent configuration.');
      return;
    }

    const parsed = liveSessionInputSchema.safeParse({
      weekId: sessionForm.weekId,
      moduleId: sessionForm.moduleId.trim() || undefined,
      topic: sessionForm.topic.trim() || undefined,
      sessionType: sessionForm.sessionType,
      title: sessionForm.title,
      description: sessionForm.description,
      objectives: sessionForm.objectives,
      facilitatorId: facilitator.uid,
      facilitatorName: facilitator.displayName,
      scheduledAt: sessionForm.scheduledAt,
      durationMinutes: Number(sessionForm.durationMinutes),
      materialsUrl: sessionForm.materialsUrl.trim() || undefined,
      meetingUrl: sessionForm.meetingUrl.trim(),
      recordingUrl: sessionForm.recordingUrl.trim(),
      venue: sessionForm.venue,
      prepNotes: sessionForm.prepNotes,
      allowParticipantMic: sessionForm.allowParticipantMic,
      allowParticipantScreenShare: sessionForm.allowParticipantScreenShare,
      recordingPolicy: sessionForm.recordingPolicy,
      recordingConsentRequired: sessionForm.recordingConsentRequired,
      isPublished: sessionForm.isPublished,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid session details.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const sid = await createLiveSession({
        cohortId: selectedCohortId,
        ...parsed.data,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      const updated = await listLiveSessionsForCohort(selectedCohortId, true);
      setSessions(updated);
      setSelectedSessionId(sid);
      setSessionForm((prev) => ({
        ...prev,
        moduleId: '',
        topic: '',
        title: '',
        description: '',
        objectives: '',
        materialsUrl: '',
        meetingUrl: '',
        recordingUrl: '',
        venue: '',
        prepNotes: '',
      }));
      setNoticeMsg(`Scheduled "${parsed.data.title}" (${SESSION_TYPE_LABELS[parsed.data.sessionType]}).`);
    } catch (err) {
      console.error('Failed to schedule session:', err);
      setErrorMsg('Failed to schedule live session. Check required fields and cohort status.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSessionPublish = async (sess: LiveSession) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateLiveSessionStatus({
        cohortId: sess.cohortId,
        sessionId: sess.id,
        isPublished: !sess.isPublished,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setSessions(await listLiveSessionsForCohort(selectedCohortId, true));
      setNoticeMsg(!sess.isPublished ? `Published "${sess.title}" to cohort members.` : `Unpublished "${sess.title}".`);
    } catch (err) {
      console.error('Failed to toggle session publish state:', err);
      setErrorMsg('Could not update session visibility.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateSessionStatus = async (sess: LiveSession, status: LiveSession['status']) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateLiveSessionStatus({
        cohortId: sess.cohortId,
        sessionId: sess.id,
        status,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setSessions(await listLiveSessionsForCohort(selectedCohortId, true));
      setNoticeMsg(`Marked "${sess.title}" as ${status}.`);
    } catch (err) {
      console.error('Failed to update session status:', err);
      setErrorMsg('Could not update session status.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkAttendance = async (member: CohortMembership, status: AttendanceStatus) => {
    if (!selectedSession) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await recordAttendance({
        cohortId: selectedCohortId,
        sessionId: selectedSession.id,
        userId: member.userId,
        displayName: member.displayName,
        status,
        note: attNotes[member.userId] ?? '',
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setAttendance(await listAttendanceForSession(selectedCohortId, selectedSession.id));
      setNoticeMsg(`Recorded ${member.displayName} as ${ATTENDANCE_STATUS_LABELS[status]} (attendance does not affect mastery).`);
    } catch (err) {
      console.error('Failed to record attendance:', err);
      setErrorMsg('Could not save attendance record.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSession) return;
    const parsed = followUpInputSchema.safeParse({ text: followUpText });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Enter a valid follow-up note.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await addSessionFollowUp({
        cohortId: selectedCohortId,
        sessionId: selectedSession.id,
        text: parsed.data.text,
        actorUid: actor.uid,
        actorName: actor.displayName,
      });
      setFollowUpText('');
      setFollowUps(await listSessionFollowUps(selectedCohortId, selectedSession.id));
      setNoticeMsg('Added session follow-up note.');
    } catch (err) {
      console.error('Failed to add follow-up:', err);
      setErrorMsg('Could not save follow-up note.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCohortId) return;
    const leaderUser =
      memberships.find((m) => m.userId === podForm.leaderUserId) ??
      null;
    const fallbackUser = users.find((u) => u.uid === podForm.leaderUserId) ?? null;
    const leaderName = leaderUser?.displayName ?? fallbackUser?.displayName ?? '';

    const parsed = studyPodInputSchema.safeParse({
      name: podForm.name,
      description: podForm.description,
      leaderUserId: podForm.leaderUserId,
      leaderDisplayName: leaderName,
      meetingSchedule: podForm.meetingSchedule,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Select a leader and enter a valid pod name.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const pid = await createStudyPodWithLeader({
        cohortId: selectedCohortId,
        ...parsed.data,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      const updated = await listStudyPodsForCohort(selectedCohortId);
      setPods(updated);
      setSelectedPodId(pid);
      setPodForm({ name: '', description: '', leaderUserId: '', meetingSchedule: '' });
      setNoticeMsg(`Created Study Pod "${parsed.data.name}" led by ${parsed.data.leaderDisplayName}.`);
    } catch (err) {
      console.error('Failed to create Study Pod:', err);
      setErrorMsg('Could not create Study Pod.');
    } finally {
      setBusy(false);
    }
  };

  const handleAssignPodMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPod || !assignUserId) return;
    const mem = memberships.find((m) => m.userId === assignUserId);
    const usr = users.find((u) => u.uid === assignUserId);
    const displayName = mem?.displayName ?? usr?.displayName ?? '';
    if (!displayName) return;

    setBusy(true);
    setErrorMsg(null);
    try {
      await assignUserToPod({
        cohortId: selectedCohortId,
        pod: selectedPod,
        userId: assignUserId,
        displayName,
        roleInPod: assignRole,
        status: 'active',
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setPodMembers(await listPodMembers(selectedCohortId, selectedPod.id));
      setAssignUserId('');
      setNoticeMsg(`Assigned ${displayName} to "${selectedPod.name}" as ${assignRole}.`);
    } catch (err) {
      console.error('Failed to assign pod member:', err);
      setErrorMsg('Could not assign member to Study Pod.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateMemberStatus = async (
    pm: PodMembership,
    status: PodMembership['status'],
    roleInPod: PodMembership['roleInPod'],
  ) => {
    if (!selectedPod) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await assignUserToPod({
        cohortId: selectedCohortId,
        pod: selectedPod,
        userId: pm.userId,
        displayName: pm.displayName,
        roleInPod,
        status,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setPodMembers(await listPodMembers(selectedCohortId, selectedPod.id));
      setNoticeMsg(`Updated ${pm.displayName} (${roleInPod} · ${status}).`);
    } catch (err) {
      console.error('Failed to update pod member:', err);
      setErrorMsg('Could not update member status.');
    } finally {
      setBusy(false);
    }
  };

  const activeMembers = memberships.filter((m) => m.status === 'active');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--fc-border)]">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[var(--fc-ink)]">Live &amp; Cohort Accountability Pods</h1>
          <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
            Schedule FIRST CLASS LIVE sessions, track attendance separately from mastery, and manage privacy-scoped Study Pods.
          </p>
        </div>
        {cohorts.length > 0 ? (
          <div>
            <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Active cohort</label>
            <select
              value={selectedCohortId}
              onChange={(e) => setSelectedCohortId(e.target.value)}
              className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
            >
              {cohorts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)] flex items-center justify-between gap-4" role="alert">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer" aria-label="Dismiss error">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-sm text-[var(--fc-forest-ink)] flex items-center justify-between gap-4">
          <span>{noticeMsg}</span>
          <button type="button" onClick={() => setNoticeMsg(null)} className="cursor-pointer" aria-label="Dismiss notice">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {cohorts.length === 0 ? (
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 text-center text-sm text-[var(--fc-ink-muted)]">
          Create a cohort first before scheduling live sessions or forming Study Pods.
        </div>
      ) : (
        <>
          {/* Sub-navigation */}
          <div className="inline-flex rounded-md border border-[var(--fc-border)] bg-[var(--fc-surface)] p-1 gap-1">
            {(
              [
                { id: 'sessions', label: 'Live Sessions' },
                { id: 'attendance', label: 'Attendance & Follow-Up' },
                { id: 'pods', label: 'Study Pods' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded cursor-pointer transition-colors whitespace-nowrap ${
                  subTab === item.id
                    ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]'
                    : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 space-y-3">
              <div className="h-5 w-48 bg-[var(--fc-surface-tint)] rounded animate-pulse" />
              <div className="h-24 w-full bg-[var(--fc-surface-muted)] rounded animate-pulse" />
            </div>
          ) : null}

          {/* SUB-TAB 1: LIVE SESSIONS */}
          {!loading && subTab === 'sessions' ? (
            <div className="grid xl:grid-cols-[1.1fr_1fr] gap-6 items-start">
              <form onSubmit={(e) => void handleCreateSession(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[var(--fc-ink)]">Schedule live session</h2>
                </div>

                {weeks.length === 0 ? (
                  <p className="text-xs text-[var(--fc-warn-ink)] bg-[var(--fc-warn-bg)] border border-[var(--fc-warn-border)] rounded p-3">
                    Publish at least one week to this cohort first so sessions can link to a delivered week ID.
                  </p>
                ) : null}

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Session type</label>
                    <select
                      value={sessionForm.sessionType}
                      onChange={(e) => handleSessionTypeChange(e.target.value as SessionType)}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      {Object.values(SessionType).map((t) => (
                        <option key={t} value={t}>
                          {SESSION_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Linked week</label>
                    <select
                      required
                      value={sessionForm.weekId}
                      onChange={(e) => setSessionForm({ ...sessionForm, weekId: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      <option value="">Select released week...</option>
                      {weeks.map((w) => (
                        <option key={w.weekId} value={w.weekId}>
                          Week {w.weekNumber}: {w.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                      Curriculum module (optional)
                    </label>
                    <select
                      value={sessionForm.moduleId}
                      onChange={(e) => setSessionForm({ ...sessionForm, moduleId: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      <option value="">All modules / Week overview</option>
                      <option value="mod_1">Module 1</option>
                      <option value="mod_2">Module 2</option>
                      <option value="mod_3">Module 3</option>
                      <option value="mod_4">Module 4</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                      Academic topic (optional)
                    </label>
                    <input
                      value={sessionForm.topic}
                      onChange={(e) => setSessionForm({ ...sessionForm, topic: e.target.value })}
                      placeholder="e.g. Data Structures & Recursion"
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Session title</label>
                  <input
                    required
                    value={sessionForm.title}
                    onChange={(e) => setSessionForm({ ...sessionForm, title: e.target.value })}
                    placeholder="Week 1 Academic Operating System Workshop"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>

                {liveStatus ? (
                  <div
                    className={`rounded-md border px-3 py-2 text-xs ${
                      liveStatus.configured
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    {liveStatus.configured
                      ? `LiveKit virtual classroom connected (${liveStatus.deploymentMode === 'livekit_cloud' ? 'LiveKit Cloud' : 'Self-hosted'}). Recording: ${liveStatus.recordingConfigured ? 'Ready' : 'Not yet provisioned'}.`
                      : `LiveKit server not configured yet (missing: ${liveStatus.missingEnvVars.join(', ')}). Scheduling works now; audio/video requires setting env vars per docs/LIVEKIT_DEPLOYMENT.md.`}
                  </div>
                ) : null}

                <div className="grid sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Date &amp; time (local)</label>
                    <input
                      type="datetime-local"
                      required
                      value={sessionForm.scheduledAt}
                      onChange={(e) => setSessionForm({ ...sessionForm, scheduledAt: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Duration (min)</label>
                    <input
                      type="number"
                      min={5}
                      max={600}
                      required
                      value={sessionForm.durationMinutes}
                      onChange={(e) => setSessionForm({ ...sessionForm, durationMinutes: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Facilitator</label>
                    <select
                      value={sessionForm.facilitatorId}
                      onChange={(e) => setSessionForm({ ...sessionForm, facilitatorId: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      {users.length === 0 ? (
                        <option value={actor.uid}>{actor.displayName}</option>
                      ) : (
                        users.map((u) => (
                          <option key={u.uid} value={u.uid}>
                            {u.displayName} ({u.primaryRole})
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Venue (optional)</label>
                    <input
                      value={sessionForm.venue}
                      onChange={(e) => setSessionForm({ ...sessionForm, venue: e.target.value })}
                      placeholder="Online / Room 204"
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                    Supporting materials link (optional https://)
                  </label>
                  <input
                    value={sessionForm.materialsUrl}
                    onChange={(e) => setSessionForm({ ...sessionForm, materialsUrl: e.target.value })}
                    placeholder="https://docs.example.org/slides"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                    Legacy external meeting link (optional fallback only)
                  </label>
                  <input
                    value={sessionForm.meetingUrl}
                    onChange={(e) => setSessionForm({ ...sessionForm, meetingUrl: e.target.value })}
                    placeholder="https://meet.example.org/session"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>

                <div className="flex flex-wrap gap-4 text-xs text-[var(--fc-ink)]">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sessionForm.allowParticipantMic}
                      onChange={(e) =>
                        setSessionForm({ ...sessionForm, allowParticipantMic: e.target.checked })
                      }
                    />
                    Allow student microphones by default
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sessionForm.allowParticipantScreenShare}
                      onChange={(e) =>
                        setSessionForm({ ...sessionForm, allowParticipantScreenShare: e.target.checked })
                      }
                    />
                    Allow student screen sharing by default
                  </label>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                    Optional external recording link (https:// — no new storage provider)
                  </label>
                  <input
                    value={sessionForm.recordingUrl}
                    onChange={(e) => setSessionForm({ ...sessionForm, recordingUrl: e.target.value })}
                    placeholder="https://drive.google.com/... or https://vimeo.com/..."
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Recording policy</label>
                    <select
                      value={sessionForm.recordingPolicy}
                      onChange={(e) =>
                        setSessionForm({ ...sessionForm, recordingPolicy: e.target.value as RecordingPolicy })
                      }
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      {(Object.keys(RECORDING_POLICY_LABELS) as RecordingPolicy[]).map((key) => (
                        <option key={key} value={key}>
                          {RECORDING_POLICY_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col justify-end gap-2 pb-1">
                    <label className="inline-flex items-center gap-2 text-xs text-[var(--fc-ink)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sessionForm.recordingConsentRequired}
                        onChange={(e) =>
                          setSessionForm({ ...sessionForm, recordingConsentRequired: e.target.checked })
                        }
                      />
                      Require explicit consent if recorded
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs text-[var(--fc-ink)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sessionForm.isPublished}
                        onChange={(e) => setSessionForm({ ...sessionForm, isPublished: e.target.checked })}
                      />
                      Visible to enrolled students immediately
                    </label>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Preparation notes (optional)</label>
                  <textarea
                    rows={2}
                    value={sessionForm.prepNotes}
                    onChange={(e) => setSessionForm({ ...sessionForm, prepNotes: e.target.value })}
                    placeholder="Bring your course syllabus and current deadline map."
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy || weeks.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Schedule session
                </button>
              </form>

              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-[var(--fc-border)] flex items-center justify-between">
                  <h2 className="text-base font-semibold text-[var(--fc-ink)]">Scheduled sessions</h2>
                  <span className="text-xs text-[var(--fc-ink-muted)] tabular-nums">{sessions.length} total</span>
                </div>
                {sessions.length === 0 ? (
                  <p className="p-6 text-sm text-[var(--fc-ink-muted)]">No live sessions scheduled for this cohort yet.</p>
                ) : (
                  <div className="divide-y divide-[var(--fc-border)]">
                    {sessions.map((s) => (
                      <div key={s.id} className="p-5 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="text-xs text-[var(--fc-ink-muted)] tabular-nums">
                              {SESSION_TYPE_LABELS[s.sessionType]} · {s.scheduledAt.replace('T', ' ')} · {s.durationMinutes} min
                            </p>
                            <p className="text-sm font-semibold text-[var(--fc-ink)] mt-0.5">{s.title}</p>
                          </div>
                          <span className="text-xs text-[var(--fc-ink-secondary)]">
                            {s.isPublished ? 'Published' : 'Draft'} · {s.status}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--fc-ink-muted)]">
                          Facilitator: {s.facilitatorName} · {RECORDING_POLICY_LABELS[s.recordingPolicy]}
                        </p>
                        {s.meetingUrl && isSafeMeetingLink(s.meetingUrl) ? (
                          <a
                            href={s.meetingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-block text-xs font-medium text-[var(--fc-accent-text)] hover:underline"
                          >
                            Open meeting link
                          </a>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {s.status !== 'completed' && s.status !== 'cancelled' ? (
                            <button
                              type="button"
                              onClick={() => setHostingSession(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                            >
                              <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                              {s.status === 'live' ? 'Rejoin Classroom' : 'Host Live Class'}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() =>
                              setOpenModerationSessionId((prev) => (prev === s.id ? null : s.id))
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded hover:bg-[var(--fc-surface-tint)] cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                            {openModerationSessionId === s.id ? 'Hide Q&A & Polls' : 'Moderate Q&A & Polls'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleSessionPublish(s)}
                            className="px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                          >
                            {s.isPublished ? 'Hide' : 'Publish'}
                          </button>
                          {s.status !== 'completed' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleUpdateSessionStatus(s, 'completed')}
                              className="px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                            >
                              Mark completed
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSessionId(s.id);
                              setSubTab('attendance');
                            }}
                            className="px-2.5 py-1 text-xs text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                          >
                            Record attendance
                          </button>
                        </div>
                        {openModerationSessionId === s.id ? (
                          <LiveSessionInteractionDrawer
                            cohortId={selectedCohortId}
                            session={s}
                            user={actor}
                            canModerate={true}
                            onClose={() => setOpenModerationSessionId(null)}
                          />
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {/* SUB-TAB 2: ATTENDANCE & FOLLOW-UP */}
          {!loading && subTab === 'attendance' ? (
            <div className="space-y-6">
              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-[260px] flex-1">
                  <label className="block text-xs font-medium text-[var(--fc-ink-muted)] mb-1">Select session</label>
                  <select
                    value={selectedSessionId}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    {sessions.length === 0 ? (
                      <option value="">No sessions scheduled</option>
                    ) : (
                      sessions.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title} · {s.scheduledAt.replace('T', ' ')}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div className="text-right">
                  <p className="text-xs font-medium text-[var(--fc-ink)] tabular-nums">{attendanceSummary.label}</p>
                  <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">{attendanceSummary.disclosure}</p>
                </div>
              </div>

              {selectedSession ? (
                <div className="space-y-6">
                  <LiveAttendanceLedgerPanel
                    cohortId={selectedCohortId}
                    sessionId={selectedSession.id}
                    actor={actor}
                    onSynced={() => {
                      void listAttendanceForSession(selectedCohortId, selectedSession.id).then(setAttendance);
                    }}
                  />
                  <div className="grid xl:grid-cols-[1.35fr_1fr] gap-6 items-start">
                  <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-[var(--fc-border)]">
                      <h2 className="text-base font-semibold text-[var(--fc-ink)]">Cohort attendance roster</h2>
                      <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                        Attendance is recorded per session and never changes competency mastery records.
                      </p>
                    </div>
                    {activeMembers.length === 0 ? (
                      <p className="p-6 text-sm text-[var(--fc-ink-muted)]">
                        No active members enrolled in this cohort yet. Enroll students in Cohorts &amp; Access.
                      </p>
                    ) : (
                      <div className="divide-y divide-[var(--fc-border)]">
                        {activeMembers.map((m) => {
                          const existing = attendanceMap.get(m.userId);
                          return (
                            <div key={m.userId} className="p-5 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <p className="text-sm font-medium text-[var(--fc-ink)]">{m.displayName}</p>
                                  <p className="text-xs text-[var(--fc-ink-muted)]">
                                    {m.roleInCohort} · Current: {existing ? ATTENDANCE_STATUS_LABELS[existing.status] : 'Unrecorded'}
                                  </p>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {ATTENDANCE_STATUSES.map((st) => (
                                    <button
                                      key={st}
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleMarkAttendance(m, st)}
                                      className={`px-2.5 py-1 text-xs rounded border cursor-pointer transition-colors ${
                                        existing?.status === st
                                          ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] border-[var(--fc-accent)]'
                                          : 'bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)] border-[var(--fc-border-strong)] hover:bg-[var(--fc-surface-muted)]'
                                      }`}
                                    >
                                      {ATTENDANCE_STATUS_LABELS[st]}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <input
                                value={attNotes[m.userId] ?? ''}
                                onChange={(e) => setAttNotes({ ...attNotes, [m.userId]: e.target.value })}
                                placeholder="Optional attendance note (saved on next status click)"
                                className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border)] rounded-md"
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
                    <h2 className="text-base font-semibold text-[var(--fc-ink)]">Post-session follow-up</h2>
                    <form onSubmit={(e) => void handleAddFollowUp(e)} className="space-y-3">
                      <textarea
                        rows={3}
                        required
                        value={followUpText}
                        onChange={(e) => setFollowUpText(e.target.value)}
                        placeholder="Record next actions, resource reminders, or cohort follow-up items."
                        className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer"
                      >
                        Add follow-up note
                      </button>
                    </form>

                    <div className="pt-3 border-t border-[var(--fc-border)] space-y-3">
                      {followUps.length === 0 ? (
                        <p className="text-xs text-[var(--fc-ink-muted)]">No follow-up notes added yet.</p>
                      ) : (
                        followUps.map((f) => (
                          <div key={f.id} className="p-3 rounded-md bg-[var(--fc-canvas)] border border-[var(--fc-border)]">
                            <p className="text-sm text-[var(--fc-ink)]">{f.text}</p>
                            <p className="text-xs text-[var(--fc-ink-muted)] mt-1">Added by {f.createdByName}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* SUB-TAB 3: STUDY PODS */}
          {!loading && subTab === 'pods' ? (
            <div className="grid xl:grid-cols-[1fr_1.2fr] gap-6 items-start">
              <div className="space-y-6">
                <form onSubmit={(e) => void handleCreatePod(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                    <h2 className="text-base font-semibold text-[var(--fc-ink)]">Create Study Pod</h2>
                  </div>
                  <p className="text-xs text-[var(--fc-ink-muted)]">
                    Pod leaders can view member commitments and add follow-up notes only. Confidential academic records remain blocked server-side.
                  </p>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Pod name</label>
                    <input
                      required
                      value={podForm.name}
                      onChange={(e) => setPodForm({ ...podForm, name: e.target.value })}
                      placeholder="Pod Meridian — Thursdays"
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Study Pod leader</label>
                    <select
                      required
                      value={podForm.leaderUserId}
                      onChange={(e) => setPodForm({ ...podForm, leaderUserId: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      <option value="">Select leader...</option>
                      {users.map((u) => (
                        <option key={u.uid} value={u.uid}>
                          {u.displayName} ({u.email})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Meeting schedule</label>
                    <input
                      value={podForm.meetingSchedule}
                      onChange={(e) => setPodForm({ ...podForm, meetingSchedule: e.target.value })}
                      placeholder="Thursdays · 18:00 UTC · 45 min"
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Description (optional)</label>
                    <textarea
                      rows={2}
                      value={podForm.description}
                      onChange={(e) => setPodForm({ ...podForm, description: e.target.value })}
                      placeholder="Small peer accountability group for weekly goals and obstacles."
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer"
                  >
                    Create Study Pod
                  </button>
                </form>

                <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg divide-y divide-[var(--fc-border)]">
                  <div className="px-6 py-4">
                    <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Cohort Study Pods ({pods.length})</h3>
                  </div>
                  {pods.length === 0 ? (
                    <p className="p-6 text-sm text-[var(--fc-ink-muted)]">No Study Pods created for this cohort yet.</p>
                  ) : (
                    pods.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedPodId(p.id)}
                        className={`w-full text-left px-6 py-4 cursor-pointer transition-colors ${
                          selectedPodId === p.id ? 'bg-[var(--fc-surface-tint)]' : 'hover:bg-[var(--fc-surface-muted)]'
                        }`}
                      >
                        <p className="text-sm font-medium text-[var(--fc-ink)]">{p.name}</p>
                        <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                          Leader: {p.leaderDisplayName} · {p.meetingSchedule || 'Schedule TBD'}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div className="space-y-6">
                {selectedPod ? (
                  <>
                    <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
                      <div>
                        <p className="text-xs text-[var(--fc-ink-muted)]">Study Pod roster</p>
                        <h2 className="text-lg font-semibold text-[var(--fc-ink)] mt-0.5">{selectedPod.name}</h2>
                        {selectedPod.description ? (
                          <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">{selectedPod.description}</p>
                        ) : null}
                      </div>

                      <form onSubmit={(e) => void handleAssignPodMember(e)} className="flex flex-wrap items-end gap-3 pt-3 border-t border-[var(--fc-border)]">
                        <div className="flex-1 min-w-[200px]">
                          <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Assign or reassign member</label>
                          <select
                            required
                            value={assignUserId}
                            onChange={(e) => setAssignUserId(e.target.value)}
                            className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                          >
                            <option value="">Select user...</option>
                            {users.map((u) => (
                              <option key={u.uid} value={u.uid}>
                                {u.displayName} ({u.email})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Pod role</label>
                          <select
                            value={assignRole}
                            onChange={(e) => setAssignRole(e.target.value as 'member' | 'leader')}
                            className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                          >
                            <option value="member">Member</option>
                            <option value="leader">Leader</option>
                          </select>
                        </div>
                        <button
                          type="submit"
                          disabled={busy || !assignUserId}
                          className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md disabled:opacity-50 cursor-pointer"
                        >
                          Assign
                        </button>
                      </form>

                      <div className="divide-y divide-[var(--fc-border)] pt-2">
                        {podMembers.length === 0 ? (
                          <p className="text-xs text-[var(--fc-ink-muted)] py-3">No members assigned yet.</p>
                        ) : (
                          podMembers.map((pm) => (
                            <div key={pm.userId} className="py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                              <div>
                                <p className="font-medium text-[var(--fc-ink)]">{pm.displayName}</p>
                                <p className="text-xs text-[var(--fc-ink-muted)]">
                                  {pm.roleInPod} · {pm.status}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                {pm.status === 'active' ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleUpdateMemberStatus(pm, 'reassigned', pm.roleInPod)}
                                    className="px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                                  >
                                    Mark reassigned
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleUpdateMemberStatus(pm, 'active', pm.roleInPod)}
                                    className="px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                                  >
                                    Restore active
                                  </button>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-3">
                      <h3 className="text-base font-semibold text-[var(--fc-ink)]">Weekly commitments ({commitments.length})</h3>
                      {commitments.length === 0 ? (
                        <p className="text-sm text-[var(--fc-ink-muted)]">No commitments posted in this pod yet.</p>
                      ) : (
                        <div className="divide-y divide-[var(--fc-border)]">
                          {commitments.map((c) => (
                            <div key={c.id} className="py-3.5 space-y-1">
                              <div className="flex items-center justify-between text-xs text-[var(--fc-ink-muted)]">
                                <span className="font-medium text-[var(--fc-ink)]">{c.displayName}</span>
                                <span>{COMMITMENT_STATUS_LABELS[c.status]}</span>
                              </div>
                              <p className="text-sm text-[var(--fc-ink)]">{c.goalText}</p>
                              {c.obstacleNote ? (
                                <p className="text-xs text-[var(--fc-ink-muted)]">Obstacle: {c.obstacleNote}</p>
                              ) : null}
                              {c.followUpNote ? (
                                <p className="text-xs text-[var(--fc-accent-text)]">Leader follow-up: {c.followUpNote}</p>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 text-center text-sm text-[var(--fc-ink-muted)]">
                    Select a Study Pod to manage its roster and review weekly commitments.
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </>
      )}

      {hostingSession ? (
        <FirstClassLiveRoom
          cohortId={selectedCohortId}
          session={hostingSession}
          user={actor}
          canHost={true}
          onClose={() => setHostingSession(null)}
          onSessionChanged={() => void loadCohortData()}
        />
      ) : null}
    </div>
  );
}
