import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ExternalLink,
  Mail,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Send,
} from 'lucide-react';
import { isSafeHttpsFormUrl } from '../../domain/intelligenceEngine.ts';
import {
  acknowledgeCohortAlert,
  fetchCohortCommsOverview,
  retryCommsDelivery,
  sendWeeklyCheckInToStudents,
  syncMyCommsPreferences,
  type WeeklyCheckInSendSummary,
} from '../../services/commsService.ts';
import {
  COMMS_DELIVERY_STATUS_LABELS,
  TALLY_FORM_CATEGORY_LABELS,
  type CoachAlertRecord,
  type CohortMembership,
  type CommsChannel,
  type CommsDeliveryLog,
  type CommsIntegrationStatus,
  type DeliveredWeek,
  type TallySubmissionSummary,
  type UserProfile,
} from '../../types/domain.ts';

interface StaffCommsPanelProps {
  user: UserProfile;
  cohortId: string;
  roster: CohortMembership[];
  weeks: DeliveredWeek[];
}

export function StaffCommsPanel({
  user,
  cohortId,
  roster,
  weeks,
}: StaffCommsPanelProps) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [ackingId, setAckingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [status, setStatus] = useState<CommsIntegrationStatus | null>(null);
  const [submissions, setSubmissions] = useState<TallySubmissionSummary[]>([]);
  const [alerts, setAlerts] = useState<CoachAlertRecord[]>([]);
  const [deliveries, setDeliveries] = useState<CommsDeliveryLog[]>([]);

  // Weekly check-in dispatch state
  const [selectedWeekId, setSelectedWeekId] = useState(weeks[0]?.weekId ?? '');
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(() => new Set());
  const [channelMode, setChannelMode] = useState<'email' | 'whatsapp' | 'both'>('whatsapp');
  const [formUrl, setFormUrl] = useState('');
  const [lastSummary, setLastSummary] = useState<WeeklyCheckInSendSummary | null>(null);

  // Coach alert notification opt-in state (stored server-side)
  const [coachEmailOptIn, setCoachEmailOptIn] = useState(true);
  const [coachWhatsappOptIn, setCoachWhatsappOptIn] = useState(Boolean(user.phoneNumber));
  const [coachPhone, setCoachPhone] = useState(user.phoneNumber ?? '');
  const [savingCoachPrefs, setSavingCoachPrefs] = useState(false);

  useEffect(() => {
    const fallback = weeks[0]?.weekId ?? '';
    setSelectedWeekId((prev) => (weeks.some((w) => w.weekId === prev) ? prev : fallback));
  }, [weeks]);

  useEffect(() => {
    setSelectedStudentIds(new Set(roster.map((m) => m.userId)));
  }, [roster]);

  const loadOverview = useCallback(async () => {
    if (!cohortId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchCohortCommsOverview(cohortId);
      setStatus(data.status);
      setSubmissions(data.submissions);
      setAlerts(data.alerts);
      setDeliveries(data.deliveries);
      if (data.status.tallyWeeklyFormUrl) {
        setFormUrl((prev) => prev || data.status.tallyWeeklyFormUrl);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load cohort communication records.',
      );
    } finally {
      setLoading(false);
    }
  }, [cohortId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Keep the coach's alert contact consent synced (non-blocking) when cohort opens.
  useEffect(() => {
    if (!cohortId) return;
    void syncMyCommsPreferences({
      cohortId,
      displayName: user.displayName,
      phoneNumber: user.phoneNumber || undefined,
      emailEnabled: true,
      whatsappEnabled: Boolean(user.phoneNumber),
    }).catch(() => {
      // Non-blocking: coach can save explicitly below if desired.
    });
  }, [cohortId, user.displayName, user.phoneNumber]);

  const selectedWeek = useMemo(
    () => weeks.find((w) => w.weekId === selectedWeekId) ?? null,
    [weeks, selectedWeekId],
  );

  const openAlertsCount = useMemo(
    () => alerts.filter((a) => a.status === 'open').length,
    [alerts],
  );

  const toggleStudent = (uid: string) => {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const handleSaveCoachAlertPrefs = async (e: FormEvent) => {
    e.preventDefault();
    setSavingCoachPrefs(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await syncMyCommsPreferences({
        cohortId,
        displayName: user.displayName,
        phoneNumber: coachPhone.trim() || undefined,
        emailEnabled: coachEmailOptIn,
        whatsappEnabled: coachWhatsappOptIn,
      });
      setNoticeMsg('Coach alert notification preferences saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save coach alert preferences.');
    } finally {
      setSavingCoachPrefs(false);
    }
  };

  const handleDispatch = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    setLastSummary(null);

    if (!selectedWeek) {
      setErrorMsg('Select a released week before sending check-in forms.');
      return;
    }
    const recipients = roster
      .filter((m) => selectedStudentIds.has(m.userId))
      .map((m) => ({ userId: m.userId, displayName: m.displayName }));
    if (recipients.length === 0) {
      setErrorMsg('Select at least one student from this cohort roster.');
      return;
    }
    const trimmedUrl = formUrl.trim();
    if (trimmedUrl && !isSafeHttpsFormUrl(trimmedUrl)) {
      setErrorMsg('Form link must be a valid HTTPS URL (e.g. https://tally.so/r/...).');
      return;
    }

    const channels: CommsChannel[] =
      channelMode === 'both' ? ['email', 'whatsapp'] : [channelMode];

    setBusy(true);
    try {
      const response = await sendWeeklyCheckInToStudents({
        cohortId,
        weekId: selectedWeek.weekId,
        weekLabel: `Week ${selectedWeek.weekNumber}: ${selectedWeek.title}`,
        formUrl: trimmedUrl || undefined,
        channels,
        recipients,
      });
      setLastSummary(response.summary);
      await loadOverview();
      setNoticeMsg(
        `Dispatch finished: ${response.summary.sent} sent, ${response.summary.unavailable} provider unavailable, ${response.summary.failed} failed, ${response.summary.optedOut} opted out, ${response.summary.duplicateBlocked} duplicate blocked.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to dispatch weekly check-ins.');
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = async (deliveryId: string) => {
    setRetryingId(deliveryId);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const updated = await retryCommsDelivery({
        deliveryId,
        formUrl: formUrl.trim() && isSafeHttpsFormUrl(formUrl.trim()) ? formUrl.trim() : undefined,
      });
      setDeliveries((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setNoticeMsg(
        `Retry outcome for ${updated.recipientLabel} (${updated.channel}): ${COMMS_DELIVERY_STATUS_LABELS[updated.status]}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setRetryingId(null);
    }
  };

  const handleAckAlert = async (alertId: string) => {
    setAckingId(alertId);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const updated = await acknowledgeCohortAlert({ alertId, cohortId });
      setAlerts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setNoticeMsg('Alert acknowledged.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to acknowledge alert.');
    } finally {
      setAckingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--fc-border)] pb-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--fc-ink)]">
            Check-Ins, Tally Forms &amp; Communications
          </h2>
          <p className="text-xs text-[var(--fc-ink-muted)] mt-1 max-w-2xl leading-relaxed">
            Dispatch weekly check-in forms to assigned cohort students via WhatsApp (Twilio), review incoming Tally submissions, and manage Academic Coach alerts. Student emails and phone numbers stay server-side.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {errorMsg ? (
        <div
          className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]"
          role="alert"
        >
          {errorMsg}
        </div>
      ) : null}
      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-xs text-[var(--fc-forest-ink)]">
          {noticeMsg}
        </div>
      ) : null}

      {/* Honest provider readiness strip */}
      <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-3.5">
          <p className="text-[11px] text-[var(--fc-ink-muted)]">Tally Webhook</p>
          <p className="font-semibold text-[var(--fc-ink)] mt-0.5">
            {status
              ? status.tallyWebhookConfigured
                ? 'Configured (HMAC)'
                : 'Not configured (503)'
              : loading
                ? 'Checking...'
                : 'Unavailable'}
          </p>
        </div>
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-3.5">
          <p className="text-[11px] text-[var(--fc-ink-muted)]">Default Weekly Form</p>
          <p className="font-semibold text-[var(--fc-ink)] mt-0.5 truncate">
            {status?.tallyWeeklyFormUrl ? (
              <a
                href={status.tallyWeeklyFormUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--fc-accent-text)] hover:underline"
              >
                Configured
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            ) : status ? (
              'Enter URL below'
            ) : (
              '—'
            )}
          </p>
        </div>
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-3.5">
          <p className="text-[11px] text-[var(--fc-ink-muted)]">Email Delivery</p>
          <p className="font-semibold text-[var(--fc-ink)] mt-0.5">
            {status
              ? status.emailConfigured
                ? 'Ready'
                : 'Manual mailto only'
              : '—'}
          </p>
          {status && !status.emailConfigured ? (
            <p className="text-[10px] text-[var(--fc-ink-muted)] mt-0.5 truncate">
              Not enabled for automated send
            </p>
          ) : null}
        </div>
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-3.5">
          <p className="text-[11px] text-[var(--fc-ink-muted)]">WhatsApp Provider (Twilio)</p>
          <p className="font-semibold text-[var(--fc-ink)] mt-0.5">
            {status
              ? status.whatsappConfigured
                ? 'Ready (Twilio)'
                : 'Not configured'
              : '—'}
          </p>
          {status && !status.whatsappConfigured && status.missingWhatsappEnvVars.length > 0 ? (
            <p className="text-[10px] text-[var(--fc-ink-muted)] mt-0.5 truncate">
              Missing: {status.missingWhatsappEnvVars.join(', ')}
            </p>
          ) : null}
        </div>
      </section>

      <div className="grid lg:grid-cols-[1.15fr_1fr] gap-6 items-start">
        {/* Send Weekly Check-In Form (send_weekly_form_to_students) */}
        <form
          onSubmit={(e) => void handleDispatch(e)}
          className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4"
        >
          <div className="border-b border-[var(--fc-border)] pb-3">
            <h3 className="text-sm font-semibold text-[var(--fc-ink)] flex items-center gap-2">
              <Send className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              Send Weekly Check-In Form
            </h3>
            <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5">
              Respects student opt-outs, verifies cohort membership on the server, and blocks duplicate sends for the same week and channel.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium text-[var(--fc-ink-secondary)] mb-1">Week</label>
              <select
                value={selectedWeekId}
                onChange={(e) => setSelectedWeekId(e.target.value)}
                required
                className="w-full px-3 py-2 border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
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
            <div>
              <label className="block font-medium text-[var(--fc-ink-secondary)] mb-1">
                Delivery Channel
              </label>
              <select
                value={channelMode}
                onChange={(e) => setChannelMode(e.target.value as 'email' | 'whatsapp' | 'both')}
                className="w-full px-3 py-2 border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
              >
                <option value="both">Email &amp; WhatsApp</option>
                <option value="email">Email only</option>
                <option value="whatsapp">WhatsApp only</option>
              </select>
            </div>
          </div>

          <div className="text-xs">
            <label className="block font-medium text-[var(--fc-ink-secondary)] mb-1">
              Tally Check-In Form URL (HTTPS)
            </label>
            <input
              type="url"
              value={formUrl}
              onChange={(e) => setFormUrl(e.target.value)}
              placeholder="https://tally.so/r/your-weekly-checkin"
              className="w-full px-3 py-2 border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
            />
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--fc-ink-secondary)]">
                Assigned cohort students ({selectedStudentIds.size}/{roster.length} selected)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedStudentIds(new Set(roster.map((m) => m.userId)))}
                  className="text-[11px] text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedStudentIds(new Set())}
                  className="text-[11px] text-[var(--fc-ink-muted)] hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
            {roster.length === 0 ? (
              <p className="text-[var(--fc-ink-muted)] py-2">No active students in this cohort.</p>
            ) : (
              <div className="max-h-44 overflow-y-auto divide-y divide-[var(--fc-border)] border border-[var(--fc-border)] rounded-md">
                {roster.map((student) => (
                  <label
                    key={student.userId}
                    className="flex items-center justify-between gap-2 px-3 py-2 cursor-pointer hover:bg-[var(--fc-surface-muted)]"
                  >
                    <span className="flex items-center gap-2 text-[var(--fc-ink)]">
                      <input
                        type="checkbox"
                        checked={selectedStudentIds.has(student.userId)}
                        onChange={() => toggleStudent(student.userId)}
                      />
                      {student.displayName}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--fc-ink-muted)]">
                      ID {student.userId.slice(0, 6)}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {lastSummary ? (
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-[11px] tabular-nums bg-[var(--fc-surface-muted)] border border-[var(--fc-border)] rounded-md p-2.5 text-center">
              <div>
                <p className="text-[var(--fc-ink-muted)]">Sent</p>
                <p className="font-semibold text-[var(--fc-forest-ink)]">{lastSummary.sent}</p>
              </div>
              <div>
                <p className="text-[var(--fc-ink-muted)]">Unavail.</p>
                <p className="font-semibold text-[var(--fc-ink)]">{lastSummary.unavailable}</p>
              </div>
              <div>
                <p className="text-[var(--fc-ink-muted)]">Failed</p>
                <p className="font-semibold text-[var(--fc-danger-ink)]">{lastSummary.failed}</p>
              </div>
              <div>
                <p className="text-[var(--fc-ink-muted)]">Opt-out</p>
                <p className="font-semibold text-[var(--fc-ink)]">{lastSummary.optedOut}</p>
              </div>
              <div>
                <p className="text-[var(--fc-ink-muted)]">Dupes</p>
                <p className="font-semibold text-[var(--fc-ink)]">{lastSummary.duplicateBlocked}</p>
              </div>
              <div>
                <p className="text-[var(--fc-ink-muted)]">Skipped</p>
                <p className="font-semibold text-[var(--fc-ink)]">{lastSummary.unauthorizedSkipped}</p>
              </div>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={busy || weeks.length === 0 || selectedStudentIds.size === 0}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            {busy ? 'Dispatching check-in forms...' : `Send to ${selectedStudentIds.size} student${selectedStudentIds.size === 1 ? '' : 's'}`}
          </button>
        </form>

        {/* Coach Alerts + Coach Notification Opt-in */}
        <div className="space-y-4">
          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--fc-border)] pb-2.5">
              <h3 className="text-sm font-semibold text-[var(--fc-ink)] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                Coach Alerts ({openAlertsCount} open)
              </h3>
            </div>
            {alerts.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">
                No attention alerts triggered by Tally check-ins in this cohort yet.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--fc-border)] text-xs max-h-64 overflow-y-auto">
                {alerts.map((alert) => (
                  <li key={alert.id} className="py-3 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[var(--fc-ink)]">
                          {alert.studentLabel}{' '}
                          <span className="font-mono text-[10px] uppercase text-[var(--fc-ink-muted)]">
                            · {alert.severity}
                          </span>
                        </p>
                        <p className="text-[var(--fc-ink-secondary)] mt-0.5">{alert.summary}</p>
                        {alert.reasons.length > 0 ? (
                          <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5">
                            {alert.reasons.join(' · ')}
                          </p>
                        ) : null}
                      </div>
                      {alert.status === 'open' ? (
                        <button
                          type="button"
                          disabled={ackingId === alert.id}
                          onClick={() => void handleAckAlert(alert.id)}
                          className="shrink-0 px-2.5 py-1 text-[11px] font-medium border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer disabled:opacity-50"
                        >
                          {ackingId === alert.id ? '...' : 'Acknowledge'}
                        </button>
                      ) : (
                        <span className="shrink-0 inline-flex items-center gap-1 text-[11px] text-[var(--fc-forest-ink)]">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Ack&apos;d
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <form
            onSubmit={(e) => void handleSaveCoachAlertPrefs(e)}
            className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3 text-xs"
          >
            <h3 className="text-sm font-semibold text-[var(--fc-ink)] flex items-center gap-2">
              <Bell className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              My Coach Alert Channels
            </h3>
            <p className="text-[11px] text-[var(--fc-ink-muted)]">
              WhatsApp alerts omit scores and notes and only link you back to sign in safely.
            </p>
            <div className="flex flex-wrap gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--fc-ink)]">
                <input
                  type="checkbox"
                  checked={coachEmailOptIn}
                  onChange={(e) => setCoachEmailOptIn(e.target.checked)}
                />
                <Mail className="w-3.5 h-3.5 text-[var(--fc-ink-muted)]" aria-hidden="true" />
                Email alerts
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--fc-ink)]">
                <input
                  type="checkbox"
                  checked={coachWhatsappOptIn}
                  onChange={(e) => setCoachWhatsappOptIn(e.target.checked)}
                />
                <MessageCircle className="w-3.5 h-3.5 text-[var(--fc-ink-muted)]" aria-hidden="true" />
                WhatsApp alerts
              </label>
            </div>
            <input
              type="tel"
              value={coachPhone}
              onChange={(e) => setCoachPhone(e.target.value)}
              placeholder="WhatsApp number (+234...)"
              className="w-full px-3 py-1.5 border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
            />
            <button
              type="submit"
              disabled={savingCoachPrefs}
              className="px-3.5 py-1.5 font-medium border border-[var(--fc-border-strong)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer disabled:opacity-50"
            >
              {savingCoachPrefs ? 'Saving...' : 'Save my alert preferences'}
            </button>
          </form>
        </div>
      </div>

      {/* Recent Tally Submissions */}
      <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
        <h3 className="text-sm font-semibold text-[var(--fc-ink)]">
          Recent Tally Submissions ({submissions.length})
        </h3>
        {submissions.length === 0 ? (
          <p className="text-xs text-[var(--fc-ink-muted)]">
            No Tally webhook submissions recorded for this cohort yet.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--fc-border)] text-xs">
            {submissions.map((sub) => (
              <li key={sub.submissionId} className="py-3 space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold text-[var(--fc-ink)]">
                    {sub.studentLabel || 'Respondent'} ·{' '}
                    <span className="font-normal text-[var(--fc-ink-secondary)]">
                      {TALLY_FORM_CATEGORY_LABELS[sub.category]}
                    </span>
                  </p>
                  <span className="font-mono text-[11px] text-[var(--fc-ink-muted)] tabular-nums">
                    {sub.processingStatus}
                    {sub.legacyRiskBand !== 'NOT_MEASURED'
                      ? ` · Legacy: ${sub.legacyRiskBand}`
                      : ''}
                  </span>
                </div>
                {sub.weeklyData ? (
                  <p className="text-[var(--fc-ink-secondary)] tabular-nums">
                    {[
                      sub.weeklyData.studyHours !== undefined && `Study: ${sub.weeklyData.studyHours}h`,
                      sub.weeklyData.lecturesAttended !== undefined &&
                        `Lectures: ${sub.weeklyData.lecturesAttended}${sub.weeklyData.totalLectures !== undefined ? `/${sub.weeklyData.totalLectures}` : ''}`,
                      sub.weeklyData.assignmentsOnTime && `Assignments: ${sub.weeklyData.assignmentsOnTime}`,
                      sub.weeklyData.revisionFrequency && `Revision: ${sub.weeklyData.revisionFrequency}`,
                      sub.weeklyData.sleepHours !== undefined && `Sleep: ${sub.weeklyData.sleepHours}h`,
                      sub.weeklyData.stressLevel !== undefined && `Stress: ${sub.weeklyData.stressLevel}`,
                      sub.weeklyData.energyLevel !== undefined && `Energy: ${sub.weeklyData.energyLevel}`,
                      sub.weeklyData.mood && `Mood: ${sub.weeklyData.mood}`,
                      sub.weeklyData.productivity !== undefined && `Productivity: ${sub.weeklyData.productivity}`,
                      sub.weeklyData.onTrackWithGoals !== undefined &&
                        `On track: ${sub.weeklyData.onTrackWithGoals ? 'Yes' : 'No'}`,
                      sub.weeklyData.needsHelp !== undefined &&
                        `Needs help: ${sub.weeklyData.needsHelp ? 'Yes' : 'No'}`,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Weekly reflection submitted'}
                  </p>
                ) : null}
                {sub.weeklyData?.biggestChallenges ? (
                  <p className="text-[var(--fc-ink-muted)]">
                    Challenge: {sub.weeklyData.biggestChallenges}
                  </p>
                ) : null}
                {sub.statusNote ? (
                  <p className="text-[11px] text-[var(--fc-ink-muted)]">{sub.statusNote}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Per-Channel Delivery Log */}
      <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
        <h3 className="text-sm font-semibold text-[var(--fc-ink)]">
          Delivery Log ({deliveries.length})
        </h3>
        {deliveries.length === 0 ? (
          <p className="text-xs text-[var(--fc-ink-muted)]">
            No outbound Email or WhatsApp attempts logged for this cohort yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--fc-border)] text-[var(--fc-ink-muted)]">
                  <th className="py-2 pr-3 font-medium">Recipient</th>
                  <th className="py-2 pr-3 font-medium">Channel</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Details</th>
                  <th className="py-2 font-medium text-right">Attempts</th>
                  <th className="py-2 pl-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--fc-border)]">
                {deliveries.map((dlv) => {
                  const canRetry = dlv.status === 'failed' || dlv.status === 'unavailable';
                  return (
                    <tr key={dlv.id}>
                      <td className="py-2.5 pr-3 font-medium text-[var(--fc-ink)]">
                        {dlv.recipientLabel}
                      </td>
                      <td className="py-2.5 pr-3 uppercase font-mono text-[11px] text-[var(--fc-ink-secondary)]">
                        {dlv.channel}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--fc-ink)]">
                        {COMMS_DELIVERY_STATUS_LABELS[dlv.status]}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--fc-ink-muted)] max-w-xs truncate">
                        {dlv.errorReason || dlv.provider}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[var(--fc-ink-secondary)]">
                        {dlv.attemptCount}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        {canRetry ? (
                          <button
                            type="button"
                            disabled={retryingId === dlv.id}
                            onClick={() => void handleRetry(dlv.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            {retryingId === dlv.id ? '...' : 'Retry'}
                          </button>
                        ) : (
                          <span className="text-[11px] text-[var(--fc-ink-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
