import { useCallback, useEffect, useMemo, useState } from 'react';
import { Database, Download, RefreshCw, Settings, ShieldCheck } from 'lucide-react';
import firebaseConfig from '../../../firebase-applet-config.json';
import { useCursorPagination } from '../../hooks/useCursorPagination.ts';
import { AdminOpsPanel } from '../admin/AdminOpsPanel.tsx';
import {
  buildGovernanceExportSnapshot,
  triggerFileDownload,
} from '../../services/modulesService.ts';
import {
  DEFAULT_SYSTEM_CONFIG,
  fetchSuperAdminIntegrationStatus,
  getGlobalSystemConfig,
  getPlatformGovernanceMeta,
  listAuditLogsFilteredPaginated,
  recordBackupExportMeta,
  saveGlobalSystemConfig,
  type IntegrationStatusResponse,
} from '../../services/superAdminService.ts';
import type {
  AuditCategory,
  AuditLog,
  PlatformGovernanceMeta,
  SystemConfig,
  UserProfile,
} from '../../types/domain.ts';
import { PaginationControls } from '../common/PaginationControls.tsx';
import { SensitiveActionModal } from '../common/SensitiveActionModal.tsx';

interface SuperAdminSystemTabProps {
  actor: UserProfile;
  mode: 'config' | 'audit' | 'maintenance';
}

const AUDIT_CATEGORIES: Array<AuditCategory | 'all'> = [
  'all',
  'admin',
  'permission',
  'user',
  'config',
  'maintenance',
  'oversight',
  'auth',
  'academic',
];

function formatTs(ts: unknown): string {
  if (!ts) return '—';
  if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toLocaleString();
  }
  if (ts instanceof Date) return ts.toLocaleString();
  return String(ts);
}

export function SuperAdminSystemTab({ actor, mode }: SuperAdminSystemTabProps) {
  const [config, setConfig] = useState<Omit<SystemConfig, 'id' | 'updatedBy' | 'updatedAt'>>(
    DEFAULT_SYSTEM_CONFIG,
  );
  const [integrations, setIntegrations] = useState<IntegrationStatusResponse | null>(null);
  const [meta, setMeta] = useState<PlatformGovernanceMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [confirmSaveConfig, setConfirmSaveConfig] = useState(false);

  // Audit filter state
  const [auditCategory, setAuditCategory] = useState<AuditCategory | 'all'>('all');
  const [auditSearch, setAuditSearch] = useState('');

  const auditPagination = useCursorPagination<AuditLog>({
    initialPageSize: 10,
    initialSortDirection: 'desc',
    fetcher: ({ page, pageSize, sortDirection, afterCursor }) =>
      listAuditLogsFilteredPaginated({
        page,
        pageSize,
        category: auditCategory,
        orderDirection: sortDirection,
        afterCursor,
      }),
  });

  const loadConfigAndMeta = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [cfg, govMeta] = await Promise.all([
        getGlobalSystemConfig(),
        getPlatformGovernanceMeta(),
      ]);
      setConfig({
        maintenanceMode: cfg.maintenanceMode,
        maintenanceMessage: cfg.maintenanceMessage,
        allowPublicSignup: cfg.allowPublicSignup,
        requireVerifiedEmail: cfg.requireVerifiedEmail,
        notifications: cfg.notifications,
      });
      setMeta(govMeta);
      try {
        setIntegrations(await fetchSuperAdminIntegrationStatus());
      } catch {
        setIntegrations(null);
      }
    } catch (err) {
      console.error('Failed to load system settings:', err);
      setErrorMsg('Unable to load system configuration right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mode === 'audit') {
      void auditPagination.loadPage(1);
    } else {
      void loadConfigAndMeta();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, auditCategory]);

  const filteredAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditPagination.items;
    return auditPagination.items.filter(
      (log) =>
        log.summary.toLowerCase().includes(q) ||
        log.actorEmail.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        (log.reason ?? '').toLowerCase().includes(q) ||
        (log.entityId ?? '').toLowerCase().includes(q),
    );
  }, [auditPagination.items, auditSearch]);

  const handleSaveConfigConfirm = async (reason: string) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    await saveGlobalSystemConfig({ actor, next: config, reason });
    setConfirmSaveConfig(false);
    setNoticeMsg('Platform configuration saved and logged to the audit trail.');
  };

  const handleExportSnapshot = async () => {
    setExporting(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const snap = await buildGovernanceExportSnapshot();
      triggerFileDownload(snap.json, snap.filename, 'application/json');
      await recordBackupExportMeta({ actor, sha256: snap.sha256 });
      setMeta(await getPlatformGovernanceMeta());
      setNoticeMsg(`Exported read-only snapshot ${snap.filename} (SHA-256 recorded).`);
    } catch (err) {
      console.error('Snapshot export failed:', err);
      setErrorMsg('Unable to export the read-only governance snapshot.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--fc-border)] pb-4">
        <div>
          <p className="text-xs font-medium text-[var(--fc-ink-muted)]">
            {mode === 'config'
              ? 'Section F · System Configuration'
              : mode === 'audit'
                ? 'Section G · Security & Audit Centre'
                : 'Section H · Data & Maintenance'}
          </p>
          <h1 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-0.5">
            {mode === 'config'
              ? 'Platform Settings & Integration Status'
              : mode === 'audit'
                ? 'Immutable Audit Trail'
                : 'Database Governance & Safe Backups'}
          </h1>
        </div>
        <button
          type="button"
          onClick={() =>
            mode === 'audit' ? auditPagination.refresh() : void loadConfigAndMeta()
          }
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Refresh
        </button>
      </div>

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}
      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-xs text-[var(--fc-forest-ink)]">
          {noticeMsg}
        </div>
      ) : null}

      {mode === 'config' ? (
        <div className="grid xl:grid-cols-2 gap-6 items-start">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
              <Settings className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              Global Platform Settings
            </div>

            {loading ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">Loading settings...</p>
            ) : (
              <div className="space-y-3 text-xs">
                <label className="flex items-center justify-between gap-3 p-3 rounded-md border border-[var(--fc-border)] cursor-pointer">
                  <span>
                    <strong className="block text-[var(--fc-ink)]">Maintenance mode banner</strong>
                    <span className="text-[11px] text-[var(--fc-ink-muted)]">Displays an operational notice banner to non-Super-Admin users.</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={config.maintenanceMode}
                    onChange={(e) => setConfig({ ...config, maintenanceMode: e.target.checked })}
                  />
                </label>

                <textarea
                  rows={2}
                  value={config.maintenanceMessage}
                  onChange={(e) => setConfig({ ...config, maintenanceMessage: e.target.value })}
                  placeholder="Optional maintenance notice message shown to users..."
                  className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
                />

                <label className="flex items-center justify-between gap-3 p-3 rounded-md border border-[var(--fc-border)] cursor-pointer">
                  <span>
                    <strong className="block text-[var(--fc-ink)]">Allow public student registration</strong>
                    <span className="text-[11px] text-[var(--fc-ink-muted)]">Super Admin accounts can never be created via public signup.</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={config.allowPublicSignup}
                    onChange={(e) => setConfig({ ...config, allowPublicSignup: e.target.checked })}
                  />
                </label>

                <label className="flex items-center justify-between gap-3 p-3 rounded-md border border-[var(--fc-border)] cursor-pointer">
                  <span>
                    <strong className="block text-[var(--fc-ink)]">In-app notifications enabled</strong>
                    <span className="text-[11px] text-[var(--fc-ink-muted)]">SMS, WhatsApp, and payment providers remain deferred per directive.</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={config.notifications.inAppEnabled}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        notifications: { ...config.notifications, inAppEnabled: e.target.checked },
                      })
                    }
                  />
                </label>

                <button
                  type="button"
                  onClick={() => setConfirmSaveConfig(true)}
                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                >
                  Save configuration (audited)
                </button>
              </div>
            )}
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
              <ShieldCheck className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              Integration Configuration Status
            </div>
            <p className="text-[11px] text-[var(--fc-ink-muted)]">
              Displays readiness flags only. API keys, tokens, and secrets are never exposed to the browser.
            </p>
            <div className="divide-y divide-[var(--fc-border)] text-xs">
              {[
                { label: 'Gemini AI Coach API key', status: integrations ? (integrations.geminiConfigured ? 'Configured' : 'Not set') : 'Unavailable' },
                { label: 'Tally HMAC Webhook Secret', status: integrations ? (integrations.tallyWebhookConfigured ? 'Configured' : 'Not set (503)') : 'Unavailable' },
                { label: 'Tally Weekly Form URL', status: integrations ? (integrations.tallyWeeklyFormConfigured ? 'Configured' : 'Not set') : 'Unavailable' },
                {
                  label: 'WhatsApp Provider (Twilio)',
                  status: integrations
                    ? integrations.whatsappConfigured
                      ? 'Configured (Twilio)'
                      : 'Not configured'
                    : 'Unavailable',
                },
                {
                  label: 'Automated Email Provider',
                  status: 'Not enabled (manual mailto)',
                },
                { label: 'Upstash Redis Rate Limiter', status: integrations ? (integrations.upstashRedisConfigured ? 'Distributed' : 'In-memory fallback') : 'Unavailable' },
                { label: 'SUPER_ADMIN_EMAILS Allowlist', status: integrations ? (integrations.superAdminAllowlistConfigured ? 'Configured' : 'Bootstrap default') : 'Unavailable' },
                { label: 'Email Verification Gate', status: 'Enforced in app & rules' },
                { label: 'External Storage Migration', status: 'Deferred' },
                { label: 'Payments & Pricing', status: 'Deferred' },
              ].map((item) => (
                <div key={item.label} className="py-2.5 flex items-center justify-between gap-2">
                  <span className="text-[var(--fc-ink)]">{item.label}</span>
                  <span className="font-mono text-[11px] text-[var(--fc-ink-secondary)]">{item.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {mode === 'audit' ? (
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
          <PaginationControls
            meta={auditPagination.meta}
            loading={auditPagination.loading}
            onPageChange={auditPagination.changePage}
            onPageSizeChange={auditPagination.changePageSize}
            searchQuery={auditSearch}
            onSearchChange={setAuditSearch}
            searchPlaceholder="Filter loaded page by actor, summary, action, or reason..."
            sortDirection={auditPagination.sortDirection}
            onSortDirectionChange={auditPagination.changeSortDirection}
            filterSlot={
              <select
                aria-label="Filter audit category"
                value={auditCategory}
                onChange={(e) => setAuditCategory(e.target.value as AuditCategory | 'all')}
                className="px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
              >
                {AUDIT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === 'all' ? 'All categories' : cat}
                  </option>
                ))}
              </select>
            }
          />

          <div className="divide-y divide-[var(--fc-border)]">
            {filteredAudits.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--fc-ink-muted)]">
                {auditPagination.loading ? 'Loading audit trail...' : 'No audit records match.'}
              </p>
            ) : (
              filteredAudits.map((log) => (
                <div key={log.id} className="py-3 space-y-1 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-medium text-[var(--fc-ink)]">{log.summary}</p>
                    <span className="text-[11px] text-[var(--fc-ink-muted)] tabular-nums">
                      {formatTs(log.createdAt)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--fc-ink-secondary)]">
                    Actor: <strong>{log.actorEmail}</strong>
                    {log.actorRole ? ` (${log.actorRole})` : ''} · Action:{' '}
                    <span className="font-mono">{log.action}</span>
                    {log.category ? ` · Category: ${log.category}` : ''}
                    {log.targetUid ? ` · Target: ${log.targetUid}` : ''}
                  </p>
                  {log.reason ? (
                    <p className="text-[11px] text-[var(--fc-ink-muted)]">Reason: {log.reason}</p>
                  ) : null}
                  {log.beforeSummary || log.afterSummary ? (
                    <p className="text-[11px] font-mono text-[var(--fc-ink-muted)]">
                      {log.beforeSummary ? `Before: ${log.beforeSummary}` : ''}
                      {log.beforeSummary && log.afterSummary ? ' → ' : ''}
                      {log.afterSummary ? `After: ${log.afterSummary}` : ''}
                    </p>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}

      {mode === 'maintenance' ? (
        <div className="grid xl:grid-cols-2 gap-6 items-start">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
              <Database className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              Database &amp; Governance Metadata
            </div>
            <div className="divide-y divide-[var(--fc-border)] text-xs">
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[var(--fc-ink-muted)]">Firebase Project ID</span>
                <span className="font-mono text-[var(--fc-ink)]">{firebaseConfig.projectId}</span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[var(--fc-ink-muted)]">Firestore Database ID</span>
                <span className="font-mono text-[var(--fc-ink)] text-right break-all">{firebaseConfig.firestoreDatabaseId}</span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[var(--fc-ink-muted)]">Active Super Admins (last tracked)</span>
                <span className="font-mono text-[var(--fc-ink)] tabular-nums">{meta?.activeSuperAdminCount ?? 1}</span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[var(--fc-ink-muted)]">Last Governance Snapshot</span>
                <span className="font-mono text-[var(--fc-ink)]">{meta?.lastBackupExportAt ? new Date(meta.lastBackupExportAt).toLocaleString() : 'Not yet exported'}</span>
              </div>
              {meta?.lastBackupChecksum ? (
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-[var(--fc-ink-muted)]">Last SHA-256 Prefix</span>
                  <span className="font-mono text-[var(--fc-ink)]">{meta.lastBackupChecksum.slice(0, 20)}…</span>
                </div>
              ) : null}
            </div>
            <p className="text-[11px] text-[var(--fc-ink-muted)]">
              Database resets and unrestricted deletions are intentionally disabled. Credentials and secrets are never exposed in this console.
            </p>
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--fc-ink)]">Safe Backup Export &amp; Index Deployment</h2>
            <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed">
              Generate a read-only JSON governance snapshot with a SHA-256 checksum for verification and archival.
            </p>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportSnapshot()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-60 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {exporting ? 'Exporting snapshot...' : 'Export governance snapshot (JSON)'}
            </button>
            <div className="pt-3 border-t border-[var(--fc-border)] space-y-2">
              <p className="text-xs font-medium text-[var(--fc-ink)]">Composite Index CLI Reminder (28 indexes)</p>
              <pre className="p-3 rounded-md bg-[#141A21] text-[#F1F5F9] text-[11px] font-mono overflow-x-auto">
                firebase deploy --only firestore:indexes --project {firebaseConfig.projectId}
              </pre>
            </div>
          </div>
          <div className="xl:col-span-2 pt-2">
            <AdminOpsPanel showGovernanceActions={false} />
          </div>
        </div>
      ) : null}

      <SensitiveActionModal
        open={confirmSaveConfig}
        title="Save global platform configuration"
        description="Changing global settings affects platform availability and registration behavior. This change is audited."
        confirmLabel="Save configuration"
        onCancel={() => setConfirmSaveConfig(false)}
        onConfirm={handleSaveConfigConfirm}
      />
    </div>
  );
}
