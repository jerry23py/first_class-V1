import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Mail,
  MessageCircle,
  Send,
} from 'lucide-react';
import {
  buildWeeklyReportMailtoHref,
  buildWeeklyReportPayload,
  buildWeeklyReportWhatsAppHref,
  formatWeeklyReportShareText,
  isSafeHttpsFormUrl,
  WEEKLY_REPORT_QUESTIONS,
  weeklyBaselineInputSchema,
} from '../../domain/intelligenceEngine.ts';
import {
  listMyQuizAttempts,
  listMySubmissions,
} from '../../services/assessmentService.ts';
import { listDeliveredBlocks } from '../../services/firestoreService.ts';
import {
  fetchCommsStatus,
  syncMyCommsPreferences,
} from '../../services/commsService.ts';
import {
  listMyInterventions,
  listMyWeeklyReports,
  saveWeeklyReport,
} from '../../services/intelligenceService.ts';
import {
  listLiveSessionsForCohort,
  listMyAttendanceForSession,
} from '../../services/livePodsService.ts';
import {
  CURRICULUM_COMPLETED_LABELS,
  WEEKLY_REPORT_DELIVERY_LABELS,
  WEEKLY_REPORT_FORM_PROVIDER_LABELS,
  type AssignmentSubmission,
  type AttendanceRecord,
  type CommsIntegrationStatus,
  type CompletionRecord,
  type DeliveredWeek,
  type InterventionRecord,
  type LiveSession,
  type MasteryRecord,
  type MetricDefinition,
  type QuizAttempt,
  type UserProfile,
  type WeeklyReport,
  type WeeklyReportDeliveryChannel,
  type WeeklyReportFormProvider,
} from '../../types/domain.ts';

interface StudentWeeklyReportsPanelProps {
  user: UserProfile;
  cohortId: string;
  weeks: DeliveredWeek[];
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

function defaultDeliveryTarget(
  channel: WeeklyReportDeliveryChannel,
  email: string,
  phone: string,
): string {
  if (channel === 'email') return email;
  if (channel === 'whatsapp') return phone;
  if (channel === 'both') {
    return [email, phone].filter(Boolean).join(' · ');
  }
  return '';
}

export function StudentWeeklyReportsPanel({
  user,
  cohortId,
  weeks,
  completions,
  mastery,
  metrics,
}: StudentWeeklyReportsPanelProps) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [reports, setReports] = useState<WeeklyReport[]>([]);
  const [interventions, setInterventions] = useState<InterventionRecord[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);
  const [quizAttempts, setQuizAttempts] = useState<QuizAttempt[]>([]);
  const [liveSessions, setLiveSessions] = useState<LiveSession[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);

  const [selectedWeekId, setSelectedWeekId] = useState(weeks[0]?.weekId ?? '');
  const [formProvider, setFormProvider] = useState<WeeklyReportFormProvider>('tally');
  const [formUrl, setFormUrl] = useState('');
  const [deliveryChannel, setDeliveryChannel] = useState<WeeklyReportDeliveryChannel>(() =>
    user.phoneNumber ? 'both' : 'email',
  );
  const [deliveryTarget, setDeliveryTarget] = useState<string>(() =>
    defaultDeliveryTarget(user.phoneNumber ? 'both' : 'email', user.email ?? '', user.phoneNumber ?? ''),
  );
  const [emailConsent, setEmailConsent] = useState(true);
  const [whatsappConsent, setWhatsappConsent] = useState(Boolean(user.phoneNumber));
  const [whatsappNumber, setWhatsappNumber] = useState(user.phoneNumber ?? '');
  const [commsStatus, setCommsStatus] = useState<CommsIntegrationStatus | null>(null);

  useEffect(() => {
    const fallback = weeks[0]?.weekId ?? '';
    setSelectedWeekId((prev) => (weeks.some((w) => w.weekId === prev) ? prev : fallback));
  }, [weeks]);

  useEffect(() => {
    void fetchCommsStatus()
      .then((st) => {
        setCommsStatus(st);
        if (st.tallyWeeklyFormUrl) {
          setFormUrl((prev) => prev || st.tallyWeeklyFormUrl);
        }
      })
      .catch(() => {
        setCommsStatus(null);
      });
  }, []);

  const handleChannelChange = (next: WeeklyReportDeliveryChannel) => {
    setDeliveryChannel(next);
    setDeliveryTarget(defaultDeliveryTarget(next, user.email ?? '', user.phoneNumber ?? ''));
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [repAll, intvAll, subs, attempts, sessions] = await Promise.all([
        listMyWeeklyReports(user.uid),
        listMyInterventions(user.uid),
        listMySubmissions(user.uid, cohortId),
        listMyQuizAttempts(user.uid, cohortId),
        listLiveSessionsForCohort(cohortId, false),
      ]);

      const attResults = await Promise.all(
        sessions.map((s) => listMyAttendanceForSession(cohortId, s.id, user.uid)),
      );
      const sortedReports = repAll
        .filter((r) => r.cohortId === cohortId)
        .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));

      setAttendanceRecords(attResults.filter((r): r is AttendanceRecord => r !== null));
      setReports(sortedReports);
      setInterventions(intvAll.filter((i) => i.cohortId === cohortId));
      setSubmissions(subs);
      setQuizAttempts(attempts);
      setLiveSessions(sessions);

      const latestWithForm = sortedReports.find((r) => r.formUrl && isSafeHttpsFormUrl(r.formUrl));
      if (latestWithForm) {
        setFormUrl((prev) => prev || latestWithForm.formUrl || '');
        if (latestWithForm.formProvider) {
          setFormProvider(latestWithForm.formProvider);
        }
      }
    } catch (err) {
      console.error('Failed to load weekly reports:', err);
      setErrorMsg('Unable to load your weekly report records right now.');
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

  const selectedWeek = useMemo(
    () => weeks.find((w) => w.weekId === selectedWeekId) ?? null,
    [weeks, selectedWeekId],
  );

  const validFormUrl = isSafeHttpsFormUrl(formUrl) ? formUrl.trim() : '';

  const draftShareReport = useMemo(
    () => ({
      weekLabel: selectedWeek
        ? `Week ${selectedWeek.weekNumber}: ${selectedWeek.title}`
        : 'Current Week',
      formProvider,
      formUrl: validFormUrl || undefined,
      contentCompletedCount: selectedWeek
        ? completions.filter((c) => c.weekId === selectedWeek.weekId).length
        : 0,
      contentRequiredCount: 0,
      assignmentsSubmittedCount: selectedWeek
        ? submissions.filter((s) => s.weekId === selectedWeek.weekId && s.status !== 'draft').length
        : 0,
      quizAttemptsCount: selectedWeek
        ? quizAttempts.filter((q) => q.weekId === selectedWeek.weekId).length
        : 0,
      deliveryChannel,
    }),
    [selectedWeek, formProvider, validFormUrl, completions, submissions, quizAttempts, deliveryChannel],
  );

  const handleSaveDeliveryPreference = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);

    if (!selectedWeek) {
      setErrorMsg('Select a released week before saving your weekly report setup.');
      return;
    }

    const check = weeklyBaselineInputSchema.safeParse({
      weekId: selectedWeek.weekId,
      formProvider,
      formUrl: formUrl.trim() || undefined,
      deliveryChannel,
      deliveryTarget: deliveryTarget.trim() || undefined,
    });

    if (!check.success) {
      setErrorMsg(check.error.issues[0]?.message || 'Please check your form link and delivery details.');
      return;
    }

    setBusy(true);
    try {
      const weekBlocks = await listDeliveredBlocks(cohortId, selectedWeek.weekId, false);
      const requiredBlockIds = new Set(weekBlocks.filter((b) => b.required).map((b) => b.blockId));
      const completedForWeek = completions.filter(
        (c) =>
          c.weekId === selectedWeek.weekId &&
          (requiredBlockIds.size === 0 || requiredBlockIds.has(c.blockId)),
      );
      const weekSessionIds = new Set(
        liveSessions.filter((s) => s.weekId === selectedWeek.weekId).map((s) => s.id),
      );
      const weekAttendanceCount = attendanceRecords.filter((a) =>
        weekSessionIds.has(a.sessionId),
      ).length;

      const payload = buildWeeklyReportPayload({
        userId: user.uid,
        cohortId,
        weekId: selectedWeek.weekId,
        weekLabel: `Week ${selectedWeek.weekNumber}: ${selectedWeek.title}`,
        contentCompletedCount: completedForWeek.length,
        contentRequiredCount: requiredBlockIds.size,
        assignmentsSubmittedCount: submissions.filter(
          (s) => s.weekId === selectedWeek.weekId && s.status !== 'draft',
        ).length,
        quizAttemptsCount: quizAttempts.filter((q) => q.weekId === selectedWeek.weekId).length,
        masteryStatuses: cohortMastery.map((m) => m.status),
        attendanceRecordedCount: weekAttendanceCount,
        studyTasksCompletedCount: 0,
        studyTasksTotalCount: 0,
        openInterventionsCount,
        metrics,
        formProvider: check.data.formProvider,
        formUrl: check.data.formUrl,
        deliveryChannel: check.data.deliveryChannel,
        deliveryTarget: check.data.deliveryTarget,
        deliveryStatus: 'saved_pending_provider',
        createdBy: user.uid,
      });

      await saveWeeklyReport(payload);

      // Sync owner-authenticated contact consent to the server store so Academic Coaches
      // can dispatch weekly check-ins without exposing student PII in Firestore cohort docs.
      const resolvedPhone =
        whatsappNumber.trim() ||
        (check.data.deliveryChannel === 'whatsapp' ? check.data.deliveryTarget?.trim() : '') ||
        user.phoneNumber ||
        undefined;
      let syncNote = '';
      try {
        await syncMyCommsPreferences({
          cohortId,
          displayName: user.displayName,
          phoneNumber: resolvedPhone,
          emailEnabled: emailConsent && (check.data.deliveryChannel === 'email' || check.data.deliveryChannel === 'both'),
          whatsappEnabled:
            whatsappConsent && (check.data.deliveryChannel === 'whatsapp' || check.data.deliveryChannel === 'both'),
        });
      } catch {
        syncNote = ' Communication consent sync could not complete right now—please retry when online.';
      }

      const updated = await listMyWeeklyReports(user.uid);
      setReports(
        updated
          .filter((r) => r.cohortId === cohortId)
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)),
      );
      const automatedReady = Boolean(commsStatus?.whatsappConfigured || commsStatus?.emailConfigured);
      setNoticeMsg(
        automatedReady
          ? `Saved ${WEEKLY_REPORT_FORM_PROVIDER_LABELS[check.data.formProvider]} weekly report preference. Automated WhatsApp (Twilio) delivery is active when you opt in below.${syncNote}`
          : `Saved ${WEEKLY_REPORT_FORM_PROVIDER_LABELS[check.data.formProvider]} weekly report preference. Automated WhatsApp (Twilio) awaits credentials—use Email, WhatsApp, or Copy to send the form link right now.${syncNote}`,
      );
    } catch (err) {
      console.error('Failed to save weekly report preference:', err);
      setErrorMsg('Unable to save your weekly report setup right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (key: string, report: Parameters<typeof formatWeeklyReportShareText>[0]) => {
    try {
      await navigator.clipboard.writeText(formatWeeklyReportShareText(report, user.displayName));
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      setErrorMsg('Could not copy automatically. Select the text manually to copy.');
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg animate-pulse" />
        <div className="h-64 bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg animate-pulse" />
      </div>
    );
  }

  const draftEmailHref = buildWeeklyReportMailtoHref(
    draftShareReport,
    deliveryChannel === 'email' ? deliveryTarget || user.email : user.email,
    user.displayName,
  );
  const draftWhatsAppHref = buildWeeklyReportWhatsAppHref(
    draftShareReport,
    deliveryChannel === 'whatsapp' ? deliveryTarget || user.phoneNumber : user.phoneNumber,
    user.displayName,
  );

  return (
    <div className="space-y-6">
      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-[var(--fc-ink-muted)]">Weekly Learning Baseline</p>
          <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-0.5">
            Weekly Reports
          </h2>
          <p className="text-xs text-[var(--fc-ink-muted)] mt-1 max-w-2xl leading-relaxed">
            Weekly baseline check-in questions are delivered via Email or WhatsApp using Tally or Google Form. Save your preferred form link and destination below, or send the link immediately.
          </p>
        </div>
        <div className="text-right tabular-nums">
          <p className="text-[11px] text-[var(--fc-ink-muted)]">Reports logged</p>
          <p className="text-xl font-semibold text-[var(--fc-ink)]">{reports.length}</p>
        </div>
      </div>

      {errorMsg ? (
        <div
          className="p-4 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)]"
          role="alert"
        >
          {errorMsg}
        </div>
      ) : null}

      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-sm text-[var(--fc-forest-ink)]">
          {noticeMsg}
        </div>
      ) : null}

      <div className="grid lg:grid-cols-[430px_1fr] gap-6 items-start">
        <form
          onSubmit={handleSaveDeliveryPreference}
          className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-5"
        >
          <div className="border-b border-[var(--fc-border)] pb-3">
            <h3 className="text-base font-semibold text-[var(--fc-ink)]">
              Tally / Google Form Delivery
            </h3>
            <p className="text-xs text-[var(--fc-ink-muted)] mt-1 leading-relaxed">
              Choose how your weekly check-in questions are sent at the end of each week.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
              Week
            </label>
            <select
              value={selectedWeekId}
              onChange={(e) => setSelectedWeekId(e.target.value)}
              disabled={weeks.length === 0 || busy}
              required
              className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
            >
              {weeks.length === 0 ? (
                <option value="">No released weeks</option>
              ) : (
                weeks.map((w) => (
                  <option key={w.weekId} value={w.weekId}>
                    Week {w.weekNumber}: {w.title}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[var(--fc-ink-secondary)]">
              Form platform
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['tally', 'google_form'] as WeeklyReportFormProvider[]).map((provider) => {
                const active = formProvider === provider;
                return (
                  <button
                    key={provider}
                    type="button"
                    onClick={() => setFormProvider(provider)}
                    aria-pressed={active}
                    className={`py-2 px-3 text-xs font-semibold rounded-md border cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] border-[var(--fc-accent)]'
                        : 'bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] border-[var(--fc-border-strong)] hover:bg-[var(--fc-canvas)]'
                    }`}
                  >
                    {WEEKLY_REPORT_FORM_PROVIDER_LABELS[provider]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[var(--fc-ink-secondary)]">
              {WEEKLY_REPORT_FORM_PROVIDER_LABELS[formProvider]} link (HTTPS)
            </label>
            <input
              type="url"
              value={formUrl}
              onChange={(e) => setFormUrl(e.target.value)}
              maxLength={300}
              placeholder={
                formProvider === 'tally'
                  ? 'https://tally.so/r/your-form-id'
                  : 'https://docs.google.com/forms/d/e/...'
              }
              className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
            />
            {validFormUrl ? (
              <a
                href={validFormUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open {WEEKLY_REPORT_FORM_PROVIDER_LABELS[formProvider]}
              </a>
            ) : (
              <p className="text-[11px] text-[var(--fc-ink-muted)]">
                Paste your cohort&apos;s Tally or Google Form URL so it is included in your email/WhatsApp message.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[var(--fc-ink-secondary)]">
              Send questions via
            </label>
            <select
              value={deliveryChannel}
              onChange={(e) =>
                handleChannelChange(e.target.value as WeeklyReportDeliveryChannel)
              }
              className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
            >
              {(['email', 'whatsapp', 'both'] as WeeklyReportDeliveryChannel[]).map((ch) => (
                <option key={ch} value={ch}>
                  {WEEKLY_REPORT_DELIVERY_LABELS[ch]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[var(--fc-ink-secondary)]">
              {deliveryChannel === 'email'
                ? 'Email address'
                : deliveryChannel === 'whatsapp'
                  ? 'WhatsApp number'
                  : 'Email & WhatsApp destination'}
            </label>
            <input
              type="text"
              value={deliveryTarget}
              onChange={(e) => setDeliveryTarget(e.target.value)}
              maxLength={160}
              placeholder={deliveryChannel === 'email' ? 'you@example.com' : '+234...'}
              className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
            />
            <p className="text-[11px] text-[var(--fc-ink-muted)] leading-relaxed">
              {commsStatus?.whatsappConfigured
                ? 'Automated WhatsApp delivery (Twilio) is ready. Email uses the quick-link button below.'
                : 'Automated WhatsApp delivery (Twilio) awaits provider setup. Use the quick actions below to send or open the form link immediately.'}
            </p>
          </div>

          <div className="space-y-2 border-t border-[var(--fc-border)] pt-3 text-xs">
            <p className="font-medium text-[var(--fc-ink-secondary)]">
              Communication consent (stored securely on server)
            </p>
            <div className="flex flex-wrap gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--fc-ink)]">
                <input
                  type="checkbox"
                  checked={emailConsent}
                  onChange={(e) => setEmailConsent(e.target.checked)}
                />
                Email check-ins
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--fc-ink)]">
                <input
                  type="checkbox"
                  checked={whatsappConsent}
                  onChange={(e) => setWhatsappConsent(e.target.checked)}
                />
                WhatsApp check-ins
              </label>
            </div>
            {whatsappConsent ? (
              <input
                type="tel"
                value={whatsappNumber}
                onChange={(e) => setWhatsappNumber(e.target.value)}
                placeholder="WhatsApp number (+234...)"
                maxLength={32}
                className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
              />
            ) : null}
          </div>

          <div className="border-t border-[var(--fc-border)] pt-3 space-y-2">
            <p className="text-xs font-medium text-[var(--fc-ink-secondary)]">
              Questions included in the weekly form
            </p>
            <ul className="list-disc pl-4 space-y-1 text-xs text-[var(--fc-ink-muted)]">
              {WEEKLY_REPORT_QUESTIONS.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </div>

          <div className="flex flex-wrap gap-2">
            <a
              href={draftEmailHref}
              className="flex-1 min-w-[100px] inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] hover:bg-[var(--fc-canvas)] transition-colors"
            >
              <Mail className="w-3.5 h-3.5" />
              Email
            </a>
            <a
              href={draftWhatsAppHref}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 min-w-[100px] inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] hover:bg-[var(--fc-canvas)] transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp
            </a>
            <button
              type="button"
              onClick={() => void handleCopy('draft', draftShareReport)}
              className="flex-1 min-w-[100px] inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] hover:bg-[var(--fc-canvas)] cursor-pointer transition-colors"
            >
              {copiedKey === 'draft' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[var(--fc-forest-ink)]" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </>
              )}
            </button>
          </div>

          <button
            type="submit"
            disabled={busy || weeks.length === 0}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:opacity-95 disabled:opacity-50 cursor-pointer transition-opacity"
          >
            <Send className="w-4 h-4" />
            {busy ? 'Saving record...' : 'Save Weekly Report Setup'}
          </button>
        </form>

        <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
          <div className="flex items-baseline justify-between border-b border-[var(--fc-border)] pb-3">
            <div>
              <h3 className="text-base font-semibold text-[var(--fc-ink)]">Weekly Report History</h3>
              <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                Saved form delivery records and any historical baseline snapshots.
              </p>
            </div>
            <span className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
              {reports.length} saved
            </span>
          </div>

          {reports.length === 0 ? (
            <p className="text-sm text-[var(--fc-ink-muted)] py-4">
              No weekly report records saved yet. Save your Tally or Google Form setup to track end-of-week check-ins.
            </p>
          ) : (
            <div className="divide-y divide-[var(--fc-border)]">
              {reports.map((report) => {
                const emailHref = buildWeeklyReportMailtoHref(
                  report,
                  report.deliveryChannel === 'email'
                    ? report.deliveryTarget || user.email
                    : user.email,
                  user.displayName,
                );
                const whatsappHref = buildWeeklyReportWhatsAppHref(
                  report,
                  report.deliveryChannel === 'whatsapp'
                    ? report.deliveryTarget || user.phoneNumber
                    : user.phoneNumber,
                  user.displayName,
                );
                const hasSafeFormUrl =
                  typeof report.formUrl === 'string' && isSafeHttpsFormUrl(report.formUrl);
                const hasBaseline =
                  report.stressLevel !== undefined ||
                  report.lecturesAttended !== undefined ||
                  report.weekFruitfulness !== undefined ||
                  report.curriculumCompleted !== undefined;

                return (
                  <article key={report.id} className="py-4 space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h4 className="text-sm font-semibold text-[var(--fc-ink)]">
                        {report.weekLabel}
                      </h4>
                      <span className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                        {formatDate(report.createdAt)}
                      </span>
                    </div>

                    {report.formProvider || hasSafeFormUrl ? (
                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <span className="font-medium text-[var(--fc-ink)]">
                          Form:{' '}
                          {report.formProvider
                            ? WEEKLY_REPORT_FORM_PROVIDER_LABELS[report.formProvider]
                            : 'External form'}
                        </span>
                        {hasSafeFormUrl ? (
                          <a
                            href={report.formUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-[var(--fc-accent-text)] hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Open form
                          </a>
                        ) : null}
                      </div>
                    ) : null}

                    {hasBaseline ? (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
                        <div className="border border-[var(--fc-border)] rounded p-2.5 bg-[var(--fc-surface-muted)]">
                          <p className="text-[var(--fc-ink-muted)]">Stress</p>
                          <p className="font-semibold text-[var(--fc-ink)] mt-0.5">
                            {report.stressLevel !== undefined ? `${report.stressLevel}/5` : '—'}
                          </p>
                        </div>
                        <div className="border border-[var(--fc-border)] rounded p-2.5 bg-[var(--fc-surface-muted)]">
                          <p className="text-[var(--fc-ink-muted)]">Lectures</p>
                          <p className="font-semibold text-[var(--fc-ink)] mt-0.5">
                            {report.lecturesAttended ?? '—'}
                          </p>
                        </div>
                        <div className="border border-[var(--fc-border)] rounded p-2.5 bg-[var(--fc-surface-muted)]">
                          <p className="text-[var(--fc-ink-muted)]">Fruitful</p>
                          <p className="font-semibold text-[var(--fc-ink)] mt-0.5">
                            {report.weekFruitfulness !== undefined ? `${report.weekFruitfulness}/5` : '—'}
                          </p>
                        </div>
                        <div className="border border-[var(--fc-border)] rounded p-2.5 bg-[var(--fc-surface-muted)]">
                          <p className="text-[var(--fc-ink-muted)]">Curriculum</p>
                          <p className="font-semibold text-[var(--fc-ink)] mt-0.5">
                            {report.curriculumCompleted
                              ? CURRICULUM_COMPLETED_LABELS[report.curriculumCompleted]
                              : '—'}
                          </p>
                        </div>
                      </div>
                    ) : null}

                    <p className="text-xs text-[var(--fc-ink-secondary)] tabular-nums">
                      Content {report.contentCompletedCount}/{report.contentRequiredCount} · Assignments {report.assignmentsSubmittedCount} · Quizzes {report.quizAttemptsCount}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-[var(--fc-ink-muted)]">
                        {report.deliveryChannel
                          ? report.deliveryStatus === 'saved_pending_provider'
                            ? `Saved for ${WEEKLY_REPORT_DELIVERY_LABELS[report.deliveryChannel]} · Auto-send awaiting provider`
                            : 'Saved in-app'
                          : 'Saved in-app'}
                      </span>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <a
                          href={emailHref}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] hover:bg-[var(--fc-canvas)] transition-colors"
                        >
                          <Mail className="w-3 h-3" />
                          Email
                        </a>
                        <a
                          href={whatsappHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] hover:bg-[var(--fc-canvas)] transition-colors"
                        >
                          <MessageCircle className="w-3 h-3" />
                          WhatsApp
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleCopy(report.id, report)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] hover:bg-[var(--fc-canvas)] cursor-pointer transition-colors"
                        >
                          {copiedKey === report.id ? (
                            <>
                              <Check className="w-3 h-3 text-[var(--fc-forest-ink)]" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
