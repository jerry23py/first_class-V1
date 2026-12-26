import { useCallback, useEffect, useState } from 'react';
import { Play, ShieldAlert, SlidersHorizontal, Users } from 'lucide-react';
import { DEFAULT_COMMUNITY_CONFIG } from '../../domain/communityEngine.ts';
import {
  getCommunityConfig,
  listAllCommunityPods,
  listPodReports,
  resolvePodReport,
  runAdminAutoPodFormation,
  saveCommunityConfig,
  updatePodActivityModeration,
} from '../../services/communityService.ts';
import {
  POD_REPORT_REASON_LABELS,
  type CommunityConfig,
  type CommunityPod,
  type PodModerationReport,
  type UserProfile,
} from '../../types/domain.ts';

interface AdminCommunityPanelProps {
  actor: UserProfile;
}

export function AdminCommunityPanel({ actor }: AdminCommunityPanelProps) {
  const [config, setConfig] = useState<CommunityConfig>({ ...DEFAULT_COMMUNITY_CONFIG });
  const [pods, setPods] = useState<CommunityPod[]>([]);
  const [reports, setReports] = useState<PodModerationReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cfg, allPods] = await Promise.all([
        getCommunityConfig(),
        listAllCommunityPods(),
      ]);
      setConfig(cfg);
      setPods(allPods);

      const allReportsNested = await Promise.all(
        allPods.slice(0, 20).map((p) => listPodReports(p.id).catch(() => [])),
      );
      setReports(
        allReportsNested
          .flat()
          .sort((a, b) => (a.status === 'open' ? -1 : b.status === 'open' ? 1 : 0)),
      );
    } catch (err) {
      console.error('Failed to load community admin data:', err);
      setError('Unable to load cross-cohort Study Pod controls.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = await saveCommunityConfig(
        {
          defaultPodMinSize: Number(config.defaultPodMinSize),
          defaultPodMaxCapacity: Number(config.defaultPodMaxCapacity),
          allowCrossCohortPods: config.allowCrossCohortPods,
          requireSameInstitution: config.requireSameInstitution,
          matchingWeights: config.matchingWeights,
          leaderboardWeights: config.leaderboardWeights,
          maxDailyActivityCount: Number(config.maxDailyActivityCount),
          maxWeeklyCollaborativeCount: Number(config.maxWeeklyCollaborativeCount),
        },
        actor.uid,
      );
      setConfig(saved);
      setNotice('Study Pod matching and Leaderboard scoring rules saved.');
      setTimeout(() => setNotice(null), 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save community settings.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunAutoFormation = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await runAdminAutoPodFormation({
        actorUid: actor.uid,
        config,
      });
      setNotice(
        `Auto-formation completed: ${res.podsCreated} new pod(s) created, ${res.suggestionsSent} student suggestion(s) sent.`,
      );
      setTimeout(() => setNotice(null), 6000);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-formation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResolveReport = async (
    report: PodModerationReport,
    status: 'resolved' | 'dismissed',
    hideActivity: boolean,
  ) => {
    setBusy(true);
    setError(null);
    try {
      await resolvePodReport({
        podId: report.podId,
        reportId: report.id,
        status,
        resolvedBy: actor.uid,
        resolutionNote: hideActivity ? 'Activity hidden by moderator.' : `Marked ${status}.`,
      });
      if (hideActivity) {
        await updatePodActivityModeration({
          podId: report.podId,
          activityId: report.targetActivityId,
          isModeratedHidden: true,
        });
      }
      setNotice(`Report marked ${status}.`);
      setTimeout(() => setNotice(null), 4000);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update report.');
    } finally {
      setBusy(false);
    }
  };

  const openReportsCount = reports.filter((r) => r.status === 'open').length;

  return (
    <section className="mt-10 pt-8 border-t border-[var(--fc-border)] space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--fc-ink)] flex items-center gap-2">
            <Users className="w-4 h-4 text-[var(--fc-accent-text)]" />
            Cross-Cohort Study Pods &amp; Academic Leaderboard Controls
          </h2>
          <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
            Configure automatic pod formation, capacities, matching priorities, anti-gaming leaderboard weights, and review moderation reports.
          </p>
        </div>
        <button
          type="button"
          disabled={busy || loading}
          onClick={() => void handleRunAutoFormation()}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer shrink-0"
        >
          <Play className="w-3.5 h-3.5" />
          Run Auto-Pod Formation
        </button>
      </div>

      {error && (
        <div className="bg-[var(--fc-danger-bg)] border border-[var(--fc-danger-border)] rounded-md px-4 py-2.5 text-xs text-[var(--fc-danger-ink)]">
          {error}
        </div>
      )}
      {notice && (
        <div className="bg-[var(--fc-forest-bg)] border border-[var(--fc-forest-border)] rounded-md px-4 py-2.5 text-xs text-[var(--fc-forest-ink)]">
          {notice}
        </div>
      )}

      {loading ? (
        <p className="text-xs text-[var(--fc-ink-muted)]">Loading community configuration…</p>
      ) : (
        <div className="grid lg:grid-cols-2 gap-6 items-start">
          {/* Config Form */}
          <form onSubmit={handleSaveConfig} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[var(--fc-ink)] flex items-center gap-1.5">
              <SlidersHorizontal className="w-4 h-4 text-[var(--fc-accent-text)]" />
              Matching &amp; Scoring Rules
            </h3>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[var(--fc-ink-muted)] mb-1">Min Pod Size</label>
                <input
                  type="number"
                  min={2}
                  max={10}
                  value={config.defaultPodMinSize}
                  onChange={(e) => setConfig({ ...config, defaultPodMinSize: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div>
                <label className="block text-[var(--fc-ink-muted)] mb-1">Max Pod Capacity</label>
                <input
                  type="number"
                  min={2}
                  max={20}
                  value={config.defaultPodMaxCapacity}
                  onChange={(e) => setConfig({ ...config, defaultPodMaxCapacity: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div>
                <label className="block text-[var(--fc-ink-muted)] mb-1">Activity Cap / Day</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={config.maxDailyActivityCount}
                  onChange={(e) => setConfig({ ...config, maxDailyActivityCount: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div>
                <label className="block text-[var(--fc-ink-muted)] mb-1">Collab Cap / Week</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={config.maxWeeklyCollaborativeCount}
                  onChange={(e) => setConfig({ ...config, maxWeeklyCollaborativeCount: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-[var(--fc-ink)]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.allowCrossCohortPods}
                  onChange={(e) => setConfig({ ...config, allowCrossCohortPods: e.target.checked })}
                />
                Allow cross-cohort pods
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.requireSameInstitution}
                  onChange={(e) => setConfig({ ...config, requireSameInstitution: e.target.checked })}
                />
                Require same institution
              </label>
            </div>

            <div className="pt-2 border-t border-[var(--fc-border)] space-y-2">
              <p className="text-xs font-medium text-[var(--fc-ink)]">Leaderboard Weights (pts)</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                {(
                  [
                    ['competencyAchievements', 'Demonstrated'],
                    ['masteryProgression', 'Progression'],
                    ['consistentParticipation', 'Study Day'],
                    ['completedActivities', 'Activity'],
                    ['academicImprovement', 'Improvement'],
                    ['collaborativeContributions', 'Collab'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-[var(--fc-ink-muted)] mb-0.5">{label}</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={config.leaderboardWeights[key]}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          leaderboardWeights: {
                            ...config.leaderboardWeights,
                            [key]: Number(e.target.value),
                          },
                        })
                      }
                      className="w-full px-2 py-1 border border-[var(--fc-border-strong)] rounded"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 text-xs font-medium rounded-md bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
              >
                Save Rules
              </button>
            </div>
          </form>

          {/* Pods Summary & Moderation Queue */}
          <div className="space-y-4">
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">
                Active Cross-Cohort Pods ({pods.length})
              </h3>
              {pods.length === 0 ? (
                <p className="text-xs text-[var(--fc-ink-muted)]">No community Study Pods formed yet.</p>
              ) : (
                <div className="divide-y divide-[var(--fc-border)] max-h-56 overflow-y-auto">
                  {pods.map((p) => (
                    <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-[var(--fc-ink)] truncate">{p.name}</p>
                        <p className="text-[var(--fc-ink-muted)] truncate">
                          {p.institution || 'Open'} · {p.department || p.courseOfStudy || 'General'} · {p.formationSource}
                        </p>
                      </div>
                      <span className="font-mono text-[var(--fc-accent-text)] whitespace-nowrap">
                        {p.activeMemberCount}/{p.maxCapacity}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[var(--fc-ink)] flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-[var(--fc-danger-ink)]" />
                Moderation Reports ({openReportsCount} open)
              </h3>
              {reports.length === 0 ? (
                <p className="text-xs text-[var(--fc-ink-muted)]">No Study Pod moderation reports submitted.</p>
              ) : (
                <div className="divide-y divide-[var(--fc-border)] max-h-64 overflow-y-auto">
                  {reports.map((r) => (
                    <div key={r.id} className="py-2.5 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--fc-ink)]">
                          {POD_REPORT_REASON_LABELS[r.reason]} · <span className="uppercase">{r.status}</span>
                        </span>
                        <span className="text-[var(--fc-ink-muted)]">by {r.reporterName}</span>
                      </div>
                      <p className="text-[var(--fc-ink-secondary)]">{r.details}</p>
                      {r.status === 'open' && (
                        <div className="flex gap-2 pt-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResolveReport(r, 'resolved', true)}
                            className="px-2.5 py-1 rounded bg-[var(--fc-burgundy)] text-white hover:opacity-90 cursor-pointer"
                          >
                            Hide Post &amp; Resolve
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResolveReport(r, 'dismissed', false)}
                            className="px-2.5 py-1 rounded border border-[var(--fc-border-strong)] text-[var(--fc-ink-secondary)] cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
