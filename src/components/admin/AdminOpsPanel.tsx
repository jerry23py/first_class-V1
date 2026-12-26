import { useCallback, useEffect, useState } from 'react';
import { Activity, Database, Download, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  buildGovernanceExportSnapshot,
  fetchOpsTelemetry,
  triggerFileDownload,
} from '../../services/modulesService.ts';
import type { OpsTelemetrySnapshot } from '../../types/domain.ts';

function formatUptime(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return `${hrs}h ${mins}m ${secs}s`;
}

export function AdminOpsPanel({ showGovernanceActions = true }: { showGovernanceActions?: boolean }) {
  const [telemetry, setTelemetry] = useState<OpsTelemetrySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportSummary, setExportSummary] = useState<{
    filename: string;
    sha256: string;
    collectionCounts: Record<string, number>;
  } | null>(null);

  const loadTelemetry = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      setTelemetry(await fetchOpsTelemetry());
    } catch (err) {
      console.error('Failed to load ops telemetry:', err);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch server telemetry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTelemetry();
  }, [loadTelemetry]);

  const handleGovernanceExport = async () => {
    setExporting(true);
    setErrorMsg(null);
    try {
      const result = await buildGovernanceExportSnapshot();
      triggerFileDownload(result.json, result.filename, 'application/json');
      setExportSummary({
        filename: result.filename,
        sha256: result.sha256,
        collectionCounts: result.collectionCounts,
      });
    } catch (err) {
      console.error('Governance export failed:', err);
      setErrorMsg('Could not generate the read-only governance export snapshot.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--fc-border)] pb-4">
        <div>
          <p className="text-xs text-[var(--fc-ink-muted)]">Module 20 · Platform Operations &amp; Governance</p>
          <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-0.5">
            Runtime Telemetry, Webhooks &amp; Safe Backups
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void loadTelemetry()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh telemetry
        </button>
      </div>

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}

      {telemetry ? (
        <>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5">
              <p className="text-xs text-[var(--fc-ink-muted)]">Server uptime</p>
              <p className="font-mono text-lg font-semibold text-[var(--fc-ink)] mt-1 tabular-nums">
                {formatUptime(telemetry.uptimeSeconds)}
              </p>
              <p className="text-[11px] text-[var(--fc-ink-muted)] mt-1">
                {telemetry.nodeVersion} · {telemetry.memoryHeapUsedMb} MB heap
              </p>
            </div>
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5">
              <p className="text-xs text-[var(--fc-ink-muted)]">API requests / errors</p>
              <p className="font-mono text-lg font-semibold text-[var(--fc-ink)] mt-1 tabular-nums">
                {telemetry.totalRequests} / {telemetry.errorResponses}
              </p>
              <p className="text-[11px] text-[var(--fc-ink-muted)] mt-1">
                Rate-limit blocks: {telemetry.rateLimitHits}
              </p>
            </div>
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5">
              <p className="text-xs text-[var(--fc-ink-muted)]">AI Coach briefings</p>
              <p className="font-mono text-lg font-semibold text-[var(--fc-ink)] mt-1 tabular-nums">
                {telemetry.aiCoachCalls}
              </p>
              <p className="text-[11px] text-[var(--fc-ink-muted)] mt-1">
                Gemini key: {telemetry.geminiConfigured ? 'Configured' : 'Not set'}
              </p>
            </div>
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5">
              <p className="text-xs text-[var(--fc-ink-muted)]">Rate limiter backend</p>
              <p className="text-sm font-semibold text-[var(--fc-ink)] mt-1">
                {telemetry.rateLimiterBackend === 'redis_distributed'
                  ? 'Upstash Redis (distributed)'
                  : 'In-memory sliding window'}
              </p>
              <p className="text-[11px] text-[var(--fc-ink-muted)] mt-1">
                Tally webhook: {telemetry.tallyWebhookConfigured ? 'Active (HMAC)' : '503 until secret set'}
              </p>
            </div>
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
              <Activity className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              Recent verified Tally webhook events ({telemetry.webhookEventsReceived} total)
            </div>
            <p className="text-xs text-[var(--fc-ink-muted)]">
              POST /api/webhooks/tally verifies HMAC-SHA256 signatures via TALLY_WEBHOOK_SECRET, deduplicates retries, routes forms by category (registration, onboarding, weekly check-in, feedback), creates coach alerts, and keeps legacy weekly self-report risk bands (0–3 / 4–7 / 8+) separate from the Academic Risk Engine.
            </p>
            {telemetry.recentWebhooks.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)] pt-1">No verified webhook events recorded in the current server process.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--fc-border)] text-[var(--fc-ink-muted)]">
                      <th className="py-2 pr-4 font-medium">Received</th>
                      <th className="py-2 pr-4 font-medium">Form</th>
                      <th className="py-2 pr-4 font-medium">Event</th>
                      <th className="py-2 font-medium">Legacy Risk Band</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--fc-border)]">
                    {telemetry.recentWebhooks.map((wh) => (
                      <tr key={wh.id}>
                        <td className="py-2 pr-4 font-mono tabular-nums">{wh.receivedAt}</td>
                        <td className="py-2 pr-4 text-[var(--fc-ink)]">{wh.formName}</td>
                        <td className="py-2 pr-4 text-[var(--fc-ink-secondary)]">{wh.eventType}</td>
                        <td className="py-2 font-medium text-[var(--fc-accent-text)]">{wh.legacyRiskBand}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}

      {showGovernanceActions ? (
        <div className="grid lg:grid-cols-2 gap-6 items-start">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
              <ShieldCheck className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              Read-Only Governance Snapshot Export
            </div>
            <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed">
              Exports programmes, cohorts, metric definitions, intervention rules, opportunities, graduation criteria, alumni events, and audit logs as JSON with a SHA-256 integrity hash. Excludes student PII collections and never modifies Firestore.
            </p>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleGovernanceExport()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {exporting ? 'Generating snapshot...' : 'Export governance JSON + SHA-256'}
            </button>
            {exportSummary ? (
              <div className="mt-2 p-3 rounded-md bg-[var(--fc-surface-muted)] border border-[var(--fc-border)] text-[11px] space-y-1.5">
                <p className="font-semibold text-[var(--fc-ink)]">{exportSummary.filename}</p>
                <p className="font-mono break-all text-[var(--fc-ink-secondary)]">SHA-256: {exportSummary.sha256}</p>
                <p className="text-[var(--fc-ink-muted)]">
                  {Object.entries(exportSummary.collectionCounts)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(' · ')}
                </p>
              </div>
            ) : null}
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
              <Database className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              Firestore Composite Index Deployment
            </div>
            <p className="text-xs text-[var(--fc-ink-secondary)] leading-relaxed">
              Security rules deploy automatically inside AI Studio. Composite indexes in <code className="font-mono text-[var(--fc-ink)]">firestore.indexes.json</code> (28 indexes) must be deployed once via Firebase CLI from a local terminal:
            </p>
            <pre className="p-3 rounded-md bg-[#141A21] text-[#F1F5F9] text-xs font-mono overflow-x-auto">
              firebase deploy --only firestore:indexes --project gen-lang-client-0138684628
            </pre>
            <p className="text-[11px] text-[var(--fc-ink-muted)]">
              WhatsApp delivery uses Twilio when TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_WHATSAPP_FROM are set in server secrets. Automated email delivery, external storage migration, and payment/pricing gateways are not enabled for now.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
