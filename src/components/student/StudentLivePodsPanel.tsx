import { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, MessageSquare, Radio, ShieldCheck, Users, X } from 'lucide-react';
import { FirstClassLiveRoom } from '../live/FirstClassLiveRoom.tsx';
import { LiveSessionInteractionDrawer } from './LiveSessionInteractionDrawer.tsx';
import { PodCommunityHub } from './PodCommunityHub.tsx';
import {
  COMMITMENT_STATUSES,
  COMMITMENT_STATUS_LABELS,
  commitmentInputSchema,
  isSafeMeetingLink,
} from '../../domain/livePodsEngine.ts';
import {
  createPodCommitment,
  listLiveSessionsForCohort,
  listMyAttendanceForSession,
  listMyPodMemberships,
  listPodCommitments,
  listPodMembers,
  listSessionFollowUps,
  savePodLeaderFollowUp,
  updateMyPodCommitment,
} from '../../services/livePodsService.ts';
import {
  ATTENDANCE_STATUS_LABELS,
  RECORDING_POLICY_LABELS,
  SESSION_TYPE_LABELS,
  type AttendanceRecord,
  type CommitmentStatus,
  type DeliveredWeek,
  type LiveSession,
  type PodCommitment,
  type PodMembership,
  type SessionFollowUp,
  type UserPodIndex,
  type UserProfile,
} from '../../types/domain.ts';

interface StudentLivePodsPanelProps {
  user: UserProfile;
  cohortId: string;
  weeks: DeliveredWeek[];
}

export function StudentLivePodsPanel({ user, cohortId, weeks }: StudentLivePodsPanelProps) {
  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [myAttendance, setMyAttendance] = useState<Record<string, AttendanceRecord | null>>({});
  const [followUpsMap, setFollowUpsMap] = useState<Record<string, SessionFollowUp[]>>({});

  const [podIndices, setPodIndices] = useState<UserPodIndex[]>([]);
  const [selectedPodId, setSelectedPodId] = useState('');
  const [podMembers, setPodMembers] = useState<PodMembership[]>([]);
  const [commitments, setCommitments] = useState<PodCommitment[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Commitment form
  const [goalText, setGoalText] = useState('');
  const [obstacleNote, setObstacleNote] = useState('');
  const [commitmentWeekId, setCommitmentWeekId] = useState('');
  const [commitmentStatus, setCommitmentStatus] = useState<CommitmentStatus>('open');

  // Leader follow-up draft per commitment
  const [followUpDrafts, setFollowUpDrafts] = useState<Record<string, string>>({});
  const [openInteractionSessionId, setOpenInteractionSessionId] = useState<string | null>(null);
  const [activeRoomSession, setActiveRoomSession] = useState<LiveSession | null>(null);

  useEffect(() => {
    setCommitmentWeekId((prev) => (weeks.some((w) => w.weekId === prev) ? prev : weeks[0]?.weekId ?? ''));
  }, [weeks]);

  const loadLiveAndPodIndex = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [sess, pods] = await Promise.all([
        listLiveSessionsForCohort(cohortId, false),
        listMyPodMemberships(user.uid),
      ]);
      setSessions(sess);

      const cohortPods = pods.filter((p) => p.cohortId === cohortId);
      setPodIndices(cohortPods);
      setSelectedPodId((prev) => (cohortPods.some((p) => p.podId === prev) ? prev : cohortPods[0]?.podId ?? ''));

      if (sess.length > 0) {
        const attEntries = await Promise.all(
          sess.map(async (s) => {
            const [att, fups] = await Promise.all([
              listMyAttendanceForSession(cohortId, s.id, user.uid),
              listSessionFollowUps(cohortId, s.id),
            ]);
            return { id: s.id, att, fups };
          }),
        );
        const attNext: Record<string, AttendanceRecord | null> = {};
        const fupNext: Record<string, SessionFollowUp[]> = {};
        for (const item of attEntries) {
          attNext[item.id] = item.att;
          fupNext[item.id] = item.fups;
        }
        setMyAttendance(attNext);
        setFollowUpsMap(fupNext);
      } else {
        setMyAttendance({});
        setFollowUpsMap({});
      }
    } catch (err) {
      console.error('Failed to load live sessions and Study Pod:', err);
      setErrorMsg('Unable to load live sessions or Study Pod details right now.');
    } finally {
      setLoading(false);
    }
  }, [cohortId, user.uid]);

  useEffect(() => {
    void loadLiveAndPodIndex();
  }, [loadLiveAndPodIndex]);

  const activePod = useMemo(
    () => podIndices.find((p) => p.podId === selectedPodId) ?? null,
    [podIndices, selectedPodId],
  );
  const isLeader = activePod?.roleInPod === 'leader';

  const loadSelectedPod = useCallback(async () => {
    if (!activePod) {
      setPodMembers([]);
      setCommitments([]);
      return;
    }
    try {
      const cmts = await listPodCommitments(cohortId, activePod.podId);
      setCommitments(cmts);
      setFollowUpDrafts((prev) => {
        const next = { ...prev };
        for (const c of cmts) {
          if (next[c.id] === undefined) next[c.id] = c.followUpNote ?? '';
        }
        return next;
      });
      if (activePod.roleInPod === 'leader') {
        const mems = await listPodMembers(cohortId, activePod.podId);
        setPodMembers(mems);
      } else {
        setPodMembers([]);
      }
    } catch (err) {
      console.error('Failed to load pod commitments:', err);
      setErrorMsg('Unable to load commitments for your Study Pod.');
    }
  }, [activePod, cohortId]);

  useEffect(() => {
    void loadSelectedPod();
  }, [loadSelectedPod]);

  const handleCreateCommitment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePod) return;
    const parsed = commitmentInputSchema.safeParse({
      weekId: commitmentWeekId || 'general',
      goalText,
      obstacleNote,
      status: commitmentStatus,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Enter a valid weekly commitment.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await createPodCommitment({
        cohortId,
        podId: activePod.podId,
        weekId: parsed.data.weekId,
        userId: user.uid,
        displayName: user.displayName,
        goalText: parsed.data.goalText,
        obstacleNote: parsed.data.obstacleNote,
        status: parsed.data.status,
      });
      setGoalText('');
      setObstacleNote('');
      setCommitmentStatus('open');
      await loadSelectedPod();
      setNoticeMsg('Commitment posted to your Study Pod (separate from competency mastery).');
    } catch (err) {
      console.error('Failed to post commitment:', err);
      setErrorMsg('Could not save your Study Pod commitment.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateOwnStatus = async (cmt: PodCommitment, nextStatus: CommitmentStatus) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateMyPodCommitment({
        cohortId,
        podId: cmt.podId,
        commitmentId: cmt.id,
        goalText: cmt.goalText,
        obstacleNote: cmt.obstacleNote,
        status: nextStatus,
      });
      await loadSelectedPod();
      setNoticeMsg(`Commitment updated to ${COMMITMENT_STATUS_LABELS[nextStatus]}.`);
    } catch (err) {
      console.error('Failed to update commitment:', err);
      setErrorMsg('Could not update commitment status.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLeaderFollowUp = async (cmt: PodCommitment) => {
    const note = (followUpDrafts[cmt.id] ?? '').trim();
    if (note.length < 2) {
      setErrorMsg('Enter a follow-up note of at least 2 characters.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await savePodLeaderFollowUp({
        cohortId,
        podId: cmt.podId,
        commitmentId: cmt.id,
        followUpNote: note,
      });
      await loadSelectedPod();
      setNoticeMsg(`Saved follow-up note for ${cmt.displayName}.`);
    } catch (err) {
      console.error('Failed to save leader follow-up:', err);
      setErrorMsg('Could not save follow-up note. Only active pod leaders may update follow-ups.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 space-y-4">
        <div className="h-6 w-52 bg-[var(--fc-surface-tint)] rounded animate-pulse" />
        <div className="h-24 w-full bg-[var(--fc-surface-muted)] rounded animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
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

      {/* FIRST CLASS LIVE Sessions */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[var(--fc-border)] pb-2">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
            <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)]">FIRST CLASS LIVE</h2>
          </div>
          <p className="text-xs text-[var(--fc-ink-muted)]">
            Attendance tracks live participation only and never marks mastery as Demonstrated.
          </p>
        </div>

        {sessions.length === 0 ? (
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 text-center">
            <p className="text-sm font-medium text-[var(--fc-ink)]">No live sessions published yet</p>
            <p className="text-xs text-[var(--fc-ink-muted)] mt-1">
              When your facilitator schedules and publishes a cohort session, details and join links will appear here.
            </p>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 gap-5">
            {sessions.map((s) => {
              const att = myAttendance[s.id] ?? null;
              const fups = followUpsMap[s.id] ?? [];
              return (
                <article key={s.id} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                        {SESSION_TYPE_LABELS[s.sessionType]} · {s.scheduledAt.replace('T', ' ')} · {s.durationMinutes} min
                        {s.moduleId ? ` · ${s.moduleId.toUpperCase()}` : ''}
                      </p>
                      <h3 className="text-base font-semibold text-[var(--fc-ink)] mt-1">{s.title}</h3>
                      {s.topic ? (
                        <p className="text-xs text-[var(--fc-ink-secondary)] mt-0.5">Topic: {s.topic}</p>
                      ) : null}
                    </div>
                    <span
                      className={`text-xs font-semibold capitalize ${
                        s.status === 'live'
                          ? 'text-rose-600 dark:text-rose-400 inline-flex items-center gap-1'
                          : 'text-[var(--fc-ink-secondary)]'
                      }`}
                    >
                      {s.status === 'live' ? <Radio className="w-3 h-3 animate-pulse" aria-hidden="true" /> : null}
                      {s.status === 'live' ? 'Live Now' : s.status}
                    </span>
                  </div>

                  <p className="text-xs text-[var(--fc-ink-muted)]">
                    Facilitator: {s.facilitatorName}
                    {s.venue ? ` · ${s.venue}` : ''}
                  </p>
                  <p className="text-xs text-[var(--fc-ink-muted)]">{RECORDING_POLICY_LABELS[s.recordingPolicy]}</p>

                  {s.prepNotes ? (
                    <p className="text-sm text-[var(--fc-ink)] pt-2 border-t border-[var(--fc-border)]">{s.prepNotes}</p>
                  ) : null}

                  {s.materialsUrl && isSafeMeetingLink(s.materialsUrl) ? (
                    <a
                      href={s.materialsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block text-xs font-medium text-[var(--fc-accent-text)] hover:underline"
                    >
                      Supporting class materials
                    </a>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--fc-border)]">
                    <p className="text-xs text-[var(--fc-ink-secondary)]">
                      Your attendance:{' '}
                      <strong className="font-medium text-[var(--fc-ink)]">
                        {att ? ATTENDANCE_STATUS_LABELS[att.status] : 'Not yet recorded'}
                      </strong>
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {(s.status === 'scheduled' || s.status === 'live') ? (
                        <button
                          type="button"
                          onClick={() => setActiveRoomSession(s)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                        >
                          <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                          {s.status === 'live' ? 'Join Live Class' : 'Enter Classroom'}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() =>
                          setOpenInteractionSessionId((prev) => (prev === s.id ? null : s.id))
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                        {openInteractionSessionId === s.id ? 'Hide Q&A & Polls' : 'Chat, Q&A & Polls'}
                      </button>
                      {s.recordingPolicy !== 'not_recorded' && s.recordingUrl && isSafeMeetingLink(s.recordingUrl) ? (
                        <a
                          href={s.recordingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 text-xs font-medium border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded hover:bg-[var(--fc-surface-tint)]"
                        >
                          Recording link
                        </a>
                      ) : null}
                      {s.meetingUrl && isSafeMeetingLink(s.meetingUrl) ? (
                        <a
                          href={s.meetingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] text-[var(--fc-ink-secondary)] rounded hover:bg-[var(--fc-surface-muted)]"
                        >
                          External link
                        </a>
                      ) : null}
                    </div>
                  </div>

                  {s.recordingPolicy !== 'not_recorded' && !s.recordingUrl ? (
                    <p className="text-[11px] text-[var(--fc-ink-muted)]">
                      Automated class recording awaits LiveKit Egress and private object storage provisioning.
                    </p>
                  ) : null}

                  {fups.length > 0 ? (
                    <div className="pt-2 border-t border-[var(--fc-border)] space-y-1.5">
                      <p className="text-xs font-medium text-[var(--fc-ink-muted)]">Session follow-ups</p>
                      {fups.map((f) => (
                        <p key={f.id} className="text-xs text-[var(--fc-ink)]">
                          • {f.text}
                        </p>
                      ))}
                    </div>
                  ) : null}

                  {openInteractionSessionId === s.id ? (
                    <LiveSessionInteractionDrawer
                      cohortId={cohortId}
                      session={s}
                      user={user}
                      canModerate={false}
                      onClose={() => setOpenInteractionSessionId(null)}
                    />
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Study Pod Workspace */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[var(--fc-border)] pb-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
            <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)]">Cohort Accountability Pod</h2>
          </div>
          {podIndices.length > 1 ? (
            <select
              value={selectedPodId}
              onChange={(e) => setSelectedPodId(e.target.value)}
              className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
            >
              {podIndices.map((p) => (
                <option key={p.podId} value={p.podId}>
                  {p.podName} ({p.roleInPod})
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {!activePod ? (
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 text-center">
            <p className="text-sm font-medium text-[var(--fc-ink)]">No Study Pod assigned yet</p>
            <p className="text-xs text-[var(--fc-ink-muted)] mt-1">
              Once an administrator assigns you to a Study Pod for this cohort, your peer commitments and accountability tools will appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs text-[var(--fc-ink-muted)]">
                  Assigned pod · Role: <strong className="font-medium text-[var(--fc-ink)]">{activePod.roleInPod}</strong>
                </p>
                <h3 className="text-lg font-semibold text-[var(--fc-ink)] mt-0.5">{activePod.podName}</h3>
              </div>
              <div className="flex items-start gap-2 text-xs text-[var(--fc-ink-muted)] max-w-sm">
                <ShieldCheck className="w-4 h-4 text-[var(--fc-accent-text)] shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {isLeader
                    ? 'Pod leadership gives access only to pod members and weekly commitments — never to grades, submissions, quizzes, rubrics, or mastery records.'
                    : 'Only your pod members and leader see these accountability commitments. Private academic records remain isolated.'}
                </span>
              </div>
            </div>

            <div className="grid lg:grid-cols-[1fr_1.35fr] gap-6 items-start">
              {/* Add commitment form */}
              <form onSubmit={(e) => void handleCreateCommitment(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
                <h4 className="text-base font-semibold text-[var(--fc-ink)]">Post a weekly commitment</h4>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Week</label>
                  <select
                    value={commitmentWeekId}
                    onChange={(e) => setCommitmentWeekId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    {weeks.length === 0 ? (
                      <option value="general">General weekly goal</option>
                    ) : (
                      weeks.map((w) => (
                        <option key={w.weekId} value={w.weekId}>
                          Week {w.weekNumber}: {w.title}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Commitment goal</label>
                  <textarea
                    required
                    rows={3}
                    value={goalText}
                    onChange={(e) => setGoalText(e.target.value)}
                    placeholder="Complete two timed active-recall sessions before Thursday evening."
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Obstacle (optional)</label>
                  <input
                    value={obstacleNote}
                    onChange={(e) => setObstacleNote(e.target.value)}
                    placeholder="Late lab schedule on Wednesdays"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Initial status</label>
                  <select
                    value={commitmentStatus}
                    onChange={(e) => setCommitmentStatus(e.target.value as CommitmentStatus)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    {COMMITMENT_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {COMMITMENT_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                >
                  Save commitment
                </button>
              </form>

              {/* Commitments feed */}
              <div className="space-y-4">
                {isLeader && podMembers.length > 0 ? (
                  <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5">
                    <p className="text-xs font-medium text-[var(--fc-ink-muted)] mb-2">
                      Pod members ({podMembers.filter((m) => m.status === 'active').length} active)
                    </p>
                    <p className="text-sm text-[var(--fc-ink)]">
                      {podMembers
                        .filter((m) => m.status === 'active')
                        .map((m) => `${m.displayName} (${m.roleInPod})`)
                        .join(' · ')}
                    </p>
                  </div>
                ) : null}

                <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg divide-y divide-[var(--fc-border)]">
                  <div className="px-6 py-4">
                    <h4 className="text-base font-semibold text-[var(--fc-ink)]">Pod commitments ({commitments.length})</h4>
                  </div>
                  {commitments.length === 0 ? (
                    <p className="p-6 text-sm text-[var(--fc-ink-muted)]">No commitments posted in this pod yet.</p>
                  ) : (
                    commitments.map((c) => {
                      const isMine = c.userId === user.uid;
                      return (
                        <div key={c.id} className="p-5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fc-ink-muted)]">
                            <span className="font-medium text-[var(--fc-ink)]">
                              {c.displayName}
                              {isMine ? ' (You)' : ''}
                            </span>
                            <span>{COMMITMENT_STATUS_LABELS[c.status]}</span>
                          </div>
                          <p className="text-sm text-[var(--fc-ink)]">{c.goalText}</p>
                          {c.obstacleNote ? (
                            <p className="text-xs text-[var(--fc-ink-muted)]">Obstacle: {c.obstacleNote}</p>
                          ) : null}
                          {c.followUpNote ? (
                            <p className="text-xs text-[var(--fc-accent-text)]">Leader follow-up: {c.followUpNote}</p>
                          ) : null}

                          {isMine ? (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {COMMITMENT_STATUSES.map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  disabled={busy || c.status === st}
                                  onClick={() => void handleUpdateOwnStatus(c, st)}
                                  className={`px-2.5 py-1 text-xs rounded border cursor-pointer ${
                                    c.status === st
                                      ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] border-[var(--fc-accent)]'
                                      : 'bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)] border-[var(--fc-border-strong)] hover:bg-[var(--fc-surface-muted)]'
                                  }`}
                                >
                                  {COMMITMENT_STATUS_LABELS[st]}
                                </button>
                              ))}
                            </div>
                          ) : null}

                          {isLeader ? (
                            <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--fc-border)]">
                              <input
                                value={followUpDrafts[c.id] ?? ''}
                                onChange={(e) =>
                                  setFollowUpDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))
                                }
                                placeholder="Add pod leader follow-up note..."
                                className="flex-1 min-w-[180px] px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleSaveLeaderFollowUp(c)}
                                className="px-3 py-1.5 text-xs font-medium border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded hover:bg-[var(--fc-accent)] hover:text-[var(--fc-accent-ink)] cursor-pointer"
                              >
                                Save follow-up
                              </button>
                            </div>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            <PodCommunityHub
              cohortId={cohortId}
              podId={activePod.podId}
              podName={activePod.podName}
              user={user}
              canManage={isLeader}
            />
          </div>
        )}
      </section>

      {activeRoomSession ? (
        <FirstClassLiveRoom
          cohortId={cohortId}
          session={activeRoomSession}
          user={user}
          canHost={false}
          onClose={() => setActiveRoomSession(null)}
          onSessionChanged={() => void loadLiveAndPodIndex()}
        />
      ) : null}
    </div>
  );
}
