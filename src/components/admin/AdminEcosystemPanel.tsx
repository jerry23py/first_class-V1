import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  Compass,
  CreditCard,
  Users,
} from 'lucide-react';
import { AlumniHubView } from '../common/AlumniHubView.tsx';
import {
  computeCohortAnalyticsSummary,
  evaluateGraduationReadiness,
  formatPlanPriceLabel,
  graduationCriteriaInputSchema,
  notificationInputSchema,
  opportunityInputSchema,
  subscriptionPlanInputSchema,
  subscriptionRecordInputSchema,
} from '../../domain/ecosystemEngine.ts';
import { listSubmissionsForCohort } from '../../services/assessmentService.ts';
import {
  canIssueCertificate,
} from '../../domain/phaseDEngine.ts';
import {
  downloadCertificatePdf,
  issueVerifiedCertificate,
  listCertificatesPaginatedAdmin,
} from '../../services/certificateService.ts';
import {
  createGraduationCriteria,
  createNotification,
  createOpportunity,
  createSubscriptionRecord,
  listGraduationCriteria,
  listGraduationRecordsAdmin,
  listGraduationRecordsPaginatedAdmin,
  listNotificationsPaginatedAdmin,
  listOpportunities,
  listOpportunitiesPaginatedAdmin,
  listRecentNotificationsAdmin,
  listSubscriptionPlans,
  listSubscriptionsAdmin,
  saveGraduationRecord,
  saveSubscriptionPlan,
  updateOpportunityStatus,
} from '../../services/ecosystemService.ts';
import { useCursorPagination } from '../../hooks/useCursorPagination.ts';
import { PaginationControls } from '../common/PaginationControls.tsx';
import {
  listCohortMemberships,
  listDeliveredWeeksForCohort,
} from '../../services/firestoreService.ts';
import { listInterventionsForCohort } from '../../services/intelligenceService.ts';
import {
  listLiveSessionsForCohort,
  listStudyPodsForCohort,
} from '../../services/livePodsService.ts';
import {
  BILLING_CYCLE_LABELS,
  GRADUATION_STATUS_LABELS,
  NOTIFICATION_CATEGORY_LABELS,
  OPPORTUNITY_CATEGORY_LABELS,
  PAYMENT_STATUS_LABELS,
  type BillingCycle,
  type CertificateRecord,
  type Cohort,
  type GraduationCriteria,
  type GraduationRecord,
  type GraduationStatus,
  type NotificationCategory,
  type NotificationItem,
  type Opportunity,
  type OpportunityCategory,
  type PaymentStatus,
  type Programme,
  type SubscriptionPlan,
  type SubscriptionRecord,
  type SubscriptionStatus,
  type UserProfile,
} from '../../types/domain.ts';

interface AdminEcosystemPanelProps {
  actor: UserProfile;
  programmes: Programme[];
  cohorts: Cohort[];
  users: UserProfile[];
}

export function AdminEcosystemPanel({
  actor,
  programmes,
  cohorts,
  users,
}: AdminEcosystemPanelProps) {
  const [subTab, setSubTab] = useState<'opportunities' | 'notifications' | 'billing' | 'graduation' | 'alumni' | 'analytics'>('opportunities');
  const [selectedCohortId, setSelectedCohortId] = useState(cohorts[0]?.id ?? '');

  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>([]);
  const [criteriaList, setCriteriaList] = useState<GraduationCriteria[]>([]);
  const [gradRecords, setGradRecords] = useState<GraduationRecord[]>([]);

  // Phase D: pagination filters & certificate issuance state
  const [oppStatusFilter, setOppStatusFilter] = useState<'all' | Opportunity['status']>('all');
  const [oppSearch, setOppSearch] = useState('');
  const [notifSearch, setNotifSearch] = useState('');
  const [gradSearch, setGradSearch] = useState('');
  const [certTitleDraft, setCertTitleDraft] = useState('Certificate of Programme Completion');
  const [issuingGradId, setIssuingGradId] = useState<string | null>(null);
  const [downloadingCertId, setDownloadingCertId] = useState<string | null>(null);

  const oppPagination = useCursorPagination<Opportunity>({
    initialPageSize: 10,
    initialSortDirection: 'desc',
    fetcher: ({ page, pageSize, sortDirection, afterCursor }) =>
      listOpportunitiesPaginatedAdmin({
        page,
        pageSize,
        orderDirection: sortDirection,
        statusFilter: oppStatusFilter,
        afterCursor,
      }),
  });

  const notifPagination = useCursorPagination<NotificationItem>({
    initialPageSize: 10,
    initialSortDirection: 'desc',
    fetcher: ({ page, pageSize, sortDirection, afterCursor }) =>
      listNotificationsPaginatedAdmin({
        page,
        pageSize,
        orderDirection: sortDirection,
        afterCursor,
      }),
  });

  const gradPagination = useCursorPagination<GraduationRecord>({
    initialPageSize: 10,
    initialSortDirection: 'desc',
    fetcher: ({ page, pageSize, sortDirection, afterCursor }) =>
      listGraduationRecordsPaginatedAdmin({
        page,
        pageSize,
        orderDirection: sortDirection,
        afterCursor,
      }),
  });

  const certPagination = useCursorPagination<CertificateRecord>({
    initialPageSize: 10,
    initialSortDirection: 'desc',
    fetcher: ({ page, pageSize, sortDirection, afterCursor }) =>
      listCertificatesPaginatedAdmin({
        page,
        pageSize,
        orderDirection: sortDirection,
        afterCursor,
      }),
  });

  const [analyticsCounts, setAnalyticsCounts] = useState<ReturnType<typeof computeCohortAnalyticsSummary> | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Opportunity form
  const [oppForm, setOppForm] = useState({
    title: '',
    category: 'scholarship' as OpportunityCategory,
    source: '',
    eligibilitySummary: '',
    locationOrRemote: 'Remote / International',
    deadline: '',
    applicationUrl: '',
    verificationDate: new Date().toISOString().slice(0, 10),
    matchingRationale: '',
    status: 'draft' as Opportunity['status'],
  });

  // Notification form
  const [notifForm, setNotifForm] = useState({
    userId: users[0]?.uid ?? '',
    cohortId: cohorts[0]?.id ?? '',
    category: 'opportunity' as NotificationCategory,
    title: '',
    body: '',
    actionLabel: '',
    actionTarget: 'ecosystem' as 'learning' | 'live_pod' | 'intelligence' | 'ecosystem',
  });

  // Billing plan form (no hardcoded pricing/names)
  const [planForm, setPlanForm] = useState({
    code: '',
    name: '',
    description: '',
    billingCycle: 'unconfigured' as BillingCycle,
    priceLabel: '',
    currency: '',
    entitlementsText: '',
    status: 'draft' as SubscriptionPlan['status'],
  });

  // Subscription assignment form
  const [subForm, setSubForm] = useState({
    userId: users[0]?.uid ?? '',
    planId: '',
    cohortId: cohorts[0]?.id ?? '',
    status: 'pending_provider' as SubscriptionStatus,
    paymentStatus: 'not_configured' as PaymentStatus,
    notes: '',
  });

  // Graduation criteria form
  const [critForm, setCritForm] = useState({
    programmeId: programmes[0]?.id ?? '',
    title: '',
    minRequiredBlocksCount: 1,
    minSubmittedAssignmentsCount: 1,
    minDemonstratedMasteryCount: 1,
    minAttendancePresentCount: 1,
    alumniAccessSummary: '',
    certificateEnabled: false,
    status: 'active' as GraduationCriteria['status'],
  });

  // Graduation review form
  const [gradForm, setGradForm] = useState({
    userId: users[0]?.uid ?? '',
    cohortId: cohorts[0]?.id ?? '',
    criteriaId: '',
    observedBlocksCount: 0,
    observedAssignmentsCount: 0,
    observedMasteryCount: 0,
    observedAttendanceCount: 0,
    status: 'in_progress' as GraduationStatus,
    coachRecommendation: '',
    nextSteps: '',
    alumniAccessEnabled: false,
    certificateIssued: false,
  });

  useEffect(() => {
    setSelectedCohortId((prev) => (cohorts.some((c) => c.id === prev) ? prev : cohorts[0]?.id ?? ''));
  }, [cohorts]);

  useEffect(() => {
    setNotifForm((prev) => ({
      ...prev,
      userId: users.some((u) => u.uid === prev.userId) ? prev.userId : users[0]?.uid ?? '',
      cohortId: cohorts.some((c) => c.id === prev.cohortId) ? prev.cohortId : cohorts[0]?.id ?? '',
    }));
    setSubForm((prev) => ({
      ...prev,
      userId: users.some((u) => u.uid === prev.userId) ? prev.userId : users[0]?.uid ?? '',
      cohortId: cohorts.some((c) => c.id === prev.cohortId) ? prev.cohortId : cohorts[0]?.id ?? '',
    }));
    setCritForm((prev) => ({
      ...prev,
      programmeId: programmes.some((p) => p.id === prev.programmeId)
        ? prev.programmeId
        : programmes[0]?.id ?? '',
    }));
    setGradForm((prev) => ({
      ...prev,
      userId: users.some((u) => u.uid === prev.userId) ? prev.userId : users[0]?.uid ?? '',
      cohortId: cohorts.some((c) => c.id === prev.cohortId) ? prev.cohortId : cohorts[0]?.id ?? '',
    }));
  }, [cohorts, programmes, users]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [opps, ntfs, plns, subs, crits, grads] = await Promise.all([
        listOpportunities(true),
        listRecentNotificationsAdmin(),
        listSubscriptionPlans(true),
        listSubscriptionsAdmin(),
        listGraduationCriteria(true),
        listGraduationRecordsAdmin(),
      ]);
      setOpportunities(opps);
      setNotifications(ntfs);
      setPlans(plns);
      setSubscriptions(subs);
      setCriteriaList(crits);
      setGradRecords(grads);
      setSubForm((prev) => ({
        ...prev,
        planId: plns.some((p) => p.id === prev.planId) ? prev.planId : plns[0]?.id ?? '',
      }));
      setGradForm((prev) => ({
        ...prev,
        criteriaId: crits.some((c) => c.id === prev.criteriaId) ? prev.criteriaId : crits[0]?.id ?? '',
      }));
    } catch (err) {
      console.error('Failed to load ecosystem studio:', err);
      setErrorMsg('Unable to load ecosystem records right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (subTab === 'opportunities') {
      void oppPagination.loadPage(1);
    } else if (subTab === 'notifications') {
      void notifPagination.loadPage(1);
    } else if (subTab === 'graduation') {
      void gradPagination.loadPage(1);
      void certPagination.loadPage(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, oppStatusFilter]);

  // Grounded Cohort & Pod Analytics (real persisted counts only)
  useEffect(() => {
    if (subTab !== 'analytics' || !selectedCohortId) return;
    let cancelled = false;
    setAnalyticsLoading(true);
    void (async () => {
      try {
        const [members, delivered, sessions, pods, subs, intvs] = await Promise.all([
          listCohortMemberships(selectedCohortId),
          listDeliveredWeeksForCohort(selectedCohortId, true),
          listLiveSessionsForCohort(selectedCohortId, true),
          listStudyPodsForCohort(selectedCohortId),
          listSubmissionsForCohort(selectedCohortId),
          listInterventionsForCohort(selectedCohortId),
        ]);
        if (cancelled) return;
        const graduatedCount = gradRecords.filter(
          (g) =>
            g.cohortId === selectedCohortId &&
            (g.status === 'graduated' || g.status === 'alumni_active'),
        ).length;
        setAnalyticsCounts(
          computeCohortAnalyticsSummary({
            memberCount: members.filter((m) => m.status === 'active').length,
            studentCount: members.filter((m) => m.status === 'active' && m.roleInCohort === 'student').length,
            deliveredWeeksCount: delivered.length,
            releasedWeeksCount: delivered.filter((w) => w.isReleased).length,
            liveSessionsCount: sessions.length,
            studyPodsCount: pods.filter((p) => p.status === 'active').length,
            submissionsCount: subs.length,
            openInterventionsCount: intvs.filter(
              (i) => i.status === 'open' || i.status === 'in_review' || i.status === 'in_progress',
            ).length,
            graduatedCount,
          }),
        );
      } catch (err) {
        console.error('Failed to compute cohort analytics:', err);
        if (!cancelled) setErrorMsg('Unable to load cohort analytics right now.');
      } finally {
        if (!cancelled) setAnalyticsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [gradRecords, selectedCohortId, subTab]);

  const readinessPreview = useMemo(() => {
    const crit = criteriaList.find((c) => c.id === gradForm.criteriaId);
    if (!crit) return null;
    return evaluateGraduationReadiness({
      criteria: crit,
      observedBlocksCount: gradForm.observedBlocksCount,
      observedAssignmentsCount: gradForm.observedAssignmentsCount,
      observedMasteryCount: gradForm.observedMasteryCount,
      observedAttendanceCount: gradForm.observedAttendanceCount,
    });
  }, [criteriaList, gradForm]);

  const handleCreateOpportunity = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const parsed = opportunityInputSchema.safeParse({
      ...oppForm,
      deadline: oppForm.deadline || undefined,
      matchingRationale: oppForm.matchingRationale || undefined,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check opportunity fields.');
      return;
    }
    setBusy(true);
    try {
      await createOpportunity({
        ...parsed.data,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setOppForm({
        title: '',
        category: 'scholarship',
        source: '',
        eligibilitySummary: '',
        locationOrRemote: 'Remote / International',
        deadline: '',
        applicationUrl: '',
        verificationDate: new Date().toISOString().slice(0, 10),
        matchingRationale: '',
        status: 'draft',
      });
      setOpportunities(await listOpportunities(true));
      oppPagination.refresh();
      setNoticeMsg('Opportunity saved with source and verification date.');
    } catch (err) {
      console.error(err);
      setErrorMsg('Failed to save opportunity.');
    } finally {
      setBusy(false);
    }
  };

  const handleOppStatus = async (oppId: string, status: Opportunity['status']) => {
    setBusy(true);
    try {
      await updateOpportunityStatus({
        opportunityId: oppId,
        status,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setOpportunities(await listOpportunities(true));
      oppPagination.refresh();
      setNoticeMsg(`Updated opportunity status to ${status}.`);
    } catch (err) {
      console.error(err);
      setErrorMsg('Failed to update opportunity status.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const parsed = notificationInputSchema.safeParse({
      ...notifForm,
      cohortId: notifForm.cohortId || undefined,
      actionLabel: notifForm.actionLabel || undefined,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check notification fields.');
      return;
    }
    setBusy(true);
    try {
      await createNotification({
        ...parsed.data,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setNotifForm((prev) => ({ ...prev, title: '', body: '', actionLabel: '' }));
      setNotifications(await listRecentNotificationsAdmin());
      notifPagination.refresh();
      setNoticeMsg('In-app notification delivered (deduplicated per user/day/title). WhatsApp check-ins run under Check-Ins & Comms.');
    } catch (err) {
      console.error(err);
      setErrorMsg('Failed to send notification.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const entitlements = planForm.entitlementsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsed = subscriptionPlanInputSchema.safeParse({
      code: planForm.code,
      name: planForm.name,
      description: planForm.description,
      billingCycle: planForm.billingCycle,
      priceLabel: planForm.priceLabel || undefined,
      currency: planForm.currency || undefined,
      entitlements,
      status: planForm.status,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check plan configuration.');
      return;
    }
    setBusy(true);
    try {
      await saveSubscriptionPlan({
        ...parsed.data,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setPlanForm({
        code: '',
        name: '',
        description: '',
        billingCycle: 'unconfigured',
        priceLabel: '',
        currency: '',
        entitlementsText: '',
        status: 'draft',
      });
      const updated = await listSubscriptionPlans(true);
      setPlans(updated);
      setSubForm((prev) => ({ ...prev, planId: prev.planId || updated[0]?.id || '' }));
      setNoticeMsg('Configurable plan saved. Payment provider integration awaits product-owner confirmation.');
    } catch (err) {
      console.error(err);
      setErrorMsg('Failed to save subscription plan.');
    } finally {
      setBusy(false);
    }
  };

  const handleAssignSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const user = users.find((u) => u.uid === subForm.userId);
    const plan = plans.find((p) => p.id === subForm.planId);
    if (!user || !plan) {
      setErrorMsg('Select both a user and a configured plan.');
      return;
    }
    const parsed = subscriptionRecordInputSchema.safeParse({
      userId: user.uid,
      studentName: user.displayName,
      planId: plan.id,
      planName: plan.name,
      cohortId: subForm.cohortId || undefined,
      status: subForm.status,
      paymentStatus: subForm.paymentStatus,
      notes: subForm.notes || undefined,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check entitlement assignment.');
      return;
    }
    setBusy(true);
    try {
      await createSubscriptionRecord({
        ...parsed.data,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setSubForm((prev) => ({ ...prev, notes: '' }));
      setSubscriptions(await listSubscriptionsAdmin());
      setNoticeMsg(`Recorded entitlement for ${user.displayName}.`);
    } catch (err) {
      console.error(err);
      setErrorMsg('Failed to record entitlement.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCriteria = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const parsed = graduationCriteriaInputSchema.safeParse({
      ...critForm,
      minRequiredBlocksCount: Number(critForm.minRequiredBlocksCount),
      minSubmittedAssignmentsCount: Number(critForm.minSubmittedAssignmentsCount),
      minDemonstratedMasteryCount: Number(critForm.minDemonstratedMasteryCount),
      minAttendancePresentCount: Number(critForm.minAttendancePresentCount),
      alumniAccessSummary: critForm.alumniAccessSummary || undefined,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check graduation criteria.');
      return;
    }
    setBusy(true);
    try {
      await createGraduationCriteria({
        ...parsed.data,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setCritForm((prev) => ({ ...prev, title: '', alumniAccessSummary: '' }));
      const updated = await listGraduationCriteria(true);
      setCriteriaList(updated);
      setGradForm((prev) => ({ ...prev, criteriaId: prev.criteriaId || updated[0]?.id || '' }));
      setNoticeMsg('Graduation criteria saved.');
    } catch (err) {
      console.error(err);
      setErrorMsg('Failed to save graduation criteria.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGraduation = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const user = users.find((u) => u.uid === gradForm.userId);
    const crit = criteriaList.find((c) => c.id === gradForm.criteriaId);
    const cohort = cohorts.find((c) => c.id === gradForm.cohortId);
    if (!user || !crit || !cohort) {
      setErrorMsg('Select a student, cohort, and graduation criteria.');
      return;
    }
    setBusy(true);
    try {
      await saveGraduationRecord({
        userId: user.uid,
        studentName: user.displayName,
        cohortId: cohort.id,
        programmeId: crit.programmeId,
        criteriaId: crit.id,
        status: gradForm.status,
        observedBlocksCount: Number(gradForm.observedBlocksCount),
        observedAssignmentsCount: Number(gradForm.observedAssignmentsCount),
        observedMasteryCount: Number(gradForm.observedMasteryCount),
        observedAttendanceCount: Number(gradForm.observedAttendanceCount),
        coachRecommendation: gradForm.coachRecommendation,
        nextSteps: gradForm.nextSteps,
        alumniAccessEnabled: gradForm.alumniAccessEnabled,
        certificateIssued: gradForm.certificateIssued,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setGradRecords(await listGraduationRecordsAdmin());
      gradPagination.refresh();
      setNoticeMsg(`Recorded graduation review for ${user.displayName}.`);
    } catch (err) {
      console.error(err);
      setErrorMsg('Failed to save graduation record.');
    } finally {
      setBusy(false);
    }
  };

  const handleIssueCertificate = async (record: GraduationRecord) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    const crit = criteriaList.find((c) => c.id === record.criteriaId);
    const prog = programmes.find((p) => p.id === record.programmeId);
    const coh = cohorts.find((c) => c.id === record.cohortId);
    if (!crit || !prog || !coh) {
      setErrorMsg('Matching programme, cohort, or graduation criteria could not be found.');
      return;
    }
    setIssuingGradId(record.id);
    try {
      const issued = await issueVerifiedCertificate({
        criteria: crit,
        graduationRecord: record,
        programmeTitle: prog.title,
        cohortName: coh.name,
        certificateTitle: certTitleDraft.trim() || 'Certificate of Programme Completion',
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setGradRecords(await listGraduationRecordsAdmin());
      gradPagination.refresh();
      certPagination.refresh();
      setNoticeMsg(`Issued verified certificate ${issued.certificateId} for ${issued.studentName}.`);
    } catch (err) {
      console.error('Certificate issuance failed:', err);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to issue certificate.');
    } finally {
      setIssuingGradId(null);
    }
  };

  const handleDownloadCertificate = async (cert: CertificateRecord) => {
    setDownloadingCertId(cert.certificateId);
    setErrorMsg(null);
    try {
      await downloadCertificatePdf(cert);
    } catch (err) {
      console.error('Certificate PDF download failed:', err);
      setErrorMsg('Could not generate the certificate PDF right now.');
    } finally {
      setDownloadingCertId(null);
    }
  };

  if (loading) {
    return (
      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 space-y-3">
        <div className="h-6 w-56 bg-[var(--fc-surface-tint)] rounded animate-pulse" />
        <div className="h-32 w-full bg-[var(--fc-surface-muted)] rounded animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-[var(--fc-border)]">
        <h1 className="font-display text-3xl font-semibold text-[var(--fc-ink)]">
          Ecosystem, Graduation &amp; Analytics
        </h1>
        <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
          Manage verified opportunities, in-app notifications, unconfigured billing shells, criteria-based graduation/alumni status, and grounded cohort counts.
        </p>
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
          { key: 'notifications', label: 'Notifications', icon: Bell },
          { key: 'billing', label: 'Billing & Plans', icon: CreditCard },
          { key: 'graduation', label: 'Graduation & Certificates', icon: Award },
          { key: 'alumni', label: 'Alumni Hub', icon: Users },
          { key: 'analytics', label: 'Cohort & Pod Analytics', icon: BarChart3 },
        ].map((item) => {
          const Icon = item.icon;
          const active = subTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setSubTab(item.key as typeof subTab)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                active ? 'bg-[var(--fc-surface-tint)] text-[var(--fc-accent-text)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-canvas)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Sub-tab 1: Opportunity Hub */}
      {subTab === 'opportunities' ? (
        <div className="grid xl:grid-cols-[380px_1fr] gap-6 items-start">
          <form onSubmit={handleCreateOpportunity} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3.5">
            <h2 className="text-base font-semibold text-[var(--fc-ink)]">Add Verified Opportunity</h2>
            <p className="text-xs text-[var(--fc-ink-muted)]">Listings must include source, verification date, and eligibility notes. Never imply guaranteed eligibility.</p>
            <input required placeholder="Opportunity title" value={oppForm.title} onChange={(e) => setOppForm({ ...oppForm, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
            <div className="grid grid-cols-2 gap-2.5">
              <select value={oppForm.category} onChange={(e) => setOppForm({ ...oppForm, category: e.target.value as OpportunityCategory })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                {(Object.keys(OPPORTUNITY_CATEGORY_LABELS) as OpportunityCategory[]).map((cat) => (
                  <option key={cat} value={cat}>{OPPORTUNITY_CATEGORY_LABELS[cat]}</option>
                ))}
              </select>
              <select value={oppForm.status} onChange={(e) => setOppForm({ ...oppForm, status: e.target.value as Opportunity['status'] })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select>
            </div>
            <input required placeholder="Source organization" value={oppForm.source} onChange={(e) => setOppForm({ ...oppForm, source: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
            <input required placeholder="Location or remote" value={oppForm.locationOrRemote} onChange={(e) => setOppForm({ ...oppForm, locationOrRemote: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
            <input required type="url" placeholder="https://application-url.example" value={oppForm.applicationUrl} onChange={(e) => setOppForm({ ...oppForm, applicationUrl: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Verified date</label>
                <input required type="date" value={oppForm.verificationDate} onChange={(e) => setOppForm({ ...oppForm, verificationDate: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md" />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Deadline (optional)</label>
                <input type="date" value={oppForm.deadline} onChange={(e) => setOppForm({ ...oppForm, deadline: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md" />
              </div>
            </div>
            <textarea required rows={3} placeholder="Eligibility summary (explicitly state criteria)" value={oppForm.eligibilitySummary} onChange={(e) => setOppForm({ ...oppForm, eligibilitySummary: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
            <textarea rows={2} placeholder="Matching rationale (optional)" value={oppForm.matchingRationale} onChange={(e) => setOppForm({ ...oppForm, matchingRationale: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
            <button type="submit" disabled={busy} className="w-full py-2.5 text-sm font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-50">
              {busy ? 'Saving...' : 'Save Opportunity'}
            </button>
          </form>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <div className="flex items-baseline justify-between border-b border-[var(--fc-border)] pb-3">
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">Registered Opportunities</h2>
              <span className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">{oppPagination.meta.totalRecords} total</span>
            </div>
            <PaginationControls
              meta={oppPagination.meta}
              loading={oppPagination.loading}
              onPageChange={oppPagination.changePage}
              onPageSizeChange={oppPagination.changePageSize}
              searchQuery={oppSearch}
              onSearchChange={setOppSearch}
              searchPlaceholder="Filter current page by title or source..."
              sortDirection={oppStatusFilter === 'all' ? oppPagination.sortDirection : undefined}
              onSortDirectionChange={oppStatusFilter === 'all' ? oppPagination.changeSortDirection : undefined}
              sortLabel="Sort opportunities"
              filterSlot={
                <select
                  aria-label="Filter opportunities by status"
                  value={oppStatusFilter}
                  onChange={(e) => setOppStatusFilter(e.target.value as 'all' | Opportunity['status'])}
                  className="px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                >
                  <option value="all">All statuses</option>
                  <option value="draft">Draft</option>
                  <option value="published">Published</option>
                  <option value="archived">Archived</option>
                </select>
              }
            />
            {oppPagination.error ? (
              <p className="text-xs text-[var(--fc-danger-ink)]" role="alert">{oppPagination.error}</p>
            ) : null}
            {(() => {
              const source =
                oppPagination.meta.totalRecords > 0 || oppPagination.loading
                  ? oppPagination.items
                  : oppStatusFilter === 'all'
                    ? opportunities.slice(0, oppPagination.meta.pageSize)
                    : opportunities.filter((o) => o.status === oppStatusFilter).slice(0, oppPagination.meta.pageSize);
              const q = oppSearch.trim().toLowerCase();
              const visible = q
                ? source.filter(
                    (opp) =>
                      opp.title.toLowerCase().includes(q) ||
                      opp.source.toLowerCase().includes(q) ||
                      opp.eligibilitySummary.toLowerCase().includes(q),
                  )
                : source;
              if (oppPagination.loading) {
                return <p className="text-sm text-[var(--fc-ink-muted)]">Loading opportunities...</p>;
              }
              if (visible.length === 0) {
                return <p className="text-sm text-[var(--fc-ink-muted)]">No opportunities match this filter.</p>;
              }
              return (
                <div className="divide-y divide-[var(--fc-border)]">
                  {visible.map((opp) => (
                    <article key={opp.id} className="py-4 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-[var(--fc-ink)]">{opp.title}</p>
                          <p className="text-xs font-mono text-[var(--fc-ink-muted)]">
                            {OPPORTUNITY_CATEGORY_LABELS[opp.category]} · {opp.source} · Verified {opp.verificationDate}
                          </p>
                        </div>
                        <select
                          value={opp.status}
                          disabled={busy}
                          onChange={(e) => void handleOppStatus(opp.id, e.target.value as Opportunity['status'])}
                          className="px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                        >
                          <option value="draft">Draft</option>
                          <option value="published">Published</option>
                          <option value="archived">Archived</option>
                        </select>
                      </div>
                      <p className="text-xs text-[var(--fc-ink-secondary)]">{opp.eligibilitySummary}</p>
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">
                        {opp.locationOrRemote}{opp.deadline ? ` · Deadline ${opp.deadline}` : ''}
                      </p>
                    </article>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      ) : null}

      {/* Sub-tab 2: Notifications */}
      {subTab === 'notifications' ? (
        <div className="grid xl:grid-cols-[380px_1fr] gap-6 items-start">
          <form onSubmit={handleSendNotification} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3.5">
            <h2 className="text-base font-semibold text-[var(--fc-ink)]">Send In-App Notification</h2>
            <p className="text-xs text-[var(--fc-ink-muted)]">Delivers in-app only. Weekly check-ins and coach alerts use Twilio WhatsApp in Check-Ins &amp; Comms; automated email is not configured.</p>
            <select value={notifForm.userId} onChange={(e) => setNotifForm({ ...notifForm, userId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
              {users.map((u) => <option key={u.uid} value={u.uid}>{u.displayName} ({u.email})</option>)}
            </select>
            <select value={notifForm.category} onChange={(e) => setNotifForm({ ...notifForm, category: e.target.value as NotificationCategory })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
              {(Object.keys(NOTIFICATION_CATEGORY_LABELS) as NotificationCategory[]).map((cat) => (
                <option key={cat} value={cat}>{NOTIFICATION_CATEGORY_LABELS[cat]}</option>
              ))}
            </select>
            <input required placeholder="Notification headline" value={notifForm.title} onChange={(e) => setNotifForm({ ...notifForm, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
            <textarea required rows={3} placeholder="Clear, actionable message" value={notifForm.body} onChange={(e) => setNotifForm({ ...notifForm, body: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
            <div className="grid grid-cols-2 gap-2.5">
              <input placeholder="Action label (opt)" value={notifForm.actionLabel} onChange={(e) => setNotifForm({ ...notifForm, actionLabel: e.target.value })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md" />
              <select value={notifForm.actionTarget} onChange={(e) => setNotifForm({ ...notifForm, actionTarget: e.target.value as typeof notifForm.actionTarget })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                <option value="learning">Curriculum &amp; Mastery</option>
                <option value="weekly_reports">Weekly Reports</option>
                <option value="community">Study Pod (Peer)</option>
                <option value="live_pod">LIVE &amp; Cohort Pods</option>
                <option value="intelligence">Academic Coach</option>
                <option value="ecosystem">Opportunities &amp; Alerts</option>
                <option value="profile">Profile &amp; Settings</option>
              </select>
            </div>
            <button type="submit" disabled={busy || users.length === 0} className="w-full py-2.5 text-sm font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-50">
              Deliver Notification
            </button>
          </form>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <div className="flex items-baseline justify-between border-b border-[var(--fc-border)] pb-3">
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">Recent Notifications</h2>
              <span className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">{notifPagination.meta.totalRecords} total</span>
            </div>
            <PaginationControls
              meta={notifPagination.meta}
              loading={notifPagination.loading}
              onPageChange={notifPagination.changePage}
              onPageSizeChange={notifPagination.changePageSize}
              searchQuery={notifSearch}
              onSearchChange={setNotifSearch}
              searchPlaceholder="Filter current page by title or user..."
              sortDirection={notifPagination.sortDirection}
              onSortDirectionChange={notifPagination.changeSortDirection}
              sortLabel="Sort notifications"
            />
            {(() => {
              const source =
                notifPagination.meta.totalRecords > 0 || notifPagination.loading
                  ? notifPagination.items
                  : notifications.slice(0, notifPagination.meta.pageSize);
              const q = notifSearch.trim().toLowerCase();
              const visible = q
                ? source.filter(
                    (n) =>
                      n.title.toLowerCase().includes(q) ||
                      n.body.toLowerCase().includes(q) ||
                      n.userId.toLowerCase().includes(q),
                  )
                : source;
              if (notifPagination.loading) {
                return <p className="text-sm text-[var(--fc-ink-muted)]">Loading notifications...</p>;
              }
              if (visible.length === 0) {
                return <p className="text-sm text-[var(--fc-ink-muted)]">No notifications match this view.</p>;
              }
              return (
                <div className="divide-y divide-[var(--fc-border)]">
                  {visible.map((n) => (
                    <div key={n.id} className="py-3.5 space-y-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-sm font-semibold text-[var(--fc-ink)]">{n.title}</p>
                        <span className="text-[11px] font-mono text-[var(--fc-ink-muted)]">
                          {NOTIFICATION_CATEGORY_LABELS[n.category]} · {n.isRead ? 'Read' : 'Unread'}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--fc-ink-secondary)]">{n.body}</p>
                      <p className="text-[11px] font-mono text-[var(--fc-ink-muted)]">User: {n.userId} · Dedup: {n.dedupKey}</p>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      ) : null}

      {/* Sub-tab 3: Billing & Plans (no hardcoded prices or providers) */}
      {subTab === 'billing' ? (
        <div className="space-y-6">
          <div className="p-4 rounded-md border border-[var(--fc-warn-border)] bg-[var(--fc-warn-bg)] text-xs text-[var(--fc-warn-ink)] leading-relaxed">
            <strong>Configuration notice (§8.4):</strong> Plan names, prices, entitlements, refund policies, and payment providers are intentionally unconfigured in code. Define institutional shells below; live checkout remains disabled until the product owner confirms a payment provider.
          </div>
          <div className="grid xl:grid-cols-2 gap-6 items-start">
            <form onSubmit={handleSavePlan} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3.5">
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">Configure Plan Shell</h2>
              <div className="grid grid-cols-2 gap-2.5">
                <input required placeholder="Plan code (e.g. plan_alpha)" value={planForm.code} onChange={(e) => setPlanForm({ ...planForm, code: e.target.value })} className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
                <input required placeholder="Plan name" value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
              </div>
              <textarea required rows={2} placeholder="Plan description" value={planForm.description} onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
              <div className="grid grid-cols-3 gap-2.5">
                <select value={planForm.billingCycle} onChange={(e) => setPlanForm({ ...planForm, billingCycle: e.target.value as BillingCycle })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                  {(Object.keys(BILLING_CYCLE_LABELS) as BillingCycle[]).map((c) => <option key={c} value={c}>{BILLING_CYCLE_LABELS[c]}</option>)}
                </select>
                <input placeholder="Price label (opt)" value={planForm.priceLabel} onChange={(e) => setPlanForm({ ...planForm, priceLabel: e.target.value })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md" />
                <input placeholder="Currency (opt)" value={planForm.currency} onChange={(e) => setPlanForm({ ...planForm, currency: e.target.value })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md" />
              </div>
              <textarea rows={3} placeholder="Entitlements (one per line)" value={planForm.entitlementsText} onChange={(e) => setPlanForm({ ...planForm, entitlementsText: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
              <select value={planForm.status} onChange={(e) => setPlanForm({ ...planForm, status: e.target.value as SubscriptionPlan['status'] })} className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                <option value="draft">Draft</option>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
              <button type="submit" disabled={busy} className="w-full py-2.5 text-sm font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer">Save Plan Shell</button>
            </form>

            <form onSubmit={handleAssignSubscription} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3.5">
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">Assign Student Entitlement</h2>
              <select value={subForm.userId} onChange={(e) => setSubForm({ ...subForm, userId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                {users.map((u) => <option key={u.uid} value={u.uid}>{u.displayName} ({u.email})</option>)}
              </select>
              <select value={subForm.planId} onChange={(e) => setSubForm({ ...subForm, planId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                {plans.length === 0 ? <option value="">Create a plan first</option> : plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2.5">
                <select value={subForm.status} onChange={(e) => setSubForm({ ...subForm, status: e.target.value as SubscriptionStatus })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                  <option value="pending_provider">Pending provider</option>
                  <option value="active">Active</option>
                  <option value="expired">Expired</option>
                  <option value="cancelled">Cancelled</option>
                </select>
                <select value={subForm.paymentStatus} onChange={(e) => setSubForm({ ...subForm, paymentStatus: e.target.value as PaymentStatus })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                  {(Object.keys(PAYMENT_STATUS_LABELS) as PaymentStatus[]).map((ps) => <option key={ps} value={ps}>{PAYMENT_STATUS_LABELS[ps]}</option>)}
                </select>
              </div>
              <textarea rows={2} placeholder="Notes (e.g., scholarship grant reference)" value={subForm.notes} onChange={(e) => setSubForm({ ...subForm, notes: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
              <button type="submit" disabled={busy || plans.length === 0} className="w-full py-2.5 text-sm font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-50">Record Entitlement</button>
            </form>
          </div>

          <div className="grid xl:grid-cols-2 gap-6">
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Configured Plans ({plans.length})</h3>
              {plans.length === 0 ? <p className="text-xs text-[var(--fc-ink-muted)]">No plans configured yet.</p> : plans.map((p) => (
                <div key={p.id} className="border-t border-[var(--fc-border)] pt-3 space-y-1">
                  <div className="flex justify-between gap-2 text-sm">
                    <span className="font-medium text-[var(--fc-ink)]">{p.name}</span>
                    <span className="font-mono text-xs text-[var(--fc-ink-muted)]">{formatPlanPriceLabel(p.priceLabel, p.currency)}</span>
                  </div>
                  <p className="text-xs text-[var(--fc-ink-muted)]">{BILLING_CYCLE_LABELS[p.billingCycle]} · {p.status} · Provider pending approval</p>
                </div>
              ))}
            </div>
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Assigned Entitlements ({subscriptions.length})</h3>
              {subscriptions.length === 0 ? <p className="text-xs text-[var(--fc-ink-muted)]">No student entitlements assigned yet.</p> : subscriptions.map((s) => (
                <div key={s.id} className="border-t border-[var(--fc-border)] pt-3 space-y-1">
                  <div className="flex justify-between gap-2 text-sm">
                    <span className="font-medium text-[var(--fc-ink)]">{s.studentName}</span>
                    <span className="font-mono text-xs text-[var(--fc-ink-muted)]">{s.status}</span>
                  </div>
                  <p className="text-xs text-[var(--fc-ink-muted)]">{s.planName} · {PAYMENT_STATUS_LABELS[s.paymentStatus]}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* Sub-tab 4: Graduation & Alumni */}
      {subTab === 'graduation' ? (
        <div className="space-y-6">
          <div className="grid xl:grid-cols-2 gap-6 items-start">
            <form onSubmit={handleCreateCriteria} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3.5">
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">Define Graduation Criteria</h2>
              <select value={critForm.programmeId} onChange={(e) => setCritForm({ ...critForm, programmeId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                {programmes.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
              <input required placeholder="Criteria title" value={critForm.title} onChange={(e) => setCritForm({ ...critForm, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1"><span className="text-[var(--fc-ink-muted)]">Min required blocks</span><input type="number" min={0} value={critForm.minRequiredBlocksCount} onChange={(e) => setCritForm({ ...critForm, minRequiredBlocksCount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md tabular-nums" /></label>
                <label className="space-y-1"><span className="text-[var(--fc-ink-muted)]">Min assignments</span><input type="number" min={0} value={critForm.minSubmittedAssignmentsCount} onChange={(e) => setCritForm({ ...critForm, minSubmittedAssignmentsCount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md tabular-nums" /></label>
                <label className="space-y-1"><span className="text-[var(--fc-ink-muted)]">Min mastery demonstrated</span><input type="number" min={0} value={critForm.minDemonstratedMasteryCount} onChange={(e) => setCritForm({ ...critForm, minDemonstratedMasteryCount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md tabular-nums" /></label>
                <label className="space-y-1"><span className="text-[var(--fc-ink-muted)]">Min attendance present</span><input type="number" min={0} value={critForm.minAttendancePresentCount} onChange={(e) => setCritForm({ ...critForm, minAttendancePresentCount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md tabular-nums" /></label>
              </div>
              <textarea rows={2} placeholder="Alumni access policy summary" value={critForm.alumniAccessSummary} onChange={(e) => setCritForm({ ...critForm, alumniAccessSummary: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
              <label className="inline-flex items-center gap-2 text-xs text-[var(--fc-ink)]">
                <input type="checkbox" checked={critForm.certificateEnabled} onChange={(e) => setCritForm({ ...critForm, certificateEnabled: e.target.checked })} />
                Enable certificate issuance flag on approved graduation
              </label>
              <button type="submit" disabled={busy || programmes.length === 0} className="w-full py-2.5 text-sm font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-50">Save Criteria</button>
            </form>

            <form onSubmit={handleSaveGraduation} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3.5">
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">Human Graduation Review</h2>
              <select value={gradForm.userId} onChange={(e) => setGradForm({ ...gradForm, userId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                {users.map((u) => <option key={u.uid} value={u.uid}>{u.displayName}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2.5">
                <select value={gradForm.cohortId} onChange={(e) => setGradForm({ ...gradForm, cohortId: e.target.value })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                  {cohorts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <select value={gradForm.criteriaId} onChange={(e) => setGradForm({ ...gradForm, criteriaId: e.target.value })} className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                  {criteriaList.length === 0 ? <option value="">Define criteria first</option> : criteriaList.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1"><span className="text-[var(--fc-ink-muted)]">Observed blocks</span><input type="number" min={0} value={gradForm.observedBlocksCount} onChange={(e) => setGradForm({ ...gradForm, observedBlocksCount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md tabular-nums" /></label>
                <label className="space-y-1"><span className="text-[var(--fc-ink-muted)]">Observed assignments</span><input type="number" min={0} value={gradForm.observedAssignmentsCount} onChange={(e) => setGradForm({ ...gradForm, observedAssignmentsCount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md tabular-nums" /></label>
                <label className="space-y-1"><span className="text-[var(--fc-ink-muted)]">Observed mastery</span><input type="number" min={0} value={gradForm.observedMasteryCount} onChange={(e) => setGradForm({ ...gradForm, observedMasteryCount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md tabular-nums" /></label>
                <label className="space-y-1"><span className="text-[var(--fc-ink-muted)]">Observed attendance</span><input type="number" min={0} value={gradForm.observedAttendanceCount} onChange={(e) => setGradForm({ ...gradForm, observedAttendanceCount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md tabular-nums" /></label>
              </div>
              {readinessPreview ? (
                <div className="p-3 rounded bg-[var(--fc-surface-muted)] border border-[var(--fc-border)] text-xs space-y-1">
                  <p className="font-medium text-[var(--fc-ink)]">
                    Criteria check: {readinessPreview.allCriteriaMet ? 'Eligible for human review' : 'In progress'}
                  </p>
                  {readinessPreview.gaps.length > 0 ? <p className="text-[var(--fc-ink-muted)]">{readinessPreview.gaps.join(' · ')}</p> : null}
                </div>
              ) : null}
              <select value={gradForm.status} onChange={(e) => setGradForm({ ...gradForm, status: e.target.value as GraduationStatus })} className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
                {(Object.keys(GRADUATION_STATUS_LABELS) as GraduationStatus[]).map((st) => <option key={st} value={st}>{GRADUATION_STATUS_LABELS[st]}</option>)}
              </select>
              <textarea rows={2} placeholder="Coach / assessor recommendation" value={gradForm.coachRecommendation} onChange={(e) => setGradForm({ ...gradForm, coachRecommendation: e.target.value })} className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md" />
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={gradForm.alumniAccessEnabled} onChange={(e) => setGradForm({ ...gradForm, alumniAccessEnabled: e.target.checked })} /> Enable alumni access</label>
                <span className="text-[var(--fc-ink-muted)]">Certificates are issued via the verified action below.</span>
              </div>
              <button type="submit" disabled={busy || criteriaList.length === 0} className="w-full py-2.5 text-sm font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-50">Save Review Decision</button>
            </form>
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">
                Graduation &amp; Alumni Records ({gradPagination.meta.totalRecords})
              </h3>
              <label className="inline-flex items-center gap-2 text-xs text-[var(--fc-ink-muted)]">
                <span>Default certificate title</span>
                <input
                  type="text"
                  value={certTitleDraft}
                  onChange={(e) => setCertTitleDraft(e.target.value)}
                  className="w-64 px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                />
              </label>
            </div>

            <PaginationControls
              meta={gradPagination.meta}
              loading={gradPagination.loading}
              onPageChange={gradPagination.changePage}
              onPageSizeChange={gradPagination.changePageSize}
              searchQuery={gradSearch}
              onSearchChange={setGradSearch}
              searchPlaceholder="Filter current page by student name..."
              sortDirection={gradPagination.sortDirection}
              onSortDirectionChange={gradPagination.changeSortDirection}
              sortLabel="Sort graduation records"
            />

            {(() => {
              const source =
                gradPagination.meta.totalRecords > 0 || gradPagination.loading
                  ? gradPagination.items
                  : gradRecords.slice(0, gradPagination.meta.pageSize);
              const q = gradSearch.trim().toLowerCase();
              const visible = q
                ? source.filter((g) => g.studentName.toLowerCase().includes(q))
                : source;
              if (gradPagination.loading) {
                return <p className="text-xs text-[var(--fc-ink-muted)]">Loading graduation records...</p>;
              }
              if (visible.length === 0) {
                return <p className="text-xs text-[var(--fc-ink-muted)]">No graduation reviews match this view.</p>;
              }
              return visible.map((g) => {
                const crit = criteriaList.find((c) => c.id === g.criteriaId);
                const eligibility = canIssueCertificate({ criteria: crit, graduationRecord: g });
                return (
                  <div key={g.id} className="border-t border-[var(--fc-border)] pt-3 space-y-2 text-xs">
                    <div className="flex flex-wrap justify-between items-start gap-3">
                      <div>
                        <p className="text-sm font-medium text-[var(--fc-ink)]">{g.studentName}</p>
                        <p className="text-[var(--fc-ink-muted)] font-mono tabular-nums">
                          Blocks {g.observedBlocksCount} · Assignments {g.observedAssignmentsCount} · Mastery {g.observedMasteryCount} · Attendance {g.observedAttendanceCount}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-[var(--fc-accent-text)]">
                          {GRADUATION_STATUS_LABELS[g.status]}{g.alumniAccessEnabled ? ' · Alumni active' : ''}
                        </span>
                        {g.certificateIssued ? (
                          <span className="px-2.5 py-1 rounded border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-[var(--fc-forest-ink)] font-medium">
                            Certificate issued
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={!eligibility.eligible || issuingGradId === g.id}
                            onClick={() => void handleIssueCertificate(g)}
                            className="px-3 py-1.5 font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                          >
                            {issuingGradId === g.id ? 'Issuing...' : 'Issue Verified Certificate'}
                          </button>
                        )}
                      </div>
                    </div>
                    {!g.certificateIssued && !eligibility.eligible ? (
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">
                        Blocked: {eligibility.reasons.join(' · ')}
                      </p>
                    ) : null}
                  </div>
                );
              });
            })()}
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <div className="flex items-baseline justify-between">
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">
                Issued Verified Certificates ({certPagination.meta.totalRecords})
              </h3>
              <span className="text-[11px] text-[var(--fc-ink-muted)]">Immutable proof records · PDF export</span>
            </div>
            <PaginationControls
              meta={certPagination.meta}
              loading={certPagination.loading}
              onPageChange={certPagination.changePage}
              onPageSizeChange={certPagination.changePageSize}
              sortDirection={certPagination.sortDirection}
              onSortDirectionChange={certPagination.changeSortDirection}
              sortLabel="Sort issued certificates"
            />
            {certPagination.loading ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">Loading issued certificates...</p>
            ) : certPagination.items.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">No verified certificates issued yet.</p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {certPagination.items.map((cert) => (
                  <div key={cert.certificateId} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-[var(--fc-ink)]">
                        {cert.studentName} — {cert.certificateTitle}
                      </p>
                      <p className="text-[var(--fc-ink-muted)] font-mono tabular-nums">
                        {cert.programmeTitle} · {cert.cohortName} · Issued {cert.issuedDate} · ID: {cert.certificateId}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={downloadingCertId === cert.certificateId}
                      onClick={() => void handleDownloadCertificate(cert)}
                      className="px-3 py-1.5 font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-accent-text)] rounded-md hover:bg-[var(--fc-surface-tint)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      {downloadingCertId === cert.certificateId ? 'Generating...' : 'Download PDF'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Sub-tab 5: Grounded Cohort & Pod Analytics */}
      {subTab === 'analytics' ? (
        <section className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--fc-border)] pb-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">Cohort &amp; Study Pod Analytics</h2>
              <p className="text-xs text-[var(--fc-ink-muted)] mt-1">Strictly derived from persisted operational records. No composite scores or forecasts are invented.</p>
            </div>
            <select value={selectedCohortId} onChange={(e) => setSelectedCohortId(e.target.value)} className="px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]">
              {cohorts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>

          {analyticsLoading || !analyticsCounts ? (
            <p className="text-sm text-[var(--fc-ink-muted)]">Loading cohort counts...</p>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 tabular-nums">
                {[
                  { label: 'Active members', value: analyticsCounts.memberCount },
                  { label: 'Active students', value: analyticsCounts.studentCount },
                  { label: 'Released weeks', value: `${analyticsCounts.releasedWeeksCount}/${analyticsCounts.deliveredWeeksCount}` },
                  { label: 'Live sessions', value: analyticsCounts.liveSessionsCount },
                  { label: 'Active Study Pods', value: analyticsCounts.studyPodsCount },
                  { label: 'Assignment submissions', value: analyticsCounts.submissionsCount },
                  { label: 'Open interventions', value: analyticsCounts.openInterventionsCount },
                  { label: 'Graduated / Alumni', value: analyticsCounts.graduatedCount },
                ].map((item) => (
                  <div key={item.label} className="border border-[var(--fc-border)] rounded-md p-4 bg-[var(--fc-surface-muted)]">
                    <p className="text-[11px] text-[var(--fc-ink-muted)]">{item.label}</p>
                    <p className="text-xl font-semibold text-[var(--fc-ink)] mt-1">{item.value}</p>
                  </div>
                ))}
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div className="border border-[var(--fc-border)] rounded-md p-4 space-y-1">
                  <p className="text-xs text-[var(--fc-ink-muted)]">Average Cohort Performance Score</p>
                  <p className="text-sm font-semibold text-[var(--fc-accent-text)]">{analyticsCounts.avgCohortScoreLabel}</p>
                </div>
                <div className="border border-[var(--fc-border)] rounded-md p-4 space-y-1">
                  <p className="text-xs text-[var(--fc-ink-muted)]">Cohort First Class Probability</p>
                  <p className="text-sm font-semibold text-[var(--fc-accent-text)]">{analyticsCounts.firstClassProbabilityLabel}</p>
                </div>
              </div>

              <p className="text-xs text-[var(--fc-ink-muted)] leading-relaxed">{analyticsCounts.disclosure}</p>
            </div>
          )}
        </section>
      ) : null}
      {subTab === 'alumni' ? <AlumniHubView user={actor} isAdmin={true} /> : null}
    </div>
  );
}
