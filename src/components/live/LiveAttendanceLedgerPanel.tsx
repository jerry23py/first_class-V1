import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { formatDurationCompact } from '../../domain/livePodsEngine.ts';
import { recordAttendance } from '../../services/livePodsService.ts';
import {
  fetchLiveAttendanceLedger,
  type LiveAttendanceLedgerResponse,
} from '../../services/liveRoomService.ts';
import { ATTENDANCE_STATUS_LABELS, type UserProfile } from '../../types/domain.ts';

interface LiveAttendanceLedgerPanelProps {
  cohortId: string;
  sessionId: string;
  actor: UserProfile;
  onSynced?: () => void;
}

export function LiveAttendanceLedgerPanel({
  cohortId,
  sessionId,
  actor,
  onSynced,
}: LiveAttendanceLedgerPanelProps) {
  const [ledger, setLedger] = useState<LiveAttendanceLedgerResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchLiveAttendanceLedger({ cohortId, sessionId });
      setLedger(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load verified attendance ledger.');
    } finally {
      setLoading(false);
    }
  }, [cohortId, sessionId]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  const handleSyncToFirestore = async () => {
    if (!ledger || ledger.scope !== 'host' || ledger.participants.length === 0) return;
    setSyncing(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      for (const row of ledger.participants) {
        if (row.role === 'host') continue;
        await recordAttendance({
          cohortId,
          sessionId,
          userId: row.userId,
          displayName: row.displayName,
          status: row.status,
          note: `Synced from LiveKit room ledger (${formatDurationCompact(row.totalDurationSeconds)}, ${row.joinCount} join(s), ${row.rejoinCount} rejoin(s)).`,
          joinCount: row.joinCount,
          rejoinCount: row.rejoinCount,
          totalDurationSeconds: row.totalDurationSeconds,
          firstJoinedAt: row.firstJoinedAt,
          lastLeftAt: row.lastLeftAt,
          actorUid: actor.uid,
          actorEmail: actor.email,
          skipAuditLog: true,
        });
      }
      setNoticeMsg('Verified room attendance synced to cohort attendance records (does not affect mastery).');
      onSynced?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to sync attendance records.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[var(--fc-accent-text)]" />
          <div>
            <p className="text-xs font-semibold text-[var(--fc-ink)]">
              Verified LiveKit Attendance Telemetry
            </p>
            <p className="text-[11px] text-[var(--fc-ink-muted)]">
              Deduplicated by user across reconnects &amp; multiple tabs · Engagement evidence only
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadLedger()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[11px] font-medium"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {ledger?.scope === 'host' && ledger.participants.some((p) => p.role !== 'host') ? (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncToFirestore()}
              className="px-2.5 py-1 rounded bg-[var(--fc-accent)] text-white text-[11px] font-semibold disabled:opacity-60"
            >
              {syncing ? 'Syncing...' : 'Sync to Attendance Records'}
            </button>
          ) : null}
        </div>
      </div>

      {errorMsg ? (
        <p className="text-xs text-rose-700 dark:text-rose-200">{errorMsg}</p>
      ) : null}
      {noticeMsg ? (
        <p className="text-xs text-emerald-700 dark:text-emerald-300">{noticeMsg}</p>
      ) : null}

      {ledger && ledger.participants.length === 0 ? (
        <p className="text-xs text-[var(--fc-ink-muted)]">
          No verified LiveKit webhook join events recorded for this room yet. Events appear automatically once participants join a configured LiveKit server.
        </p>
      ) : ledger ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--fc-border)] text-[11px] text-[var(--fc-ink-muted)]">
                <th className="py-1.5 pr-3">Participant</th>
                <th className="py-1.5 pr-3">Role</th>
                <th className="py-1.5 pr-3">Duration</th>
                <th className="py-1.5 pr-3">Joins / Rejoins</th>
                <th className="py-1.5 pr-3">Calculated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--fc-border)]">
              {ledger.participants.map((row) => (
                <tr key={row.userId}>
                  <td className="py-1.5 pr-3 font-medium text-[var(--fc-ink)]">
                    {row.displayName}
                    {row.activeConnectionSids.length > 0 ? (
                      <span className="ml-1.5 text-[10px] text-emerald-600 dark:text-emerald-400">● in room</span>
                    ) : null}
                  </td>
                  <td className="py-1.5 pr-3 capitalize text-[var(--fc-ink-muted)]">{row.role}</td>
                  <td className="py-1.5 pr-3 tabular-nums text-[var(--fc-ink-secondary)]">
                    {formatDurationCompact(row.totalDurationSeconds)}
                  </td>
                  <td className="py-1.5 pr-3 tabular-nums text-[var(--fc-ink-muted)]">
                    {row.joinCount} / {row.rejoinCount}
                  </td>
                  <td className="py-1.5 pr-3 font-medium text-[var(--fc-ink)]">
                    {ATTENDANCE_STATUS_LABELS[row.status]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
