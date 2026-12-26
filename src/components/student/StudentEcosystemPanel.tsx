import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, Bell, Compass, CreditCard, ExternalLink, Users } from 'lucide-react';
import { AlumniHubView } from '../common/AlumniHubView.tsx';
import { matchOpportunitiesForStudent } from '../../domain/modulesEngine.ts';
import { getAcademicProfile } from '../../services/academicService.ts';
import { formatPlanPriceLabel } from '../../domain/ecosystemEngine.ts';
import { isSafeHttpUrl } from '../../domain/engine.ts';
import {
  getMyNotificationPreferences,
  listGraduationCriteria,
  listMyGraduationRecords,
  listMyNotifications,
  listMySubscriptions,
  listOpportunities,
  listSubscriptionPlans,
  markNotificationRead,
} from '../../services/ecosystemService.ts';
import {
  downloadCertificatePdf,
  listMyCertificates,
  verifyCertificateById,
} from '../../services/certificateService.ts';
import {
  BILLING_CYCLE_LABELS,
  GRADUATION_STATUS_LABELS,
  NOTIFICATION_CATEGORY_LABELS,
  OPPORTUNITY_CATEGORY_LABELS,
  PAYMENT_STATUS_LABELS,
  type CertificateRecord,
  type CertificateVerificationResult,
  type GraduationCriteria,
  type GraduationRecord,
  type NotificationCategory,
  type NotificationItem,
  type Opportunity,
  type StudentAcademicProfile,
  type SubscriptionPlan,
  type SubscriptionRecord,
  type UserProfile,
} from '../../types/domain.ts';

interface StudentEcosystemPanelProps {
  user: UserProfile;
  cohortId: string;
  onNavigateView?: (
    target:
      | 'learning'
      | 'weekly_reports'
      | 'community'
      | 'live_pod'
      | 'intelligence'
      | 'ecosystem'
      | 'profile',
  ) => void;
  onOpenProfile?: () => void;
}

export function StudentEcosystemPanel({
  user,
  cohortId,
  onNavigateView,
  onOpenProfile,
}: StudentEcosystemPanelProps) {
  const [subTab, setSubTab] = useState<'opportunities' | 'notifications' | 'billing' | 'graduation' | 'alumni'>('opportunities');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [academicProfile, setAcademicProfile] = useState<StudentAcademicProfile | null>(null);
  const [onlyMatchedOpps, setOnlyMatchedOpps] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>([]);
  const [criteriaList, setCriteriaList] = useState<GraduationCriteria[]>([]);
  const [gradRecords, setGradRecords] = useState<GraduationRecord[]>([]);
  const [certificates, setCertificates] = useState<CertificateRecord[]>([]);
  const [verifyInput, setVerifyInput] = useState('');
  const [verifyResult, setVerifyResult] = useState<CertificateVerificationResult | null>(null);
  const [verifyStatus, setVerifyStatus] = useState<'idle' | 'loading' | 'not_found' | 'found' | 'error'>('idle');
  const [downloadingCertId, setDownloadingCertId] = useState<string | null>(null);

  // Notification preferences state
  const [prefForm, setPrefForm] = useState({
    inAppEnabled: true,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    mutedCategories: [] as NotificationCategory[],
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [opps, ntfs, pref, plns, subs, crits, grads, certs, acadProf] = await Promise.all([
        listOpportunities(false),
        listMyNotifications(user.uid),
        getMyNotificationPreferences(user.uid),
        listSubscriptionPlans(false),
        listMySubscriptions(user.uid),
        listGraduationCriteria(false),
        listMyGraduationRecords(user.uid),
        listMyCertificates(user.uid),
        getAcademicProfile(user.uid),
      ]);
      setOpportunities(opps);
      setAcademicProfile(acadProf);
      setNotifications(ntfs);
      setPlans(plns);
      setSubscriptions(subs);
      setCriteriaList(crits);
      setGradRecords(grads.filter((g) => !cohortId || g.cohortId === cohortId));
      setCertificates(certs);
      if (pref) {
        setPrefForm({
          inAppEnabled: pref.inAppEnabled,
          quietHoursStart: pref.quietHoursStart ?? '',
          quietHoursEnd: pref.quietHoursEnd ?? '',
          timezone: pref.timezone || 'UTC',
          mutedCategories: pref.mutedCategories ?? [],
        });
      }
    } catch (err) {
      console.error('Failed to load student ecosystem view:', err);
      setErrorMsg('Unable to load opportunities, notifications, or graduation records right now.');
    } finally {
      setLoading(false);
    }
  }, [cohortId, user.uid]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleDownloadCertificate = async (cert: CertificateRecord) => {
    setDownloadingCertId(cert.certificateId);
    setErrorMsg(null);
    try {
      await downloadCertificatePdf(cert);
    } catch (err) {
      console.error('Certificate PDF export failed:', err);
      setErrorMsg('Could not generate the certificate PDF right now.');
    } finally {
      setDownloadingCertId(null);
    }
  };

  const handleVerifyCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = verifyInput.trim();
    if (!cleaned) return;
    setVerifyStatus('loading');
    setVerifyResult(null);
    try {
      const result = await verifyCertificateById(cleaned);
      if (!result) {
        setVerifyStatus('not_found');
      } else {
        setVerifyResult(result);
        setVerifyStatus('found');
      }
    } catch (err) {
      console.error('Certificate verification failed:', err);
      setVerifyStatus('error');
    }
  };

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const matchedOpportunities = useMemo(
    () => matchOpportunitiesForStudent({ opportunities, profile: academicProfile }),
    [academicProfile, opportunities],
  );
  const visibleMatchedOpportunities = useMemo(
    () =>
      onlyMatchedOpps
        ? matchedOpportunities.filter((m) => m.tier !== 'general_listing')
        : matchedOpportunities,
    [matchedOpportunities, onlyMatchedOpps],
  );

  const handleToggleRead = async (item: NotificationItem) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await markNotificationRead(item.id, !item.isRead);
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, isRead: !item.isRead } : n)),
      );
    } catch (err) {
      console.error(err);
      setErrorMsg('Unable to update notification state.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg animate-pulse" />
        <div className="h-44 bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-[var(--fc-ink-muted)]">Student Ecosystem</p>
          <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-0.5">
            Opportunities, Alerts &amp; Graduation
          </h2>
        </div>
        <div className="grid grid-cols-3 gap-5 text-right tabular-nums">
          <div>
            <p className="text-[11px] text-[var(--fc-ink-muted)]">Published opportunities</p>
            <p className="text-base font-semibold text-[var(--fc-ink)]">{opportunities.length}</p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--fc-ink-muted)]">Unread alerts</p>
            <p className="text-base font-semibold text-[var(--fc-ink)]">{unreadCount}</p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--fc-ink-muted)]">Graduation records</p>
            <p className="text-base font-semibold text-[var(--fc-ink)]">{gradRecords.length}</p>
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

      <div className="flex flex-wrap gap-1 border-b border-[var(--fc-border)] pb-2">
        {[
          { key: 'opportunities', label: 'Opportunity Hub', icon: Compass },
          { key: 'notifications', label: `Notifications (${unreadCount})`, icon: Bell },
          { key: 'billing', label: 'Access & Plans', icon: CreditCard },
          { key: 'graduation', label: 'Graduation & Certificates', icon: Award },
          { key: 'alumni', label: 'Alumni Hub', icon: Users },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setSubTab(tab.key as typeof subTab)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                active ? 'bg-[var(--fc-surface-tint)] text-[var(--fc-accent-text)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-canvas)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Sub-tab 1: Opportunity Hub */}
      {subTab === 'opportunities' ? (
        <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
          <div className="border-b border-[var(--fc-border)] pb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[var(--fc-ink)]">Opportunity Hub</h3>
              <p className="text-xs text-[var(--fc-ink-muted)] mt-1">
                Profile-aware eligibility matching shows transparent reasons — never invented acceptance probabilities.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-[var(--fc-ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={onlyMatchedOpps}
                onChange={(e) => setOnlyMatchedOpps(e.target.checked)}
              />
              Matched to my profile only
            </label>
          </div>
          {visibleMatchedOpportunities.length === 0 ? (
            <p className="text-sm text-[var(--fc-ink-muted)] py-4">
              {onlyMatchedOpps
                ? 'No published opportunities directly matched your saved profile yet. Uncheck the filter to browse all listings.'
                : 'No verified opportunities are currently published.'}
            </p>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {visibleMatchedOpportunities.map(({ opportunity: opp, tier, matchReasons, unmatchedNotes }) => {
                const safeUrl = isSafeHttpUrl(opp.applicationUrl);
                const tierLabel =
                  tier === 'strong_fit'
                    ? 'Strong profile fit'
                    : tier === 'potential_fit'
                      ? 'Potential fit'
                      : 'General listing';
                return (
                  <article key={opp.id} className="border border-[var(--fc-border)] rounded-md p-4 bg-[var(--fc-surface-muted)] space-y-2 flex flex-col">
                    <div className="flex items-baseline justify-between gap-2">
                      <h4 className="text-sm font-semibold text-[var(--fc-ink)]">{opp.title}</h4>
                      <span className="text-[11px] font-mono text-[var(--fc-ink-muted)] shrink-0">
                        {OPPORTUNITY_CATEGORY_LABELS[opp.category]}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-[var(--fc-accent-text)]">{tierLabel}</p>
                    <p className="text-[11px] font-mono text-[var(--fc-ink-muted)]">
                      Source: {opp.source} · Verified {opp.verificationDate}
                      {opp.deadline ? ` · Deadline ${opp.deadline}` : ''}
                    </p>
                    <p className="text-xs text-[var(--fc-ink)] leading-relaxed">{opp.eligibilitySummary}</p>
                    {matchReasons.length > 0 ? (
                      <p className="text-[11px] text-[var(--fc-forest-ink)]">
                        {matchReasons.join(' ')}
                      </p>
                    ) : null}
                    {unmatchedNotes.length > 0 ? (
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">
                        {unmatchedNotes.join(' ')}
                      </p>
                    ) : null}
                    <div className="pt-2 mt-auto flex items-center justify-between gap-2 text-xs">
                      <span className="text-[var(--fc-ink-muted)]">{opp.locationOrRemote}</span>
                      {safeUrl ? (
                        <a
                          href={opp.applicationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-[var(--fc-accent-text)] hover:underline"
                        >
                          View application <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* Sub-tab 2: Notifications & Preferences */}
      {subTab === 'notifications' ? (
        <div className="grid lg:grid-cols-[1fr_320px] gap-6 items-start">
          <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <div className="border-b border-[var(--fc-border)] pb-3">
              <h3 className="text-base font-semibold text-[var(--fc-ink)]">My Notifications</h3>
              <p className="text-xs text-[var(--fc-ink-muted)] mt-1">In-app alerts delivered here. Weekly check-in links and coach alerts can also be sent via WhatsApp; automated email is not configured.</p>
            </div>
            {notifications.length === 0 ? (
              <p className="text-sm text-[var(--fc-ink-muted)] py-4">No notifications delivered yet.</p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {notifications.map((n) => (
                  <article key={n.id} className="py-4 space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h4 className={`text-sm font-semibold ${n.isRead ? 'text-[var(--fc-ink-secondary)]' : 'text-[var(--fc-ink)]'}`}>
                        {n.title}
                      </h4>
                      <span className="text-[11px] font-mono text-[var(--fc-ink-muted)]">
                        {NOTIFICATION_CATEGORY_LABELS[n.category]} · {n.isRead ? 'Read' : 'Unread'}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed">{n.body}</p>
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleRead(n)}
                        className="font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                      >
                        {n.isRead ? 'Mark unread' : 'Mark read'}
                      </button>
                      {n.actionTarget &&
                      onNavigateView &&
                      ['learning', 'weekly_reports', 'community', 'live_pod', 'intelligence', 'ecosystem', 'profile'].includes(n.actionTarget) ? (
                        <button
                          type="button"
                          onClick={() =>
                            onNavigateView(
                              n.actionTarget as
                                | 'learning'
                                | 'weekly_reports'
                                | 'community'
                                | 'live_pod'
                                | 'intelligence'
                                | 'ecosystem'
                                | 'profile',
                            )
                          }
                          className="font-medium text-[var(--fc-ink)] underline cursor-pointer"
                        >
                          {n.actionLabel || 'Open section'}
                        </button>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <aside className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Notification Settings</h3>
              <p className="text-xs text-[var(--fc-ink-muted)] leading-relaxed">
                Alert preferences, quiet hours, and muted categories are managed in one place inside your Profile &amp; Settings Centre.
              </p>
            </div>
            <dl className="divide-y divide-[var(--fc-border)] text-xs">
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[var(--fc-ink-muted)]">In-app alerts</dt>
                <dd className="font-medium text-[var(--fc-ink)]">{prefForm.inAppEnabled ? 'Enabled' : 'Paused'}</dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[var(--fc-ink-muted)]">WhatsApp check-ins</dt>
                <dd className="font-medium text-[var(--fc-ink)]">Via Twilio</dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[var(--fc-ink-muted)]">Auto email / Push</dt>
                <dd className="font-medium text-[var(--fc-ink-muted)]">Not configured</dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[var(--fc-ink-muted)]">Quiet hours</dt>
                <dd className="font-medium text-[var(--fc-ink)] tabular-nums">
                  {prefForm.quietHoursStart && prefForm.quietHoursEnd
                    ? `${prefForm.quietHoursStart}–${prefForm.quietHoursEnd}`
                    : 'Off'}
                </dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[var(--fc-ink-muted)]">Muted categories</dt>
                <dd className="font-medium text-[var(--fc-ink)] tabular-nums">
                  {prefForm.mutedCategories.length}
                </dd>
              </div>
            </dl>
            {onOpenProfile ? (
              <button
                type="button"
                onClick={onOpenProfile}
                className="w-full py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
              >
                Manage in Profile &amp; Settings
              </button>
            ) : null}
          </aside>
        </div>
      ) : null}

      {/* Sub-tab 3: Access & Plans (no hardcoded prices or fake checkout) */}
      {subTab === 'billing' ? (
        <div className="space-y-5">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-3">
            <h3 className="text-base font-semibold text-[var(--fc-ink)]">My Entitlements</h3>
            <p className="text-xs text-[var(--fc-ink-muted)]">
              Online payment checkout is intentionally inactive until the product owner confirms pricing, policies, and a payment provider.
            </p>
            {subscriptions.length === 0 ? (
              <p className="text-sm text-[var(--fc-ink-muted)] pt-2">No institutional entitlement or subscription record is currently attached to your account.</p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {subscriptions.map((s) => (
                  <div key={s.id} className="py-3 flex flex-wrap justify-between gap-2 text-sm">
                    <div>
                      <p className="font-medium text-[var(--fc-ink)]">{s.planName}</p>
                      <p className="text-xs text-[var(--fc-ink-muted)]">{PAYMENT_STATUS_LABELS[s.paymentStatus]}</p>
                    </div>
                    <span className="text-xs font-mono text-[var(--fc-accent-text)]">{s.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-3">
            <h3 className="text-base font-semibold text-[var(--fc-ink)]">Configured Plans</h3>
            {plans.length === 0 ? (
              <p className="text-sm text-[var(--fc-ink-muted)]">No active plans have been published yet.</p>
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {plans.map((p) => (
                  <div key={p.id} className="border border-[var(--fc-border)] rounded-md p-4 bg-[var(--fc-surface-muted)] space-y-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <h4 className="text-sm font-semibold text-[var(--fc-ink)]">{p.name}</h4>
                      <span className="text-xs font-mono text-[var(--fc-accent-text)]">{formatPlanPriceLabel(p.priceLabel, p.currency)}</span>
                    </div>
                    <p className="text-xs text-[var(--fc-ink-secondary)]">{p.description}</p>
                    <p className="text-[11px] font-mono text-[var(--fc-ink-muted)]">{BILLING_CYCLE_LABELS[p.billingCycle]}</p>
                    {p.entitlements.length > 0 ? (
                      <ul className="list-disc pl-4 text-xs text-[var(--fc-ink)] space-y-0.5">
                        {p.entitlements.map((ent, idx) => <li key={idx}>{ent}</li>)}
                      </ul>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Sub-tab 4: Graduation & Alumni */}
      {subTab === 'graduation' ? (
        <div className="space-y-5">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <h3 className="text-base font-semibold text-[var(--fc-ink)]">My Graduation &amp; Alumni Status</h3>
            <p className="text-xs text-[var(--fc-ink-muted)]">
              Graduation is reviewed by authorized programme staff against configured criteria. Content viewing alone never certifies mastery or graduation.
            </p>
            {gradRecords.length === 0 ? (
              <p className="text-sm text-[var(--fc-ink-muted)]">No graduation review has been recorded for your account yet.</p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {gradRecords.map((g) => (
                  <article key={g.id} className="py-4 space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h4 className="text-sm font-semibold text-[var(--fc-ink)]">
                        {GRADUATION_STATUS_LABELS[g.status]}
                      </h4>
                      <span className="text-xs font-mono text-[var(--fc-ink-muted)]">
                        {g.alumniAccessEnabled ? 'Alumni access enabled' : 'Standard cohort access'}
                        {g.certificateIssued ? ' · Certificate issued' : ''}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-[var(--fc-ink-secondary)] tabular-nums">
                      Blocks: {g.observedBlocksCount} · Assignments: {g.observedAssignmentsCount} · Mastery: {g.observedMasteryCount} · Attendance: {g.observedAttendanceCount}
                    </p>
                    {g.coachRecommendation ? (
                      <p className="text-xs text-[var(--fc-ink)]">
                        <strong className="font-medium">Coach recommendation:</strong> {g.coachRecommendation}
                      </p>
                    ) : null}
                    {g.nextSteps ? (
                      <p className="text-xs text-[var(--fc-ink-secondary)]">
                        <strong className="font-medium">Next steps:</strong> {g.nextSteps}
                      </p>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <h3 className="text-base font-semibold text-[var(--fc-ink)]">My Verified Certificates</h3>
            <p className="text-xs text-[var(--fc-ink-muted)]">
              Certificates are issued only after approved programme completion and assessment requirements are verified.
            </p>
            {certificates.length === 0 ? (
              <p className="text-sm text-[var(--fc-ink-muted)]">No certificates have been issued for your account yet.</p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {certificates.map((cert) => (
                  <article key={cert.certificateId} className="py-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[var(--fc-ink)]">{cert.certificateTitle}</p>
                      <p className="text-xs text-[var(--fc-ink-secondary)]">
                        {cert.programmeTitle} · {cert.cohortName}
                      </p>
                      <p className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                        ID: {cert.certificateId} · Issued {cert.issuedDate} · {cert.status === 'valid' ? 'Valid' : 'Revoked'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={downloadingCertId === cert.certificateId}
                      onClick={() => void handleDownloadCertificate(cert)}
                      className="px-3.5 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      {downloadingCertId === cert.certificateId ? 'Generating PDF...' : 'Download PDF'}
                    </button>
                  </article>
                ))}
              </div>
            )}
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-[var(--fc-ink)]">Verify a Certificate</h3>
              <p className="text-xs text-[var(--fc-ink-muted)] mt-1">
                Enter an exact Certificate ID to confirm authenticity. Only non-sensitive proof fields are displayed.
              </p>
            </div>
            <form onSubmit={handleVerifyCertificate} className="flex flex-wrap gap-2.5">
              <input
                type="text"
                value={verifyInput}
                onChange={(e) => setVerifyInput(e.target.value)}
                placeholder="e.g. FC-coh_2027_alpha-ABCD1234"
                className="flex-1 min-w-[220px] px-3 py-2 text-xs font-mono border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
              />
              <button
                type="submit"
                disabled={verifyStatus === 'loading' || verifyInput.trim().length < 4}
                className="px-4 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-accent-text)] rounded-md hover:bg-[var(--fc-surface-tint)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {verifyStatus === 'loading' ? 'Checking...' : 'Verify ID'}
              </button>
            </form>

            {verifyStatus === 'not_found' ? (
              <p className="text-xs text-[var(--fc-warn-ink)] bg-[var(--fc-warn-bg)] border border-[var(--fc-warn-border)] rounded-md px-3.5 py-2.5">
                No verified certificate matched that exact Certificate ID.
              </p>
            ) : null}

            {verifyStatus === 'error' ? (
              <p className="text-xs text-[var(--fc-danger-ink)] bg-[var(--fc-danger-bg)] border border-[var(--fc-danger-border)] rounded-md px-3.5 py-2.5" role="alert">
                Unable to verify that Certificate ID right now.
              </p>
            ) : null}

            {verifyStatus === 'found' && verifyResult ? (
              <div className="p-4 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-xs space-y-1.5 text-[#14532D]">
                <p className="font-semibold text-sm">
                  {verifyResult.status === 'valid' ? 'Certificate Verified (Valid)' : 'Certificate Found (Revoked)'}
                </p>
                <p><strong>Holder:</strong> {verifyResult.studentName}</p>
                <p><strong>Certificate:</strong> {verifyResult.certificateTitle}</p>
                <p><strong>Programme:</strong> {verifyResult.programmeTitle} · {verifyResult.cohortName}</p>
                <p className="font-mono tabular-nums">
                  <strong>Issued:</strong> {verifyResult.issuedDate} · <strong>ID:</strong> {verifyResult.certificateId}
                </p>
              </div>
            ) : null}
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-3">
            <h3 className="text-base font-semibold text-[var(--fc-ink)]">Active Graduation Criteria</h3>
            {criteriaList.length === 0 ? (
              <p className="text-sm text-[var(--fc-ink-muted)]">Programme graduation criteria have not been published yet.</p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {criteriaList.map((c) => (
                  <div key={c.id} className="py-3 space-y-1">
                    <p className="text-sm font-medium text-[var(--fc-ink)]">{c.title}</p>
                    <p className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                      Min blocks: {c.minRequiredBlocksCount} · Min assignments: {c.minSubmittedAssignmentsCount} · Min mastery: {c.minDemonstratedMasteryCount} · Min attendance: {c.minAttendancePresentCount}
                    </p>
                    {c.alumniAccessSummary ? (
                      <p className="text-xs text-[var(--fc-ink-secondary)]">{c.alumniAccessSummary}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
      {subTab === 'alumni' ? <AlumniHubView user={user} isAdmin={false} /> : null}
    </div>
  );
}
