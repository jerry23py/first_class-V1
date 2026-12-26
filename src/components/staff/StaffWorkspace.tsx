import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ClipboardCheck, FileText, Mail, Radio, ShieldCheck, Users } from 'lucide-react';
import { StaffCommsPanel } from './StaffCommsPanel.tsx';
import { AcademicBanner, FC_IMAGERY } from '../common/DesignPrimitives.tsx';
import { computeStaffCohortDeliverySummary } from '../../domain/cohortEngine.ts';
import { STAFF_ROLE_SCOPES } from '../../domain/ecosystemEngine.ts';
import {
  getCohortById,
  listDeliveredWeeksForCohort,
  listMyEnrollments,
} from '../../services/firestoreService.ts';
import { FirstClassLiveRoom } from '../live/FirstClassLiveRoom.tsx';
import { LiveAttendanceLedgerPanel } from '../live/LiveAttendanceLedgerPanel.tsx';
import { isSafeHttpsFormUrl } from '../../domain/intelligenceEngine.ts';
import { getDefaultRecordingPolicy, liveSessionInputSchema } from '../../domain/livePodsEngine.ts';
import {
  createLiveSession,
  listMyPodMemberships,
  updateLiveSessionStatus,
} from '../../services/livePodsService.ts';
import {
  appendStaffSessionFollowUp,
  getMyCohortMembership,
  listAssessorSubmissionsForCohort,
  listCoachInterventionsForCohort,
  listCoachWeeklyReportsForCohort,
  listCohortRosterForStaff,
  listPublishedSessionsForStaff,
  recordStaffAttendance,
  reviewSubmissionAsAssessor,
  updateCoachIntervention,
} from '../../services/staffService.ts';
import {
  COHORT_ROLE_LABELS,
  CURRICULUM_COMPLETED_LABELS,
  SessionType,
  SubmissionStatus,
  WEEKLY_REPORT_DELIVERY_LABELS,
  WEEKLY_REPORT_FORM_PROVIDER_LABELS,
  type AssignmentSubmission,
  type AttendanceStatus,
  type Cohort,
  type CohortMembership,
  type DeliveredWeek,
  type InterventionRecord,
  type InterventionStatus,
  type LiveSession,
  type UserEnrollment,
  type UserPodIndex,
  type UserProfile,
  type WeeklyReport,
} from '../../types/domain.ts';

interface StaffWorkspaceProps {
  user: UserProfile;
}

type QueueTab = 'overview' | 'interventions' | 'reports' | 'comms' | 'submissions' | 'sessions';

/**
 * Unified Role-Scoped Staff Operations Workspace (Handover PDF Module 14 & Spec §7.3 / §9).
 * - Unified Academic Coach ('coach'): roster, interventions triage, immutable weekly reports, live attendance & follow-ups.
 * - Assessor ('assessor'): cohort assignment submissions review & feedback queue.
 * - Facilitator ('facilitator'): cohort roster, published live sessions attendance & follow-ups.
 * Backend Firestore rules enforce `hasCohortRole(cohortId, allowedRoles)` — zero cross-cohort leakage.
 */
export function StaffWorkspace({ user }: StaffWorkspaceProps) {
  const scope = STAFF_ROLE_SCOPES[user.primaryRole];
  const [enrollments, setEnrollments] = useState<UserEnrollment[]>([]);
  const [pods, setPods] = useState<UserPodIndex[]>([]);
  const [selectedCohortId, setSelectedCohortId] = useState('');
  const [myCohortMembership, setMyCohortMembership] = useState<CohortMembership | null>(null);
  const [queueTab, setQueueTab] = useState<QueueTab>('overview');

  const [cohortDetail, setCohortDetail] = useState<Cohort | null>(null);
  const [deliveredWeeks, setDeliveredWeeks] = useState<DeliveredWeek[]>([]);
  const [roster, setRoster] = useState<CohortMembership[]>([]);
  const [interventions, setInterventions] = useState<InterventionRecord[]>([]);
  const [reports, setReports] = useState<WeeklyReport[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);
  const [sessions, setSessions] = useState<LiveSession[]>([]);

  const [loading, setLoading] = useState(true);
  const [queueLoading, setQueueLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Action drafts
  const [selectedIntervention, setSelectedIntervention] = useState<InterventionRecord | null>(null);
  const [intStatus, setIntStatus] = useState<InterventionStatus>('in_review');
  const [intNote, setIntNote] = useState('');
  const [intAction, setIntAction] = useState('');

  const [selectedSubmission, setSelectedSubmission] = useState<AssignmentSubmission | null>(null);
  const [subStatus, setSubStatus] = useState<SubmissionStatus>(SubmissionStatus.UNDER_REVIEW);
  const [subFeedback, setSubFeedback] = useState('');

  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [followUpText, setFollowUpText] = useState('');
  const [hostingSession, setHostingSession] = useState<LiveSession | null>(null);
  const [showScheduleForm, setShowScheduleForm] = useState(false);
  const [coachSessionDraft, setCoachSessionDraft] = useState({
    weekId: '',
    moduleId: '',
    topic: '',
    title: '',
    scheduledAt: '2027-01-15T18:00',
    durationMinutes: 60,
    objectives: '',
    materialsUrl: '',
    allowParticipantMic: true,
    allowParticipantScreenShare: false,
    isPublished: true,
  });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    void (async () => {
      try {
        const [enr, myPods] = await Promise.all([
          listMyEnrollments(user.uid),
          listMyPodMemberships(user.uid),
        ]);
        if (!cancelled) {
          setEnrollments(enr);
          setPods(myPods);
          if (enr.length > 0) {
            setSelectedCohortId((prev) => (enr.some((e) => e.cohortId === prev) ? prev : enr[0].cohortId));
          }
        }
      } catch (err) {
        console.error('Failed to load staff scope:', err);
        if (!cancelled) setErrorMsg('Unable to load your assigned cohorts or Study Pods right now.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user.uid]);

  const effectiveRole = myCohortMembership?.roleInCohort ?? null;
  const canCoach = effectiveRole === 'coach';
  const canAssess = effectiveRole === 'assessor';
  const canFacilitate = effectiveRole === 'facilitator' || effectiveRole === 'coach';
  const canSeeRoster = canCoach || canAssess || effectiveRole === 'facilitator';

  const loadCohortQueues = useCallback(async (cohortId: string) => {
    if (!cohortId) {
      setMyCohortMembership(null);
      setRoster([]);
      setInterventions([]);
      setReports([]);
      setSubmissions([]);
      setSessions([]);
      return;
    }
    setQueueLoading(true);
    setErrorMsg(null);
    try {
      const membership = await getMyCohortMembership(cohortId, user.uid);
      setMyCohortMembership(membership);
      if (!membership || membership.status !== 'active') {
        setRoster([]);
        setInterventions([]);
        setReports([]);
        setSubmissions([]);
        setSessions([]);
        return;
      }

      const role = membership.roleInCohort;
      const tasks: Promise<unknown>[] = [];

      if (role === 'coach' || role === 'assessor' || role === 'facilitator') {
        tasks.push(
          listCohortRosterForStaff(cohortId).then(setRoster),
          getCohortById(cohortId).catch(() => null).then(setCohortDetail),
          listDeliveredWeeksForCohort(cohortId, false).catch(() => []).then(setDeliveredWeeks),
        );
      } else {
        setRoster([]);
        setCohortDetail(null);
        setDeliveredWeeks([]);
      }

      if (role === 'coach') {
        tasks.push(
          listCoachInterventionsForCohort(cohortId).then(setInterventions),
          listCoachWeeklyReportsForCohort(cohortId).then(setReports),
        );
      } else {
        setInterventions([]);
        setReports([]);
      }

      if (role === 'assessor') {
        tasks.push(listAssessorSubmissionsForCohort(cohortId).then(setSubmissions));
      } else {
        setSubmissions([]);
      }

      if (role === 'facilitator' || role === 'coach') {
        tasks.push(
          listPublishedSessionsForStaff(cohortId).then((items) => {
            setSessions(items);
            setSelectedSessionId((prev) => (items.some((s) => s.id === prev) ? prev : items[0]?.id ?? ''));
          }),
        );
      } else {
        setSessions([]);
      }

      await Promise.all(tasks);
    } catch (err) {
      console.error('Failed to load cohort staff queues:', err);
      setErrorMsg('Unable to load assigned cohort queues. Verify your cohort role assignment.');
    } finally {
      setQueueLoading(false);
    }
  }, [user.uid]);

  useEffect(() => {
    void loadCohortQueues(selectedCohortId);
  }, [selectedCohortId, loadCohortQueues]);

  const studentMembers = useMemo(
    () => roster.filter((m) => m.roleInCohort === 'student' && m.status === 'active'),
    [roster],
  );

  const deliverySummary = useMemo(
    () =>
      computeStaffCohortDeliverySummary({
        cohort: cohortDetail,
        roster,
        deliveredWeeks,
        sessions,
      }),
    [cohortDetail, roster, deliveredWeeks, sessions],
  );

  const handleSaveIntervention = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedIntervention) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await updateCoachIntervention({
        interventionId: selectedIntervention.id,
        status: intStatus,
        reviewNote: intNote,
        recommendedAction: intAction,
        requiresHumanReview: intStatus !== 'resolved' && intStatus !== 'dismissed',
        actorUid: user.uid,
      });
      await loadCohortQueues(selectedCohortId);
      setSelectedIntervention(null);
      setNoticeMsg('Intervention updated and attributed to your Academic Coach account.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update intervention.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSubmissionReview = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSubmission) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await reviewSubmissionAsAssessor({
        submissionId: selectedSubmission.id,
        status: subStatus,
        feedbackSummary: subFeedback,
        assessorUid: user.uid,
      });
      await loadCohortQueues(selectedCohortId);
      setSelectedSubmission(null);
      setNoticeMsg('Submission review saved with assessor attribution.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save submission review.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCoachSession = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCohortId) return;
    const weekId = coachSessionDraft.weekId || deliveredWeeks[0]?.weekId || '';
    const parsed = liveSessionInputSchema.safeParse({
      weekId,
      moduleId: coachSessionDraft.moduleId || undefined,
      topic: coachSessionDraft.topic.trim() || undefined,
      sessionType: SessionType.COHORT_SESSION,
      title: coachSessionDraft.title,
      objectives: coachSessionDraft.objectives,
      facilitatorId: user.uid,
      facilitatorName: user.displayName || user.email,
      scheduledAt: coachSessionDraft.scheduledAt,
      durationMinutes: Number(coachSessionDraft.durationMinutes),
      materialsUrl: coachSessionDraft.materialsUrl.trim() || undefined,
      allowParticipantMic: coachSessionDraft.allowParticipantMic,
      allowParticipantScreenShare: coachSessionDraft.allowParticipantScreenShare,
      recordingPolicy: getDefaultRecordingPolicy(SessionType.COHORT_SESSION),
      recordingConsentRequired: true,
      isPublished: coachSessionDraft.isPublished,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check live class details.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const sid = await createLiveSession({
        cohortId: selectedCohortId,
        ...parsed.data,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      await loadCohortQueues(selectedCohortId);
      setSelectedSessionId(sid);
      setShowScheduleForm(false);
      setCoachSessionDraft((prev) => ({
        ...prev,
        title: '',
        topic: '',
        objectives: '',
        materialsUrl: '',
      }));
      setNoticeMsg(`Scheduled "${parsed.data.title}" in FIRST CLASS LIVE.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to schedule live class.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkAttendance = async (student: CohortMembership, status: AttendanceStatus) => {
    if (!selectedCohortId || !selectedSessionId) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await recordStaffAttendance({
        cohortId: selectedCohortId,
        sessionId: selectedSessionId,
        userId: student.userId,
        displayName: student.displayName,
        status,
        actorUid: user.uid,
      });
      setNoticeMsg(`Recorded ${status} attendance for ${student.displayName} (separate from mastery).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not record attendance.');
    } finally {
      setBusy(false);
    }
  };

  const handleAppendFollowUp = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCohortId || !selectedSessionId || !followUpText.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await appendStaffSessionFollowUp({
        cohortId: selectedCohortId,
        sessionId: selectedSessionId,
        text: followUpText,
        actorUid: user.uid,
        actorDisplayName: user.displayName,
      });
      setFollowUpText('');
      setNoticeMsg('Session follow-up note appended (immutable record).');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not append follow-up note.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <AcademicBanner
        dataTour="staff-banner"
        image={FC_IMAGERY.libraryStudy}
        imageAlt="Modern university reading hall with sunlit desks and bookshelves"
        kicker="Unified Academic Support Workspace"
        title={scope.title}
        subtitle={`Signed in as ${user.displayName} (${user.email}). Cohort permissions strictly scope every student queue and intervention to your assigned cohorts.`}
        compact
        rightSlot={
          enrollments.length > 0 ? (
            <div data-tour="staff-cohort-selector" className="min-w-[200px]">
              <label htmlFor="staff-cohort-select" className="block text-[11px] font-medium text-[#DFC38D] mb-1">
                Active cohort
              </label>
              <select
                id="staff-cohort-select"
                value={selectedCohortId}
                onChange={(e) => {
                  setSelectedCohortId(e.target.value);
                  setQueueTab('overview');
                }}
                className="w-full px-3 py-2 text-xs font-medium border rounded-lg"
                style={{
                  backgroundColor: 'var(--fc-surface)',
                  color: 'var(--fc-ink)',
                  borderColor: 'var(--fc-border-strong)',
                }}
              >
                {enrollments.map((enr) => (
                  <option key={enr.cohortId} value={enr.cohortId}>
                    {enr.cohortName}
                  </option>
                ))}
              </select>
            </div>
          ) : undefined
        }
      />

      {errorMsg ? (
        <div className="p-4 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}

      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-sm text-[var(--fc-forest-ink)]">
          {noticeMsg}
        </div>
      ) : null}

      {/* Role-scoped queue tabs */}
      {effectiveRole && (canCoach || canAssess || canFacilitate) ? (
        <div className="inline-flex flex-wrap rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface)] p-1 gap-1">
          <button
            type="button"
            data-tour="staff-tab-overview"
            onClick={() => setQueueTab('overview')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              queueTab === 'overview' ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
            }`}
          >
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            Overview &amp; Roster ({studentMembers.length})
          </button>
          {canCoach ? (
            <>
              <button
                type="button"
                data-tour="staff-tab-interventions"
                onClick={() => setQueueTab('interventions')}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                  queueTab === 'interventions' ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Interventions ({interventions.length})
              </button>
              <button
                type="button"
                data-tour="staff-tab-reports"
                onClick={() => setQueueTab('reports')}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                  queueTab === 'reports' ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
                }`}
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                Weekly Reports ({reports.length})
              </button>
              <button
                type="button"
                data-tour="staff-tab-comms"
                onClick={() => setQueueTab('comms')}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                  queueTab === 'comms' ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
                }`}
              >
                <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                Check-Ins &amp; Comms
              </button>
            </>
          ) : null}
          {canAssess ? (
            <button
              type="button"
              onClick={() => setQueueTab('submissions')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                queueTab === 'submissions' ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Submissions Queue ({submissions.length})
            </button>
          ) : null}
          {canFacilitate ? (
            <button
              type="button"
              data-tour="staff-tab-sessions"
              onClick={() => setQueueTab('sessions')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                queueTab === 'sessions' ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
              }`}
            >
              <Radio className="w-3.5 h-3.5" aria-hidden="true" />
              Live Sessions ({sessions.length})
            </button>
          ) : null}
        </div>
      ) : null}

      {loading || queueLoading ? (
        <div className="h-32 bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg animate-pulse" />
      ) : null}

      {!loading && !queueLoading && queueTab === 'overview' ? (
        <div className="space-y-6">
          {cohortDetail ? (
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-4">
                <p className="text-[11px] text-[var(--fc-ink-muted)]">Pinned Version</p>
                <p className="text-sm font-mono font-semibold text-[var(--fc-ink)] mt-1 truncate">
                  {cohortDetail.versionId}
                </p>
                <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5 capitalize">{cohortDetail.status}</p>
              </div>
              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-4">
                <p className="text-[11px] text-[var(--fc-ink-muted)]">Active Students</p>
                <p className="text-lg font-semibold tabular-nums text-[var(--fc-ink)] mt-0.5">
                  {deliverySummary.activeStudentsCount}
                  {deliverySummary.capacity ? ` / ${deliverySummary.capacity}` : ''}
                </p>
                <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5 tabular-nums">
                  {deliverySummary.activeCoachesCount} coach · {deliverySummary.activeFacilitatorsCount} facilitator
                </p>
              </div>
              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-4">
                <p className="text-[11px] text-[var(--fc-ink-muted)]">Released Weeks</p>
                <p className="text-lg font-semibold tabular-nums text-[var(--fc-ink)] mt-0.5">
                  {deliverySummary.releasedWeeksCount}
                </p>
                <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5 tabular-nums">
                  {cohortDetail.startDate} → {cohortDetail.endDate}
                </p>
              </div>
              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-4">
                <p className="text-[11px] text-[var(--fc-ink-muted)]">Live Sessions</p>
                <p className="text-lg font-semibold tabular-nums text-[var(--fc-ink)] mt-0.5">
                  {deliverySummary.publishedSessionsCount}
                </p>
                <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5">
                  Published for cohort
                </p>
              </div>
            </section>
          ) : null}

          <section className="grid md:grid-cols-2 gap-6">
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-2">
              <h2 className="text-sm font-semibold text-[var(--fc-ink)] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--fc-accent-text)]" />
                Permitted Responsibilities
              </h2>
              <p className="text-xs text-[var(--fc-ink)] leading-relaxed">{scope.permittedScope}</p>
              {effectiveRole ? (
                <p className="text-xs font-mono text-[var(--fc-accent-text)] pt-1">
                  Active cohort role: {COHORT_ROLE_LABELS[effectiveRole]}
                </p>
              ) : null}
            </div>

            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-2">
              <h2 className="text-sm font-semibold text-[var(--fc-ink)]">Enforced Privacy Boundaries</h2>
              <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed">{scope.explicitlyRestricted}</p>
            </div>
          </section>

          {canSeeRoster ? (
            <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">
                Assigned Cohort Roster ({roster.length})
              </h2>
              {roster.length === 0 ? (
                <p className="text-xs text-[var(--fc-ink-muted)]">No members enrolled in this cohort yet.</p>
              ) : (
                <ul className="divide-y divide-[var(--fc-border)] text-sm">
                  {roster.map((m) => (
                    <li key={m.id} className="py-2.5 flex items-center justify-between gap-3">
                      <span className="font-medium text-[var(--fc-ink)]">{m.displayName}</span>
                      <span className="text-xs text-[var(--fc-ink-muted)]">
                        {COHORT_ROLE_LABELS[m.roleInCohort] ?? m.roleInCohort} · {m.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-3">
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">Study Pod Assignments ({pods.length})</h2>
              {pods.length === 0 ? (
                <p className="text-xs text-[var(--fc-ink-muted)]">No active Study Pod assignments yet.</p>
              ) : (
                <ul className="divide-y divide-[var(--fc-border)] text-sm">
                  {pods.map((pod) => (
                    <li key={pod.podId} className="py-2.5">
                      <p className="font-medium text-[var(--fc-ink)]">{pod.podName}</p>
                      <p className="text-xs text-[var(--fc-ink-muted)] font-mono">
                        Role: {pod.roleInPod} · {pod.status}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      ) : null}

      {/* Academic Coach: Interventions Triage Queue */}
      {!queueLoading && queueTab === 'interventions' && canCoach ? (
        <div className="grid lg:grid-cols-[1.3fr_1fr] gap-6 items-start">
          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <h2 className="text-base font-semibold text-[var(--fc-ink)]">
              Cohort Interventions ({interventions.length})
            </h2>
            {interventions.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">No intervention records exist for this cohort yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--fc-border)] text-xs">
                {interventions.map((rec) => (
                  <li key={rec.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-0.5 max-w-xl">
                      <p className="text-sm font-semibold text-[var(--fc-ink)]">{rec.studentName}</p>
                      <p className="text-[var(--fc-ink-secondary)]">
                        {rec.signalType.replace('_', ' ')} · <span className="font-mono">{rec.detectionOutcome}</span> · {rec.status}
                      </p>
                      <p className="text-[var(--fc-ink-muted)]">{rec.evidenceSummary}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedIntervention(rec);
                        setIntStatus(rec.status);
                        setIntNote(rec.reviewNote ?? '');
                        setIntAction(rec.recommendedAction);
                      }}
                      className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                    >
                      Review
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <aside className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Academic Coach Review</h3>
            {selectedIntervention ? (
              <form onSubmit={handleSaveIntervention} className="space-y-3 text-xs">
                <p className="font-medium text-[var(--fc-ink)]">{selectedIntervention.studentName}</p>
                <div>
                  <label className="block text-[var(--fc-ink-muted)] mb-1">Status</label>
                  <select
                    value={intStatus}
                    onChange={(e) => setIntStatus(e.target.value as InterventionStatus)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value="open">Open</option>
                    <option value="in_review">In review</option>
                    <option value="in_progress">In progress</option>
                    <option value="resolved">Resolved</option>
                    <option value="dismissed">Dismissed</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[var(--fc-ink-muted)] mb-1">Recommended Action</label>
                  <textarea
                    rows={2}
                    required
                    value={intAction}
                    onChange={(e) => setIntAction(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  />
                </div>
                <div>
                  <label className="block text-[var(--fc-ink-muted)] mb-1">Coach Review Note</label>
                  <textarea
                    rows={3}
                    value={intNote}
                    onChange={(e) => setIntNote(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    placeholder="Document observations and next check-in date..."
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-50"
                >
                  Save Review
                </button>
              </form>
            ) : (
              <p className="text-xs text-[var(--fc-ink-muted)]">Select an intervention record to review and update.</p>
            )}
          </aside>
        </div>
      ) : null}

      {/* Academic Coach: Immutable Weekly Reports */}
      {!queueLoading && queueTab === 'reports' && canCoach ? (
        <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
          <h2 className="text-base font-semibold text-[var(--fc-ink)]">
            Cohort Weekly Reports ({reports.length})
          </h2>
          <p className="text-xs text-[var(--fc-ink-muted)]">
            Read-only immutable snapshots generated from persisted records. Unconfigured metrics remain labelled unavailable.
          </p>
          {reports.length === 0 ? (
            <p className="text-xs text-[var(--fc-ink-muted)]">No weekly reports generated in this cohort yet.</p>
          ) : (
            <ul className="divide-y divide-[var(--fc-border)] text-xs">
              {reports.map((r) => {
                const hasBaseline =
                  r.stressLevel !== undefined ||
                  r.lecturesAttended !== undefined ||
                  r.weekFruitfulness !== undefined ||
                  r.curriculumCompleted !== undefined;
                return (
                  <li key={r.id} className="py-3 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-medium text-[var(--fc-ink)]">
                        {r.weekLabel} · Student ID <span className="font-mono text-xs">{r.userId}</span>
                      </p>
                      {r.deliveryChannel ? (
                        <span className="text-[11px] font-mono text-[var(--fc-ink-muted)]">
                          {WEEKLY_REPORT_DELIVERY_LABELS[r.deliveryChannel]}
                          {r.deliveryStatus === 'saved_pending_provider'
                            ? ' (auto-send pending provider)'
                            : ''}
                        </span>
                      ) : null}
                    </div>
                    {r.formProvider || (r.formUrl && isSafeHttpsFormUrl(r.formUrl)) ? (
                      <p className="text-[var(--fc-ink)]">
                        Form:{' '}
                        {r.formProvider
                          ? WEEKLY_REPORT_FORM_PROVIDER_LABELS[r.formProvider]
                          : 'External form'}
                        {r.formUrl && isSafeHttpsFormUrl(r.formUrl) ? (
                          <>
                            {' · '}
                            <a
                              href={r.formUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[var(--fc-accent-text)] hover:underline"
                            >
                              Open form
                            </a>
                          </>
                        ) : null}
                      </p>
                    ) : null}
                    {hasBaseline ? (
                      <p className="text-[var(--fc-ink)] tabular-nums">
                        Stress: {r.stressLevel !== undefined ? `${r.stressLevel}/5` : '—'} · Lectures attended: {r.lecturesAttended ?? '—'} · Fruitful: {r.weekFruitfulness !== undefined ? `${r.weekFruitfulness}/5` : '—'} · Curriculum: {r.curriculumCompleted ? CURRICULUM_COMPLETED_LABELS[r.curriculumCompleted] : '—'}
                      </p>
                    ) : null}
                    <p className="text-[var(--fc-ink-secondary)] tabular-nums">
                      Content: {r.contentCompletedCount}/{r.contentRequiredCount} · Assignments: {r.assignmentsSubmittedCount} · Quizzes: {r.quizAttemptsCount} · Verified Mastery: {r.masteryDemonstratedCount}/{r.masteryTotalRecords} · Attendance: {r.attendanceRecordedCount}
                    </p>
                    {r.winsHighlight ? (
                      <p className="text-[var(--fc-ink-secondary)]">
                        <strong className="font-medium text-[var(--fc-ink)]">Win:</strong> {r.winsHighlight}
                      </p>
                    ) : null}
                    {r.challengesNote ? (
                      <p className="text-[var(--fc-ink-secondary)]">
                        <strong className="font-medium text-[var(--fc-ink)]">Challenge:</strong> {r.challengesNote}
                      </p>
                    ) : null}
                    {r.nextWeekFocus ? (
                      <p className="text-[var(--fc-ink-secondary)]">
                        <strong className="font-medium text-[var(--fc-ink)]">Next week focus:</strong> {r.nextWeekFocus}
                      </p>
                    ) : null}
                    <p className="text-[var(--fc-ink-muted)]">{r.dataCoverageNote}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      {/* Academic Coach: Tally Check-Ins & Email/WhatsApp Communications */}
      {!queueLoading && queueTab === 'comms' && canCoach ? (
        <StaffCommsPanel
          user={user}
          cohortId={selectedCohortId}
          roster={studentMembers}
          weeks={deliveredWeeks}
        />
      ) : null}

      {/* Assessor: Cohort Submissions Queue */}
      {!queueLoading && queueTab === 'submissions' && canAssess ? (
        <div className="grid lg:grid-cols-[1.3fr_1fr] gap-6 items-start">
          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <h2 className="text-base font-semibold text-[var(--fc-ink)]">
              Submissions Review Queue ({submissions.length})
            </h2>
            {submissions.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">No submissions in this cohort yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--fc-border)] text-xs">
                {submissions.map((sub) => (
                  <li key={sub.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-0.5 max-w-xl">
                      <p className="text-sm font-semibold text-[var(--fc-ink)]">{sub.studentName}</p>
                      <p className="text-[var(--fc-ink-secondary)] font-mono">
                        {sub.status} · Attempt {sub.attemptNumber} · Activity {sub.activityId}
                      </p>
                      {sub.textResponse ? (
                        <p className="text-[var(--fc-ink-muted)] line-clamp-2">{sub.textResponse}</p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSubmission(sub);
                        setSubStatus(
                          sub.status === SubmissionStatus.SUBMITTED || sub.status === SubmissionStatus.RESUBMITTED
                            ? SubmissionStatus.UNDER_REVIEW
                            : sub.status,
                        );
                        setSubFeedback(sub.feedbackSummary ?? '');
                      }}
                      className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                    >
                      Evaluate
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <aside className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Assessor Feedback</h3>
            {selectedSubmission ? (
              <form onSubmit={handleSaveSubmissionReview} className="space-y-3 text-xs">
                <p className="font-medium text-[var(--fc-ink)]">{selectedSubmission.studentName}</p>
                {selectedSubmission.textResponse ? (
                  <div className="p-3 bg-[var(--fc-surface-muted)] border border-[var(--fc-border)] rounded text-[var(--fc-ink)] whitespace-pre-wrap max-h-40 overflow-y-auto">
                    {selectedSubmission.textResponse}
                  </div>
                ) : null}
                <div>
                  <label className="block text-[var(--fc-ink-muted)] mb-1">Review Status</label>
                  <select
                    value={subStatus}
                    onChange={(e) => setSubStatus(e.target.value as SubmissionStatus)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value={SubmissionStatus.UNDER_REVIEW}>Under review</option>
                    <option value={SubmissionStatus.FEEDBACK_AVAILABLE}>Feedback available</option>
                    <option value={SubmissionStatus.REVISION_REQUESTED}>Revision requested</option>
                    <option value={SubmissionStatus.ACCEPTED}>Accepted</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[var(--fc-ink-muted)] mb-1">Feedback Summary</label>
                  <textarea
                    rows={3}
                    value={subFeedback}
                    onChange={(e) => setSubFeedback(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    placeholder="Provide rubric-grounded feedback..."
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-50"
                >
                  Save Feedback
                </button>
              </form>
            ) : (
              <p className="text-xs text-[var(--fc-ink-muted)]">Select a submission to review.</p>
            )}
          </aside>
        </div>
      ) : null}

      {/* Facilitator / Academic Coach: Published Live Sessions Attendance & Follow-Up */}
      {!queueLoading && queueTab === 'sessions' && canFacilitate ? (
        <div className="space-y-6">
          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[var(--fc-ink)]">FIRST CLASS LIVE Sessions</h2>
                <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                  Schedule, host native live classes, and review verified attendance telemetry.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {sessions.length > 0 ? (
                  <select
                    value={selectedSessionId}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                    className="px-3 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    {sessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} ({s.scheduledAt.slice(0, 10)}) · {s.status}
                      </option>
                    ))}
                  </select>
                ) : null}
                <button
                  type="button"
                  onClick={() => setShowScheduleForm((v) => !v)}
                  className="px-3 py-1.5 text-xs font-semibold border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded-md hover:bg-[var(--fc-surface-tint)] cursor-pointer"
                >
                  {showScheduleForm ? 'Cancel' : 'Schedule Live Class'}
                </button>
              </div>
            </div>

            {showScheduleForm ? (
              <form
                onSubmit={(e) => void handleCreateCoachSession(e)}
                className="rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] p-4 space-y-3"
              >
                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Week</label>
                    <select
                      value={coachSessionDraft.weekId || deliveredWeeks[0]?.weekId || ''}
                      onChange={(e) => setCoachSessionDraft((p) => ({ ...p, weekId: e.target.value }))}
                      className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                    >
                      {deliveredWeeks.map((w) => (
                        <option key={w.weekId} value={w.weekId}>
                          Week {w.weekNumber}: {w.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Module (optional)</label>
                    <select
                      value={coachSessionDraft.moduleId}
                      onChange={(e) => setCoachSessionDraft((p) => ({ ...p, moduleId: e.target.value }))}
                      className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                    >
                      <option value="">All modules</option>
                      <option value="mod_1">Module 1</option>
                      <option value="mod_2">Module 2</option>
                      <option value="mod_3">Module 3</option>
                      <option value="mod_4">Module 4</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Topic (optional)</label>
                    <input
                      value={coachSessionDraft.topic}
                      onChange={(e) => setCoachSessionDraft((p) => ({ ...p, topic: e.target.value }))}
                      placeholder="e.g. Exam Revision"
                      className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                    />
                  </div>
                </div>
                <div className="grid sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Class title</label>
                    <input
                      required
                      value={coachSessionDraft.title}
                      onChange={(e) => setCoachSessionDraft((p) => ({ ...p, title: e.target.value }))}
                      placeholder="Live Academic Revision Session"
                      className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Duration (min)</label>
                    <input
                      type="number"
                      min={5}
                      max={600}
                      value={coachSessionDraft.durationMinutes}
                      onChange={(e) =>
                        setCoachSessionDraft((p) => ({ ...p, durationMinutes: Number(e.target.value) }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                    />
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Date &amp; time</label>
                    <input
                      type="datetime-local"
                      required
                      value={coachSessionDraft.scheduledAt}
                      onChange={(e) => setCoachSessionDraft((p) => ({ ...p, scheduledAt: e.target.value }))}
                      className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Materials URL (optional)</label>
                    <input
                      value={coachSessionDraft.materialsUrl}
                      onChange={(e) => setCoachSessionDraft((p) => ({ ...p, materialsUrl: e.target.value }))}
                      placeholder="https://..."
                      className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                    />
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={coachSessionDraft.objectives}
                  onChange={(e) => setCoachSessionDraft((p) => ({ ...p, objectives: e.target.value }))}
                  placeholder="Learning objectives..."
                  className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-3 text-xs text-[var(--fc-ink-secondary)]">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={coachSessionDraft.allowParticipantMic}
                        onChange={(e) =>
                          setCoachSessionDraft((p) => ({ ...p, allowParticipantMic: e.target.checked }))
                        }
                      />
                      Student mic on
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={coachSessionDraft.allowParticipantScreenShare}
                        onChange={(e) =>
                          setCoachSessionDraft((p) => ({ ...p, allowParticipantScreenShare: e.target.checked }))
                        }
                      />
                      Student screen share
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={coachSessionDraft.isPublished}
                        onChange={(e) => setCoachSessionDraft((p) => ({ ...p, isPublished: e.target.checked }))}
                      />
                      Publish now
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-1.5 rounded bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    Save Live Class
                  </button>
                </div>
              </form>
            ) : null}

            {!selectedSessionId ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">No live sessions scheduled for this cohort yet.</p>
            ) : (
              <div className="space-y-5">
                {(() => {
                  const activeSess = sessions.find((s) => s.id === selectedSessionId);
                  if (!activeSess) return null;
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] p-4">
                      <div>
                        <p className="text-sm font-semibold text-[var(--fc-ink)]">{activeSess.title}</p>
                        <p className="text-xs text-[var(--fc-ink-muted)]">
                          {activeSess.scheduledAt.replace('T', ' ')} · {activeSess.durationMinutes} min · Status: {activeSess.status}
                          {activeSess.moduleId ? ` · ${activeSess.moduleId.toUpperCase()}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {activeSess.status !== 'completed' && activeSess.status !== 'cancelled' ? (
                          <button
                            type="button"
                            onClick={() => setHostingSession(activeSess)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] text-xs font-semibold cursor-pointer"
                          >
                            <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                            {activeSess.status === 'live' ? 'Rejoin Live Classroom' : 'Host Live Classroom'}
                          </button>
                        ) : null}
                        {activeSess.status !== 'cancelled' && activeSess.status !== 'completed' ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void updateLiveSessionStatus({
                                cohortId: selectedCohortId,
                                sessionId: activeSess.id,
                                status: 'cancelled',
                                actorUid: user.uid,
                                actorEmail: user.email,
                              }).then(() => loadCohortQueues(selectedCohortId))
                            }
                            className="px-3 py-1.5 rounded border border-[var(--fc-border-strong)] text-xs text-[var(--fc-ink-secondary)] cursor-pointer"
                          >
                            Cancel class
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })()}

                <LiveAttendanceLedgerPanel
                  cohortId={selectedCohortId}
                  sessionId={selectedSessionId}
                  actor={user}
                />

                <div className="grid lg:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Mark Attendance (Separate from Mastery)</h3>
                  {studentMembers.length === 0 ? (
                    <p className="text-xs text-[var(--fc-ink-muted)]">No active students enrolled in this cohort.</p>
                  ) : (
                    <ul className="divide-y divide-[var(--fc-border)] text-xs">
                      {studentMembers.map((st) => (
                        <li key={st.userId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-[var(--fc-ink)]">{st.displayName}</span>
                          <div className="flex gap-1.5">
                            {(['present', 'late', 'absent', 'excused'] as AttendanceStatus[]).map((att) => (
                              <button
                                key={att}
                                type="button"
                                disabled={busy}
                                onClick={() => void handleMarkAttendance(st, att)}
                                className="px-2 py-1 border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer capitalize"
                              >
                                {att}
                              </button>
                            ))}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <form onSubmit={handleAppendFollowUp} className="space-y-3">
                  <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Append Session Follow-Up Note</h3>
                  <textarea
                    required
                    rows={4}
                    maxLength={500}
                    value={followUpText}
                    onChange={(e) => setFollowUpText(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    placeholder="Key takeaways, next actions, or resources from this live session (max 500 chars)..."
                  />
                  <button
                    type="submit"
                    disabled={busy || followUpText.trim().length < 2}
                    className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-50"
                  >
                    Append Follow-Up
                  </button>
                </form>
              </div>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {hostingSession ? (
        <FirstClassLiveRoom
          cohortId={selectedCohortId}
          session={hostingSession}
          user={user}
          canHost={true}
          onClose={() => setHostingSession(null)}
          onSessionChanged={() => void loadCohortQueues(selectedCohortId)}
        />
      ) : null}
    </div>
  );
}
