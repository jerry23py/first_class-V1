import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { type AiCoachBriefingResponse } from '../../domain/intelligenceEngine.ts';
import {
  listMyQuizAttempts,
  listMySubmissions,
} from '../../services/assessmentService.ts';
import { listDeliveredBlocks } from '../../services/firestoreService.ts';
import {
  listMyAiCoachLogs,
  listMyInterventions,
  requestAiCoachBriefing,
  saveAiCoachLog,
} from '../../services/intelligenceService.ts';
import {
  listLiveSessionsForCohort,
  listMyAttendanceForSession,
} from '../../services/livePodsService.ts';
import {
  INTERVENTION_SIGNAL_LABELS,
  INTERVENTION_STATUS_LABELS,
  INTERVENTION_TYPE_LABELS,
  MetricStatus,
  type AiCoachLog,
  type AssignmentSubmission,
  type AttendanceRecord,
  type CompletionRecord,
  type DeliveredBlock,
  type DeliveredWeek,
  type InterventionRecord,
  type LiveSession,
  type MasteryRecord,
  type MetricDefinition,
  type QuizAttempt,
  type UserProfile,
} from '../../types/domain.ts';

interface StudentIntelligencePanelProps {
  user: UserProfile;
  cohortId: string;
  weeks: DeliveredWeek[];
  blocks: DeliveredBlock[];
  completions: CompletionRecord[];
  mastery: MasteryRecord[];
  metrics: MetricDefinition[];
}

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'object' && ts !== null) {
    const maybe = ts as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof maybe.toMillis === 'function') {
      return maybe.toMillis();
    }
    if (typeof maybe.seconds === 'number') {
      return maybe.seconds * 1000 + Math.floor((maybe.nanoseconds ?? 0) / 1e6);
    }
  }
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function formatDate(ts: unknown): string {
  const ms = toMillis(ts);
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatAttendanceSummary(
  sessions: LiveSession[],
  attendance: AttendanceRecord[],
): string {
  if (sessions.length === 0) {
    return 'No published live sessions scheduled for this cohort yet.';
  }
  if (attendance.length === 0) {
    return `0 attendance record(s) logged across ${sessions.length} published live session(s).`;
  }
  const counts = { present: 0, late: 0, absent: 0, excused: 0 };
  for (const r of attendance) {
    counts[r.status] += 1;
  }
  return `${attendance.length} of ${sessions.length} session(s) recorded: ${counts.present} present, ${counts.late} late, ${counts.absent} absent, ${counts.excused} excused.`;
}

export function StudentIntelligencePanel({
  user,
  cohortId,
  weeks,
  blocks,
  completions,
  mastery,
  metrics,
}: StudentIntelligencePanelProps) {
  const [subTab, setSubTab] = useState<'ai_coach' | 'interventions'>('ai_coach');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [interventions, setInterventions] = useState<InterventionRecord[]>([]);
  const [aiLogs, setAiLogs] = useState<AiCoachLog[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);
  const [quizAttempts, setQuizAttempts] = useState<QuizAttempt[]>([]);
  const [liveSessions, setLiveSessions] = useState<LiveSession[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);

  // AI Coach state
  const [focusQuestion, setFocusQuestion] = useState('');
  const [latestBriefing, setLatestBriefing] = useState<AiCoachBriefingResponse | null>(null);
  const [coachBusy, setCoachBusy] = useState(false);
  const [coachError, setCoachError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [intvAll, logsAll, subs, attempts, sessions] = await Promise.all([
        listMyInterventions(user.uid),
        listMyAiCoachLogs(user.uid),
        listMySubmissions(user.uid, cohortId),
        listMyQuizAttempts(user.uid, cohortId),
        listLiveSessionsForCohort(cohortId, false),
      ]);

      const attResults = await Promise.all(
        sessions.map((s) => listMyAttendanceForSession(cohortId, s.id, user.uid)),
      );
      const presentAtt = attResults.filter((r): r is AttendanceRecord => r !== null);

      setInterventions(
        intvAll
          .filter((i) => i.cohortId === cohortId)
          .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt)),
      );
      setAiLogs(
        logsAll
          .filter((l) => l.cohortId === cohortId)
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)),
      );
      setSubmissions(subs);
      setQuizAttempts(attempts);
      setLiveSessions(sessions);
      setAttendanceRecords(presentAtt);
    } catch (err) {
      console.error('Failed to load academic coach workspace:', err);
      setErrorMsg('Unable to load your academic coach records right now.');
    } finally {
      setLoading(false);
    }
  }, [cohortId, user.uid]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const cohortMastery = useMemo(
    () => mastery.filter((m) => m.cohortId === cohortId),
    [mastery, cohortId],
  );

  const openInterventionsCount = useMemo(
    () =>
      interventions.filter(
        (i) => i.status === 'open' || i.status === 'in_review' || i.status === 'in_progress',
      ).length,
    [interventions],
  );

  const unavailableMetrics = useMemo(
    () =>
      metrics
        .filter((m) => m.status !== MetricStatus.APPROVED)
        .map((m) => `${m.name} (${m.missingDataLabel})`)
        .slice(0, 25),
    [metrics],
  );

  const attendanceSummary = useMemo(
    () => formatAttendanceSummary(liveSessions, attendanceRecords),
    [liveSessions, attendanceRecords],
  );

  const handleRequestAiBriefing = async (e: React.FormEvent) => {
    e.preventDefault();
    setCoachBusy(true);
    setCoachError(null);
    setNoticeMsg(null);
    try {
      const targetWeek = weeks[0] ?? null;
      const weekLabel = targetWeek
        ? `Week ${targetWeek.weekNumber}: ${targetWeek.title}`
        : 'Current cohort progress';

      const targetBlocks =
        targetWeek && blocks.every((b) => b.weekId === targetWeek.weekId) && blocks.length > 0
          ? blocks
          : targetWeek
            ? await listDeliveredBlocks(cohortId, targetWeek.weekId, false)
            : [];
      const requiredIds = new Set(targetBlocks.filter((b) => b.required).map((b) => b.blockId));
      const completedCount = targetWeek
        ? completions.filter(
            (c) => c.weekId === targetWeek.weekId && (requiredIds.size === 0 || requiredIds.has(c.blockId)),
          ).length
        : completions.length;

      const citedIdSet = new Set<string>();
      for (const c of completions) citedIdSet.add(c.id);
      for (const s of submissions) citedIdSet.add(s.id);
      for (const q of quizAttempts) citedIdSet.add(q.id);
      for (const m of cohortMastery) citedIdSet.add(m.id);
      for (const a of attendanceRecords) citedIdSet.add(a.id);
      for (const i of interventions) citedIdSet.add(i.id);
      const citedRecordIds = Array.from(citedIdSet).slice(0, 40);

      const briefing = await requestAiCoachBriefing({
        cohortId,
        focusQuestion: focusQuestion.trim() || undefined,
        context: {
          weekLabel,
          contentCompletedCount: completedCount,
          contentRequiredCount: requiredIds.size,
          assignmentsSubmittedCount: submissions.filter((s) => s.status !== 'draft').length,
          quizAttemptsCount: quizAttempts.length,
          masteryRecords: cohortMastery.slice(0, 25).map((m) => ({
            id: m.id,
            competencyCode: m.competencyCode,
            status: m.status,
          })),
          attendanceSummary,
          studyTasksCompletedCount: 0,
          studyTasksTotalCount: 0,
          openInterventionsCount,
          unavailableMetrics,
          citedRecordIds,
        },
      });

      setLatestBriefing(briefing);
      await saveAiCoachLog({
        userId: user.uid,
        cohortId,
        focusQuestion: focusQuestion.trim() || undefined,
        briefing,
      });
      const updatedLogs = await listMyAiCoachLogs(user.uid);
      setAiLogs(
        updatedLogs
          .filter((l) => l.cohortId === cohortId)
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)),
      );
      setFocusQuestion('');
      setNoticeMsg('Grounded AI Academic Coach briefing generated and saved to your audit log.');
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to reach the AI Academic Coach server endpoint.';
      setCoachError(msg);
    } finally {
      setCoachBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg animate-pulse" />
        <div className="h-48 bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Summary Strip */}
      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-[var(--fc-ink-muted)]">Coaching &amp; Support</p>
          <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-0.5">
            Academic Coach
          </h2>
          <p className="text-xs text-[var(--fc-ink-muted)] mt-1 max-w-2xl leading-relaxed">
            Request grounded briefings based on your verified cohort records and review any active academic interventions flagged for human follow-up.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-6 text-right tabular-nums">
          <div>
            <p className="text-[11px] text-[var(--fc-ink-muted)]">AI briefings</p>
            <p className="text-base font-semibold text-[var(--fc-ink)]">{aiLogs.length}</p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--fc-ink-muted)]">Open interventions</p>
            <p className="text-base font-semibold text-[var(--fc-ink)]">{openInterventionsCount}</p>
          </div>
        </div>
      </div>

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

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1 border-b border-[var(--fc-border)] pb-2">
        {[
          { key: 'ai_coach', label: 'AI Academic Coach', icon: Sparkles },
          { key: 'interventions', label: 'Interventions', icon: ShieldAlert },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setSubTab(tab.key as typeof subTab)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[var(--fc-surface-tint)] text-[var(--fc-accent-text)]'
                  : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-canvas)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Sub-tab 1: Server-Side AI Academic Coach */}
      {subTab === 'ai_coach' ? (
        <div className="space-y-6">
          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-5">
            <div className="border-b border-[var(--fc-border)] pb-3">
              <h3 className="text-base font-semibold text-[var(--fc-ink)] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--fc-accent-text)]" />
                AI Academic Coach
              </h3>
              <p className="text-xs text-[var(--fc-ink-muted)] mt-1 leading-relaxed max-w-2xl">
                Runs server-side with your verified session and only sends bounded summaries of your authorized cohort records. Observations are separated from recommendations, citations reference real record IDs, and every briefing is saved to an immutable audit log.
              </p>
            </div>

            <form onSubmit={handleRequestAiBriefing} className="space-y-3">
              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)]">
                Optional focus question for this briefing
              </label>
              <textarea
                value={focusQuestion}
                onChange={(e) => setFocusQuestion(e.target.value)}
                rows={2}
                maxLength={500}
                placeholder="e.g., Based on my current week progress and study tasks, what should I prioritize next?"
                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[11px] text-[var(--fc-ink-muted)] font-mono">
                  {unavailableMetrics.length} unconfigured metric(s) disclosed as unavailable · {attendanceSummary}
                </p>
                <button
                  type="submit"
                  disabled={coachBusy}
                  className="px-4 py-2 text-sm font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:opacity-95 disabled:opacity-50 cursor-pointer transition-opacity"
                >
                  {coachBusy ? 'Generating briefing...' : 'Generate Grounded Briefing'}
                </button>
              </div>
            </form>

            {coachError ? (
              <div className="p-4 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)]" role="alert">
                {coachError}
              </div>
            ) : null}

            {latestBriefing ? (
              <div className="border border-[var(--fc-border)] rounded-md p-5 bg-[var(--fc-surface-muted)] space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--fc-border)] pb-3">
                  <h4 className="text-base font-semibold text-[var(--fc-ink)]">
                    {latestBriefing.headline}
                  </h4>
                  <span className="text-[11px] font-mono text-[var(--fc-ink-muted)]">
                    {latestBriefing.model} · {latestBriefing.promptVersion}
                  </span>
                </div>

                <div className="grid md:grid-cols-2 gap-5">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[var(--fc-accent-text)]">Observations (Evidence)</p>
                    {latestBriefing.observations.length === 0 ? (
                      <p className="text-xs text-[var(--fc-ink-muted)]">No observations returned.</p>
                    ) : (
                      <ul className="list-disc pl-4 space-y-1.5 text-sm text-[var(--fc-ink)]">
                        {latestBriefing.observations.map((obs, idx) => (
                          <li key={idx}>{obs}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[var(--fc-accent-text)]">Recommendations (Next Steps)</p>
                    {latestBriefing.recommendations.length === 0 ? (
                      <p className="text-xs text-[var(--fc-ink-muted)]">No recommendations returned.</p>
                    ) : (
                      <ul className="list-disc pl-4 space-y-1.5 text-sm text-[var(--fc-ink)]">
                        {latestBriefing.recommendations.map((rec, idx) => (
                          <li key={idx}>{rec}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed border-t border-[var(--fc-border)] pt-3">
                  <strong className="font-medium">Uncertainty &amp; limitations:</strong>{' '}
                  {latestBriefing.uncertaintyNote}
                </p>

                {latestBriefing.citedRecordIds.length > 0 ? (
                  <p className="text-[11px] font-mono text-[var(--fc-ink-muted)]">
                    Cited records: {latestBriefing.citedRecordIds.join(', ')}
                  </p>
                ) : null}

                {latestBriefing.requiresHumanReview ? (
                  <p className="text-xs text-[var(--fc-warn-ink)]">
                    This briefing involves an open intervention or high-impact academic step and is flagged for human coach/assessor review.
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>

          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <div className="flex items-baseline justify-between border-b border-[var(--fc-border)] pb-3">
              <h3 className="text-base font-semibold text-[var(--fc-ink)]">Saved Briefing Audit Log</h3>
              <span className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                {aiLogs.length} immutable record(s)
              </span>
            </div>

            {aiLogs.length === 0 ? (
              <p className="text-sm text-[var(--fc-ink-muted)]">
                No AI Academic Coach briefings have been saved yet for this cohort.
              </p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {aiLogs.map((log) => (
                  <article key={log.id} className="py-4 space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h4 className="text-sm font-semibold text-[var(--fc-ink)]">{log.headline}</h4>
                      <span className="text-[11px] font-mono text-[var(--fc-ink-muted)] tabular-nums">
                        {formatDate(log.createdAt)} · {log.model} · {log.promptVersion}
                      </span>
                    </div>
                    {log.focusQuestion ? (
                      <p className="text-xs text-[var(--fc-ink-muted)]">
                        Prompt: {log.focusQuestion}
                      </p>
                    ) : null}
                    <p className="text-xs text-[var(--fc-ink-secondary)]">
                      <strong className="font-medium">Observations:</strong> {log.observations.join(' · ') || 'None'}
                    </p>
                    <p className="text-xs text-[var(--fc-ink-secondary)]">
                      <strong className="font-medium">Recommendations:</strong> {log.recommendations.join(' · ') || 'None'}
                    </p>
                    <p className="text-[11px] text-[var(--fc-ink-muted)]">
                      Uncertainty: {log.uncertaintyNote}
                    </p>
                    {log.citedRecordIds.length > 0 ? (
                      <p className="text-[11px] font-mono text-[var(--fc-ink-muted)]">
                        Citations: {log.citedRecordIds.join(', ')}
                      </p>
                    ) : null}
                    {log.requiresHumanReview ? (
                      <p className="text-[11px] text-[var(--fc-warn-ink)]">Flagged for human review.</p>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* Sub-tab 2: Student's Own Interventions */}
      {subTab === 'interventions' ? (
        <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
          <div className="border-b border-[var(--fc-border)] pb-3">
            <h3 className="text-base font-semibold text-[var(--fc-ink)]">My Academic Interventions</h3>
            <p className="text-xs text-[var(--fc-ink-muted)] mt-1 leading-relaxed">
              Records distinguish verified risk detections from insufficient information. Missing records alone never establish academic risk.
            </p>
          </div>

          {interventions.length === 0 ? (
            <p className="text-sm text-[var(--fc-ink-muted)] py-4">
              No intervention records exist for your account in this cohort.
            </p>
          ) : (
            <div className="divide-y divide-[var(--fc-border)]">
              {interventions.map((item) => (
                <article key={item.id} className="py-4 space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="text-sm font-semibold text-[var(--fc-ink)]">
                      {INTERVENTION_SIGNAL_LABELS[item.signalType]} — {INTERVENTION_TYPE_LABELS[item.interventionType]}
                    </h4>
                    <span className="text-xs font-mono text-[var(--fc-ink-muted)]">
                      {INTERVENTION_STATUS_LABELS[item.status]} ·{' '}
                      {item.detectionOutcome === 'risk_detected'
                        ? 'Risk detected'
                        : 'Insufficient information'}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--fc-ink)] leading-relaxed">
                    <strong className="font-medium">Evidence:</strong> {item.evidenceSummary}
                  </p>
                  <p className="text-xs text-[var(--fc-ink)] leading-relaxed">
                    <strong className="font-medium">Recommended action:</strong> {item.recommendedAction}
                  </p>
                  {item.reviewNote ? (
                    <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed">
                      <strong className="font-medium">Staff review note:</strong> {item.reviewNote}
                    </p>
                  ) : null}
                  {item.requiresHumanReview ? (
                    <p className="text-xs text-[var(--fc-warn-ink)]">
                      Flagged for authorized human coach or assessor review before high-impact action.
                    </p>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
