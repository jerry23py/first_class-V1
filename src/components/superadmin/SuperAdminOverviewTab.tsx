import { useCallback, useEffect, useState } from 'react';
import { Activity, BookOpen, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import {
  fetchPlatformOverviewCounts,
  listAuditLogsFilteredPaginated,
  type PlatformOverviewCounts,
} from '../../services/superAdminService.ts';
import type { AuditLog } from '../../types/domain.ts';

interface SuperAdminOverviewTabProps {
  onNavigate: (tab: string) => void;
}

function formatAuditTime(ts: unknown): string {
  if (!ts) return 'Just now';
  if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toLocaleString();
  }
  if (ts instanceof Date) return ts.toLocaleString();
  return String(ts);
}

export function SuperAdminOverviewTab({ onNavigate }: SuperAdminOverviewTabProps) {
  const [counts, setCounts] = useState<PlatformOverviewCounts | null>(null);
  const [recentAudits, setRecentAudits] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [kpi, auditPage] = await Promise.all([
        fetchPlatformOverviewCounts(),
        listAuditLogsFilteredPaginated({ page: 1, pageSize: 10, orderDirection: 'desc' }),
      ]);
      setCounts(kpi);
      setRecentAudits(auditPage.items);
    } catch (err) {
      console.error('Failed to load platform overview:', err);
      setErrorMsg('Unable to load platform overview indicators right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cards = counts
    ? [
        { label: 'Total registered users', value: counts.totalUsers, sub: `${counts.activeUsers} active · ${counts.suspendedUsers} suspended`, icon: Users, target: 'users' },
        { label: 'Students', value: counts.students, sub: 'Enrolled or onboarding learners', icon: Users, target: 'users' },
        { label: 'Academic Coaches', value: counts.academicCoaches, sub: 'Unified Coach / Mentor role', icon: ShieldCheck, target: 'oversight' },
        { label: 'Administrators', value: counts.admins, sub: `${counts.pendingInvites} pending invites`, icon: ShieldCheck, target: 'admins' },
        { label: 'Programmes', value: counts.programmes, sub: 'Configured templates', icon: BookOpen, target: 'oversight' },
        { label: 'Cohorts', value: counts.cohorts, sub: 'Version-pinned delivery cohorts', icon: BookOpen, target: 'oversight' },
        { label: 'Open interventions', value: counts.openInterventions, sub: 'Active student recovery records', icon: Activity, target: 'oversight' },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--fc-border)] pb-4">
        <div>
          <p className="text-xs font-medium text-[var(--fc-ink-muted)]">Section A · Platform Overview</p>
          <h1 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-0.5">
            FIRST CLASS Governance Console
          </h1>
          <p className="text-xs text-[var(--fc-ink-secondary)] mt-1">
            Live server-side counts across accounts, academic delivery, and platform operations.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh counts
        </button>
      </div>

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}

      {loading && !counts ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {cards.map((c) => {
            const Icon = c.icon;
            return (
              <button
                key={c.label}
                type="button"
                onClick={() => onNavigate(c.target)}
                className="text-left bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 hover:border-[var(--fc-accent)] transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[var(--fc-ink-muted)]">{c.label}</span>
                  <Icon className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                </div>
                <p className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-2 tabular-nums">
                  {c.value}
                </p>
                <p className="text-[11px] text-[var(--fc-ink-muted)] mt-1">{c.sub}</p>
              </button>
            );
          })}
        </div>
      )}

      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--fc-ink)]">Recent Audit Activity</h2>
            <p className="text-xs text-[var(--fc-ink-muted)]">Latest immutable platform governance and operations entries.</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('audit')}
            className="text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
          >
            Open Audit Centre
          </button>
        </div>

        {recentAudits.length === 0 ? (
          <p className="text-xs text-[var(--fc-ink-muted)] py-4">No audit records logged yet.</p>
        ) : (
          <div className="divide-y divide-[var(--fc-border)]">
            {recentAudits.map((log) => (
              <div key={log.id} className="py-2.5 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[var(--fc-ink)]">{log.summary}</p>
                  <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5">
                    {log.actorEmail} · <span className="font-mono">{log.action}</span>
                    {log.category ? ` · ${log.category}` : ''}
                  </p>
                </div>
                <span className="text-[11px] text-[var(--fc-ink-muted)] tabular-nums whitespace-nowrap">
                  {formatAuditTime(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
