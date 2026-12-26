import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  MessageSquare,
  PlayCircle,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  buildResumedMediaUrl,
  formatTimestamp,
  isPlaybackCompleted,
  parseTimestampInput,
  resolveCompletionThresholdRatio,
  shouldOfferResume,
} from '../../domain/phaseDEngine.ts';
import { resolveMediaAsset } from '../../lib/storageAdapter.ts';
import {
  requestVideoPlaybackTicket,
  type PlaybackTicketResponse,
} from '../../services/mediaService.ts';
import {
  BLOCK_TYPE_LABELS,
  BlockType,
  CompletionKind,
  type PlaybackProgress,
} from '../../types/domain.ts';
import { VideoPlayer } from './VideoPlayer.tsx';

export interface RenderableBlock {
  blockId: string;
  blockType: BlockType;
  title: string;
  subtitle?: string;
  summary?: string;
  body?: string;
  resourceUrl?: string;
  promptText?: string;
  keyTakeaways?: string[];
  estimatedMinutes?: number;
  required: boolean;
  downloadAllowed: boolean;
  contentVersion: number;
  videoCompletionPercent?: number;
}

export interface SavePlaybackPayload {
  blockId: string;
  positionSeconds: number;
  durationSeconds: number;
  completed?: boolean;
}

interface BlockRendererProps {
  block: RenderableBlock;
  cohortId?: string;
  weekId?: string;
  isPreview?: boolean;
  isCompleted?: boolean;
  savedReflection?: string;
  saving?: boolean;
  savedPlayback?: PlaybackProgress | null;
  onSavePlayback?: (payload: SavePlaybackPayload) => Promise<void>;
  onComplete?: (block: RenderableBlock, kind: CompletionKind, reflectionText?: string) => Promise<void>;
}

export function BlockRenderer({
  block,
  cohortId,
  weekId,
  isPreview = false,
  isCompleted = false,
  savedReflection = '',
  saving = false,
  savedPlayback = null,
  onSavePlayback,
  onComplete,
}: BlockRendererProps) {
  const [reflectionDraft, setReflectionDraft] = useState(savedReflection);
  const [resumePromptDismissed, setResumePromptDismissed] = useState(false);
  const [embedStartSeconds, setEmbedStartSeconds] = useState<number>(0);
  const [seekRequest, setSeekRequest] = useState<{ seconds: number; nonce: number; autoPlay?: boolean } | null>(null);
  const [manualTimeDraft, setManualTimeDraft] = useState('');
  const [playbackNotice, setPlaybackNotice] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [savingPlayback, setSavingPlayback] = useState(false);

  const [ticket, setTicket] = useState<PlaybackTicketResponse | null>(null);
  const [ticketLoading, setTicketLoading] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);

  const lastPositionRef = useRef<number>(savedPlayback?.positionSeconds ?? 0);
  const lastDurationRef = useRef<number>(savedPlayback?.durationSeconds ?? 0);
  const onSavePlaybackRef = useRef(onSavePlayback);
  onSavePlaybackRef.current = onSavePlayback;

  const media = resolveMediaAsset(block.resourceUrl, block.blockType);
  const thresholdRatio = resolveCompletionThresholdRatio(block.videoCompletionPercent);
  const thresholdPercent = Math.round(thresholdRatio * 100);

  const offerResume = Boolean(
    !isPreview &&
      savedPlayback &&
      shouldOfferResume({
        positionSeconds: savedPlayback.positionSeconds,
        durationSeconds: savedPlayback.durationSeconds,
        completed: savedPlayback.completed,
        completionThresholdRatio: thresholdRatio,
      }),
  );

  const videoWatched = Boolean(
    savedPlayback &&
      isPlaybackCompleted({
        positionSeconds: savedPlayback.positionSeconds,
        durationSeconds: savedPlayback.durationSeconds,
        completed: savedPlayback.completed,
        completionThresholdRatio: thresholdRatio,
      }),
  );

  useEffect(() => {
    lastPositionRef.current = savedPlayback?.positionSeconds ?? 0;
    lastDurationRef.current = savedPlayback?.durationSeconds ?? 0;
  }, [savedPlayback?.positionSeconds, savedPlayback?.durationSeconds]);

  useEffect(() => {
    setResumePromptDismissed(false);
    setEmbedStartSeconds(0);
    setSeekRequest(null);
    setPlaybackNotice(null);
    setPlaybackError(null);
  }, [block.blockId]);

  const loadPlaybackTicket = useCallback(
    async (forceTokenRefresh = false): Promise<boolean> => {
      if (block.blockType !== BlockType.VIDEO || !media.requiresAuthTicket || !media.videoId) {
        setTicket(null);
        setTicketError(null);
        return false;
      }
      setTicketLoading(true);
      setTicketError(null);
      try {
        const res = await requestVideoPlaybackTicket({
          videoId: media.videoId,
          cohortId,
          weekId,
          blockId: block.blockId,
          preview: isPreview,
          forceTokenRefresh,
        });
        setTicket(res);
        return true;
      } catch (err) {
        const statusCode = (err as Error & { statusCode?: number }).statusCode;
        if (statusCode === 401) {
          setTicketError('Your session expired. Sign in again to stream this video.');
        } else if (statusCode === 403) {
          setTicketError('This video is restricted until you are enrolled and the week is released.');
        } else if (statusCode === 404) {
          setTicketError('This uploaded video could not be found in storage.');
        } else {
          setTicketError(err instanceof Error ? err.message : 'Unable to prepare secure video playback.');
        }
        return false;
      } finally {
        setTicketLoading(false);
      }
    },
    [block.blockId, block.blockType, cohortId, isPreview, media.requiresAuthTicket, media.videoId, weekId],
  );

  useEffect(() => {
    if (block.blockType === BlockType.VIDEO && media.requiresAuthTicket && media.videoId) {
      void loadPlaybackTicket(false);
    } else {
      setTicket(null);
      setTicketError(null);
    }
  }, [block.blockType, loadPlaybackTicket, media.requiresAuthTicket, media.videoId]);

  const flushPlaybackSave = useCallback(
    async (positionSeconds: number, durationSeconds: number, completed?: boolean, silent = false) => {
      if (isPreview || !onSavePlaybackRef.current) return;
      const safePos = Math.max(0, Math.round(positionSeconds));
      const safeDur = Math.max(0, Math.round(durationSeconds));
      lastPositionRef.current = safePos;
      lastDurationRef.current = safeDur;
      if (!silent) {
        setSavingPlayback(true);
        setPlaybackError(null);
      }
      try {
        await onSavePlaybackRef.current({
          blockId: block.blockId,
          positionSeconds: safePos,
          durationSeconds: safeDur,
          completed,
        });
        if (!silent) {
          setPlaybackNotice(
            completed
              ? 'Video marked as watched (engagement only — does not certify mastery).'
              : `Saved position at ${formatTimestamp(safePos)}.`,
          );
        }
      } catch (err) {
        console.error('Failed to save playback progress:', err);
        if (!silent) {
          setPlaybackError('Could not save video playback position.');
        }
      } finally {
        if (!silent) setSavingPlayback(false);
      }
    },
    [block.blockId, isPreview],
  );

  const handleResumePlayback = () => {
    if (!savedPlayback) return;
    setResumePromptDismissed(true);
    if (media.isDirectVideo) {
      setSeekRequest({
        seconds: savedPlayback.positionSeconds,
        nonce: Date.now(),
        autoPlay: true,
      });
    } else {
      setEmbedStartSeconds(savedPlayback.positionSeconds);
    }
  };

  const handleRestartPlayback = () => {
    setResumePromptDismissed(true);
    setEmbedStartSeconds(0);
    if (media.isDirectVideo) {
      setSeekRequest({ seconds: 0, nonce: Date.now(), autoPlay: true });
    }
    if (!isPreview && onSavePlayback && !videoWatched) {
      void flushPlaybackSave(0, lastDurationRef.current, false, true);
    }
  };

  const handleSaveManualCheckpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseTimestampInput(manualTimeDraft);
    if (parsed === null) {
      setPlaybackError('Enter a valid timestamp such as 04:30 or 270.');
      return;
    }
    setManualTimeDraft('');
    await flushPlaybackSave(parsed, lastDurationRef.current, false, false);
  };

  const handleVideoPlayerProgress = useCallback(
    async (params: {
      positionSeconds: number;
      durationSeconds: number;
      completed?: boolean;
      silent?: boolean;
    }) => {
      await flushPlaybackSave(
        params.positionSeconds,
        params.durationSeconds,
        params.completed,
        Boolean(params.silent),
      );
    },
    [flushPlaybackSave],
  );

  const handleStreamError = useCallback(
    async ({ canRefreshTicket }: { code: number | null; canRefreshTicket: boolean }) => {
      if (!canRefreshTicket || !media.requiresAuthTicket) return false;
      return loadPlaybackTicket(true);
    },
    [loadPlaybackTicket, media.requiresAuthTicket],
  );

  const effectiveEmbedUrl =
    media.embedUrl && embedStartSeconds > 0
      ? buildResumedMediaUrl(media.embedUrl, embedStartSeconds, media.videoKind)
      : media.embedUrl;

  const effectiveExternalVideoUrl =
    media.safeUrl && offerResume && savedPlayback
      ? buildResumedMediaUrl(media.safeUrl, savedPlayback.positionSeconds, media.videoKind)
      : media.safeUrl;

  const paragraphs = (block.body ?? '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <article className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 md:p-7 transition-colors">
      <div className="flex flex-wrap items-baseline justify-between gap-3 mb-2">
        <div className="flex items-center gap-2 text-xs text-[var(--fc-ink-muted)]">
          <span>{BLOCK_TYPE_LABELS[block.blockType]}</span>
          <span aria-hidden="true">·</span>
          <span>{block.required ? 'Required' : 'Optional'}</span>
          {block.estimatedMinutes ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{block.estimatedMinutes} min</span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">v{block.contentVersion}</span>
        </div>

        {isCompleted && !isPreview ? (
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--fc-forest-ink)]">
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {block.blockType === BlockType.REFLECTION ? 'Reflection saved' : 'Content completed'}
            </span>
          </div>
        ) : null}
      </div>

      <h3 className="text-lg font-semibold text-[var(--fc-ink)] leading-snug">{block.title}</h3>
      {block.subtitle ? (
        <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">{block.subtitle}</p>
      ) : null}
      {block.summary ? (
        <p className="text-sm text-[var(--fc-ink-muted)] mt-2 leading-relaxed">{block.summary}</p>
      ) : null}

      {/* Text lesson body (safe React text rendering — no dangerouslySetInnerHTML) */}
      {paragraphs.length > 0 ? (
        <div className="mt-5 space-y-3 text-[15px] text-[var(--fc-ink)] leading-relaxed max-w-[70ch]">
          {paragraphs.map((para, idx) => (
            <p key={idx} className="whitespace-pre-line">
              {para}
            </p>
          ))}
        </div>
      ) : null}

      {/* Video adapter with enrolment-scoped playback-position resume */}
      {block.blockType === BlockType.VIDEO ? (
        <div className="mt-5 space-y-2.5">
          {offerResume && !resumePromptDismissed && savedPlayback ? (
            <div className="px-4 py-3 rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface-tint)] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-[var(--fc-accent-text)]">
                <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Saved position: <strong className="font-mono tabular-nums">{formatTimestamp(savedPlayback.positionSeconds)}</strong>
                  {savedPlayback.durationSeconds > 0
                    ? ` / ${formatTimestamp(savedPlayback.durationSeconds)}`
                    : ''}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResumePlayback}
                  className="px-3 py-1.5 font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer whitespace-nowrap"
                >
                  Resume from {formatTimestamp(savedPlayback.positionSeconds)}
                </button>
                <button
                  type="button"
                  onClick={handleRestartPlayback}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-canvas)] cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  Start over
                </button>
              </div>
            </div>
          ) : null}

          {videoWatched && !isPreview ? (
            <div className="px-4 py-2.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fc-forest-ink)]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                Video watched (playback only — does not certify mastery)
              </span>
              <button
                type="button"
                onClick={handleRestartPlayback}
                className="inline-flex items-center gap-1 font-medium underline cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Replay from start
              </button>
            </div>
          ) : null}

          <div className="border border-[var(--fc-border)] rounded-md bg-[var(--fc-canvas)] overflow-hidden">
            {media.requiresAuthTicket ? (
              ticketLoading && !ticket ? (
                <div className="aspect-video w-full bg-[#0F172A] text-white flex flex-col items-center justify-center gap-2">
                  <Loader2 className="w-6 h-6 animate-spin" aria-hidden="true" />
                  <p className="text-xs text-white/85">Authorizing secure video stream...</p>
                </div>
              ) : ticketError && !ticket ? (
                <div
                  role="alert"
                  className="aspect-video w-full bg-[#0F172A] text-white px-6 flex flex-col items-center justify-center text-center gap-3"
                >
                  <AlertCircle className="w-6 h-6 text-[#FCA5A5]" aria-hidden="true" />
                  <p className="text-sm font-medium max-w-md">{ticketError}</p>
                  <button
                    type="button"
                    onClick={() => void loadPlaybackTicket(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    Retry stream access
                  </button>
                </div>
              ) : ticket ? (
                <VideoPlayer
                  src={ticket.streamUrl}
                  title={block.title}
                  mimeType={ticket.mimeType}
                  captionsUrl={ticket.captionsUrl}
                  captionLabel={ticket.captionLabel}
                  initialPositionSeconds={offerResume && savedPlayback ? savedPlayback.positionSeconds : 0}
                  completionThresholdRatio={thresholdRatio}
                  alreadyCompleted={videoWatched}
                  downloadAllowed={block.downloadAllowed}
                  seekRequest={seekRequest}
                  onSaveProgress={isPreview || !onSavePlayback ? undefined : handleVideoPlayerProgress}
                  onStreamError={handleStreamError}
                />
              ) : (
                <div className="p-4 text-sm text-[var(--fc-ink-muted)]">Preparing video stream...</div>
              )
            ) : media.isDirectVideo && media.safeUrl ? (
              <VideoPlayer
                src={media.safeUrl}
                title={block.title}
                initialPositionSeconds={offerResume && savedPlayback ? savedPlayback.positionSeconds : 0}
                completionThresholdRatio={thresholdRatio}
                alreadyCompleted={videoWatched}
                downloadAllowed={block.downloadAllowed}
                seekRequest={seekRequest}
                onSaveProgress={isPreview || !onSavePlayback ? undefined : handleVideoPlayerProgress}
              />
            ) : effectiveEmbedUrl ? (
              <div className="aspect-video w-full bg-[#0F172A]">
                <iframe
                  key={effectiveEmbedUrl}
                  src={effectiveEmbedUrl}
                  title={block.title}
                  className="w-full h-full border-0"
                  allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            ) : media.safeUrl ? (
              <div className="p-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <PlayCircle className="w-5 h-5 text-[var(--fc-accent-text)] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--fc-ink)] truncate">External video resource</p>
                    <p className="text-xs text-[var(--fc-ink-muted)] truncate">{media.hostLabel}</p>
                  </div>
                </div>
                <a
                  href={effectiveExternalVideoUrl ?? media.safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] transition-colors whitespace-nowrap shrink-0"
                >
                  {offerResume && savedPlayback
                    ? `Resume (${formatTimestamp(savedPlayback.positionSeconds)})`
                    : 'Open video'}
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </div>
            ) : (
              <div className="p-4 text-sm text-[var(--fc-ink-muted)]">
                Video source not attached yet. Upload a video file or link an approved external URL in Programme Studio.
              </div>
            )}
          </div>

          {!isPreview && media.safeUrl && onSavePlayback ? (
            <div className="flex flex-wrap items-center justify-between gap-3 px-1 pt-1 text-xs text-[var(--fc-ink-muted)]">
              {!media.isDirectVideo ? (
                <form onSubmit={handleSaveManualCheckpoint} className="flex flex-wrap items-center gap-2">
                  <span>Bookmark timestamp:</span>
                  <input
                    type="text"
                    value={manualTimeDraft}
                    onChange={(e) => setManualTimeDraft(e.target.value)}
                    placeholder="e.g. 04:30"
                    className="w-24 px-2 py-1 text-xs font-mono border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                  />
                  <button
                    type="submit"
                    disabled={savingPlayback}
                    className="px-2.5 py-1 font-medium border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-canvas)] cursor-pointer disabled:opacity-50"
                  >
                    Save position
                  </button>
                  {!videoWatched ? (
                    <button
                      type="button"
                      disabled={savingPlayback}
                      onClick={() => void flushPlaybackSave(lastDurationRef.current || lastPositionRef.current, lastDurationRef.current, true, false)}
                      className="px-2.5 py-1 font-medium border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] text-[var(--fc-accent-text)] hover:bg-[var(--fc-surface-tint)] cursor-pointer disabled:opacity-50"
                    >
                      Mark watched
                    </button>
                  ) : null}
                </form>
              ) : (
                <span>
                  Engagement rule: watch {thresholdPercent}%+ ({block.required ? 'required item' : 'optional item'}). Position saves automatically.
                </span>
              )}

              <span className="text-[11px] text-[var(--fc-ink-muted)]">
                {playbackNotice ??
                  (savedPlayback && !videoWatched
                    ? `Last saved: ${formatTimestamp(savedPlayback.positionSeconds)}`
                    : 'Playback never awards Demonstrated mastery')}
              </span>
            </div>
          ) : isPreview && media.safeUrl ? (
            <p className="text-[11px] text-[var(--fc-ink-muted)] px-1">
              Completion rule: {thresholdPercent}% watched ({block.required ? 'required' : 'optional'}) · Engagement evidence only, never mastery.
            </p>
          ) : null}

          {playbackError ? (
            <p className="text-xs text-[var(--fc-danger-ink)] px-1" role="alert">{playbackError}</p>
          ) : null}
        </div>
      ) : null}

      {/* Document / resource adapter */}
      {block.blockType === BlockType.DOCUMENT_RESOURCE ? (
        <div className="mt-5 p-4 border border-[var(--fc-border)] rounded-md bg-[var(--fc-canvas)] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <FileText className="w-5 h-5 text-[var(--fc-accent-text)] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--fc-ink)] truncate">
                {media.safeUrl ? `Document via ${media.hostLabel}` : 'Document pending storage provider'}
              </p>
              <p className="text-xs text-[var(--fc-ink-muted)]">
                {block.downloadAllowed ? 'Download permitted' : 'View only'}
              </p>
            </div>
          </div>
          {media.safeUrl ? (
            <a
              href={media.safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] transition-colors whitespace-nowrap shrink-0"
            >
              Open resource
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      ) : null}

      {/* External link / embed adapter */}
      {block.blockType === BlockType.LINK_EMBED ? (
        <div className="mt-5 p-4 border border-[var(--fc-border)] rounded-md bg-[var(--fc-canvas)] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link2 className="w-5 h-5 text-[var(--fc-accent-text)] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--fc-ink)] truncate">External reference link</p>
              <p className="text-xs text-[var(--fc-ink-muted)] truncate">{media.hostLabel}</p>
            </div>
          </div>
          {media.safeUrl ? (
            <a
              href={media.safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] transition-colors whitespace-nowrap shrink-0"
            >
              Visit link
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      ) : null}

      {/* Key takeaways */}
      {block.keyTakeaways && block.keyTakeaways.length > 0 ? (
        <div className="mt-5 pt-4 border-t border-[var(--fc-border)]">
          <p className="text-xs font-semibold text-[var(--fc-ink-secondary)] mb-2">Key takeaways</p>
          <ul className="space-y-1.5 text-sm text-[var(--fc-ink)] list-disc pl-5">
            {block.keyTakeaways.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Reflection prompt */}
      {block.blockType === BlockType.REFLECTION ? (
        <div className="mt-5 pt-4 border-t border-[var(--fc-border)]">
          <div className="flex items-start gap-2 mb-3">
            <MessageSquare className="w-4 h-4 text-[var(--fc-accent-text)] mt-0.5 shrink-0" aria-hidden="true" />
            <p className="text-sm font-medium text-[var(--fc-ink)] leading-relaxed">
              {block.promptText || 'Record your reflection for this week.'}
            </p>
          </div>
          <textarea
            value={reflectionDraft}
            onChange={(e) => setReflectionDraft(e.target.value)}
            disabled={isPreview || saving}
            rows={4}
            maxLength={5000}
            placeholder={isPreview ? 'Student reflection input preview' : 'Write your reflection here...'}
            className="w-full rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] px-3.5 py-2.5 text-sm text-[var(--fc-ink)] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 focus:border-[var(--fc-accent)] disabled:bg-[#F3F4F6] disabled:text-[#6B7280]"
          />
          <p className="text-xs text-[var(--fc-ink-muted)] mt-2">
            Reflections are saved separately from assessed competency mastery.
          </p>
          {!isPreview && onComplete ? (
            <div className="mt-3">
              <button
                type="button"
                disabled={saving || reflectionDraft.trim().length === 0}
                onClick={() => onComplete(block, CompletionKind.REFLECTION_SUBMITTED, reflectionDraft.trim())}
                className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                {saving ? 'Saving...' : isCompleted ? 'Update reflection' : 'Save reflection'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Interactive activity pointer */}
      {(block.blockType === BlockType.ASSIGNMENT ||
        block.blockType === BlockType.QUIZ ||
        block.blockType === BlockType.INTERACTIVE_WORKSHEET ||
        block.blockType === BlockType.INTERACTIVE_TOOL) ? (
        <div className="mt-5 p-4 border border-[var(--fc-border)] rounded-md bg-[var(--fc-canvas)] text-sm text-[var(--fc-ink-secondary)]">
          Interactive submissions, rubrics, and attempt history for {BLOCK_TYPE_LABELS[block.blockType].toLowerCase()} items live in the cohort Activities &amp; Assessment panel below each week.
        </div>
      ) : null}

      {/* Standard completion action (never marks mastery) */}
      {block.blockType !== BlockType.REFLECTION && !isPreview && onComplete ? (
        <div className="mt-6 pt-4 border-t border-[var(--fc-border)] flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[var(--fc-ink-muted)]">
            Records content completion only; does not mark competency mastery as Demonstrated.
          </p>
          <button
            type="button"
            disabled={saving || isCompleted}
            onClick={() => onComplete(block, CompletionKind.CONTENT_COMPLETED)}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isCompleted
                ? 'bg-[var(--fc-forest-bg)] text-[var(--fc-forest-ink)] border border-[var(--fc-forest-border)] cursor-default'
                : 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] hover:bg-[var(--fc-accent-hover)] disabled:opacity-50'
            }`}
          >
            {isCompleted ? 'Completed' : saving ? 'Saving...' : 'Mark complete'}
          </button>
        </div>
      ) : null}
    </article>
  );
}
