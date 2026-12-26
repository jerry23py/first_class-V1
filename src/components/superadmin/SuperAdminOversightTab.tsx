import { useCallback, useEffect, useState } from 'react';
import { Eye, RefreshCw } from 'lucide-react';
import {
  fetchAcademicOversightSummary,
  type CohortOversightRow,
} from '../../services/superAdminService.ts';
import { STATUS_LABELS, type Programme } from '../../types/domain.ts';

export function SuperAdminOversightTab() {
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [cohorts, setCohorts] = useState<CohortOversightRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchAcademicOversightSummary();
      setProgrammes(res.programmes);
      setCohorts(res.cohorts);
    } catch (err) {
      console.error('Academic oversight load failed:', err);
      setErrorMsg('Unable to load academic operations oversight data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--fc-border)] pb-4">
        <div>
          <p className="text-xs font-medium text-[var(--fc-ink-muted)]">Section E · Academic Operations Oversight</p>
          <h1 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-0.5">
            Programmes, Cohorts &amp; Coach Coverage
          </h1>
          <p className="text-xs text-[var(--fc-ink-secondary)] mt-1">
            Read-only platform-wide oversight. Academic measurements, mastery records, and student evidence cannot be silently altered here.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      <div className="p-3.5 rounded-md border border-[var(--fc-border)] bg-[var(--fc-canvas)] text-xs text-[var(--fc-ink-secondary)] flex items-center gap-2">
        <Eye className="w-4 h-4 text-[var(--fc-accent-text)] shrink-0" aria-hidden="true" />
        Read-only governance view — to author curriculum or manage enrolments, switch to <strong>Programme Studio</strong>.
      </div>

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}

      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
        <h2 className="text-sm font-semibold text-[var(--fc-ink)]">Programmes ({programmes.length})</h2>
        {programmes.length === 0 ? (
          <p className="text-xs text-[var(--fc-ink-muted)] py-3">
            {loading ? 'Loading programmes...' : 'No programmes configured yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--fc-border)] text-[11px] uppercase tracking-wider text-[var(--fc-ink-muted)]">
                  <th className="py-2 pr-4">Code</th>
                  <th className="py-2 pr-4">Title</th>
                  <th className="py-2 pr-4">Duration</th>
                  <th className="py-2 pr-4">Active Version</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--fc-border)]">
                {programmes.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-4 font-mono text-[var(--fc-ink)]">{p.code}</td>
                    <td className="py-2.5 pr-4 font-medium text-[var(--fc-ink)]">{p.title}</td>
                    <td className="py-2.5 pr-4 tabular-nums text-[var(--fc-ink-secondary)]">{p.durationWeeks} wk</td>
                    <td className="py-2.5 pr-4 font-mono text-[11px] text-[var(--fc-ink-muted)]">
                      {p.activeVersionId || '—'}
                    </td>
                    <td className="py-2.5 text-[var(--fc-ink-secondary)]">{STATUS_LABELS[p.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
        <h2 className="text-sm font-semibold text-[var(--fc-ink)]">
          Cohorts &amp; Academic Coach Assignments ({cohorts.length})
        </h2>
        {cohorts.length === 0 ? (
          <p className="text-xs text-[var(--fc-ink-muted)] py-3">
            {loading ? 'Loading cohorts...' : 'No cohorts created yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--fc-border)] text-[11px] uppercase tracking-wider text-[var(--fc-ink-muted)]">
                  <th className="py-2 pr-4">Cohort</th>
                  <th className="py-2 pr-4">Programme / Version</th>
                  <th className="py-2 pr-4">Active Students</th>
                  <th className="py-2 pr-4">Academic Coaches</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--fc-border)]">
                {cohorts.map((row) => (
                  <tr key={row.cohort.id}>
                    <td className="py-2.5 pr-4">
                      <p className="font-medium text-[var(--fc-ink)]">{row.cohort.name}</p>
                      <p className="text-[11px] text-[var(--fc-ink-muted)] font-mono">{row.cohort.code}</p>
                    </td>
                    <td className="py-2.5 pr-4">
                      <p className="text-[var(--fc-ink)]">{row.programmeTitle}</p>
                      <p className="text-[11px] text-[var(--fc-ink-muted)] font-mono">{row.cohort.versionId}</p>
                    </td>
                    <td className="py-2.5 pr-4 tabular-nums text-[var(--fc-ink)]">
                      {row.studentCount} / {row.cohort.capacity ?? '—'}
                    </td>
                    <td className="py-2.5 pr-4 text-[var(--fc-ink-secondary)]">
                      {row.coachCount > 0 ? row.coaches.join(', ') : 'Unassigned'}
                    </td>
                    <td className="py-2.5 text-[var(--fc-ink-secondary)]">{row.cohort.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
