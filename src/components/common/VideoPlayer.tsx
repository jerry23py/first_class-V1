import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Captions,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  PLAYBACK_SAVE_INTERVAL_SECONDS,
  formatTimestamp,
} from '../../domain/phaseDEngine.ts';

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

interface VideoPlayerProps {
  src: string;
  title: string;
  mimeType?: string;
  captionsUrl?: string | null;
  captionLabel?: string | null;
  initialPositionSeconds?: number;
  completionThresholdRatio?: number;
  alreadyCompleted?: boolean;
  downloadAllowed?: boolean;
  seekRequest?: { seconds: number; nonce: number; autoPlay?: boolean } | null;
  onSaveProgress?: (params: {
    positionSeconds: number;
    durationSeconds: number;
    completed?: boolean;
    silent?: boolean;
  }) => void | Promise<void>;
  onStreamError?: (info: { code: number | null; canRefreshTicket: boolean }) => Promise<boolean>;
}

function describeMediaError(code: number | null): string {
  switch (code) {
    case 1:
      return 'Playback was aborted before loading finished. Click Retry to resume.';
    case 2:
      return 'A network interruption stopped video playback. Check your connection and retry.';
    case 3:
      return 'This video could not be decoded cleanly by your browser.';
    case 4:
      return 'This video format is unsupported or the playback link has expired.';
    default:
      return 'Unable to play this video right now. Click Retry to try again.';
  }
}

export function VideoPlayer({
  src,
  title,
  mimeType,
  captionsUrl = null,
  captionLabel = 'English',
  initialPositionSeconds = 0,
  completionThresholdRatio = 0.9,
  alreadyCompleted = false,
  downloadAllowed = false,
  seekRequest = null,
  onSaveProgress,
  onStreamError,
}: VideoPlayerProps) {
  const speedSelectId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(false);

  const appliedInitialSeekRef = useRef(false);
  const resumeTargetRef = useRef(initialPositionSeconds);
  const lastSavedAtRef = useRef(0);
  const thresholdSavedRef = useRef(alreadyCompleted);
  const lastPosRef = useRef(initialPositionSeconds);
  const lastDurRef = useRef(0);
  const refreshAttemptedRef = useRef(false);
  const lastSeekNonceRef = useRef<number | null>(null);
  const prevSrcRef = useRef(src);
  const onSaveRef = useRef(onSaveProgress);
  onSaveRef.current = onSaveProgress;

  useEffect(() => {
    if (alreadyCompleted) {
      thresholdSavedRef.current = true;
    }
  }, [alreadyCompleted]);

  // Reset per-source state when src changes; preserve live position if refreshing an expired ticket
  useEffect(() => {
    if (prevSrcRef.current !== src) {
      if (lastPosRef.current >= 2) {
        resumeTargetRef.current = lastPosRef.current;
      }
      prevSrcRef.current = src;
    }
    setErrorMsg(null);
    setIsBuffering(true);
    appliedInitialSeekRef.current = false;
  }, [src]);

  // Execute external seek requests (e.g. Resume / Start over / Replay buttons)
  useEffect(() => {
    if (!seekRequest || seekRequest.nonce === lastSeekNonceRef.current) return;
    lastSeekNonceRef.current = seekRequest.nonce;
    const target = Math.max(0, seekRequest.seconds);
    resumeTargetRef.current = target;
    lastPosRef.current = target;
    setCurrentTime(target);
    const el = videoRef.current;
    if (el) {
      try {
        el.currentTime = target;
        appliedInitialSeekRef.current = true;
      } catch {
        appliedInitialSeekRef.current = false;
      }
      if (seekRequest.autoPlay) {
        void el.play().then(() => setIsPlaying(true)).catch(() => {
          // Ignore autoplay restriction — user can press Play manually
        });
      }
    }
  }, [seekRequest]);

  // Keep fullscreen indicator synced across browser exits
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Persist position when tab hides, unloads, or player unmounts
  useEffect(() => {
    const persist = () => {
      const el = videoRef.current;
      const pos = el && Number.isFinite(el.currentTime) ? el.currentTime : lastPosRef.current;
      const dur = el && Number.isFinite(el.duration) ? el.duration : lastDurRef.current;
      if (pos >= 2 && onSaveRef.current) {
        void onSaveRef.current({ positionSeconds: pos, durationSeconds: dur, silent: true });
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') persist();
    };

    window.addEventListener('beforeunload', persist);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', persist);
      document.removeEventListener('visibilitychange', handleVisibility);
      persist();
    };
  }, []);

  const syncBuffered = useCallback(() => {
    const el = videoRef.current;
    if (!el || el.buffered.length === 0) return;
    try {
      setBufferedEnd(el.buffered.end(el.buffered.length - 1));
    } catch {
      // ignore range read error during teardown
    }
  }, []);

  const applyCaptionsMode = useCallback((enabled: boolean) => {
    const el = videoRef.current;
    if (!el || !el.textTracks) return;
    for (let i = 0; i < el.textTracks.length; i += 1) {
      el.textTracks[i].mode = enabled ? 'showing' : 'hidden';
    }
  }, []);

  const handleLoadedMetadata = () => {
    const el = videoRef.current;
    if (!el) return;
    setIsBuffering(false);
    setErrorMsg(null);
    const dur = Number.isFinite(el.duration) ? el.duration : 0;
    setDuration(dur);
    lastDurRef.current = dur;
    el.playbackRate = playbackRate;
    el.volume = volume;
    el.muted = muted;

    if (!appliedInitialSeekRef.current) {
      const target = resumeTargetRef.current;
      if (target >= 2 && (dur === 0 || target < dur - 2)) {
        try {
          el.currentTime = target;
          setCurrentTime(target);
          lastPosRef.current = target;
        } catch {
          // ignore if browser defers seek until canplay
        }
      }
      appliedInitialSeekRef.current = true;
    }

    if (captionsUrl) {
      applyCaptionsMode(captionsOn);
    }
    syncBuffered();
  };

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el) return;
    const pos = el.currentTime;
    const dur = Number.isFinite(el.duration) ? el.duration : lastDurRef.current;
    setCurrentTime(pos);
    lastPosRef.current = pos;
    if (dur > 0) {
      setDuration(dur);
      lastDurRef.current = dur;
    }
    syncBuffered();

    const reachedThreshold =
      dur > 0 && !thresholdSavedRef.current && pos / dur >= completionThresholdRatio;
    if (reachedThreshold) {
      thresholdSavedRef.current = true;
      lastSavedAtRef.current = Date.now();
      if (onSaveRef.current) {
        void onSaveRef.current({
          positionSeconds: pos,
          durationSeconds: dur,
          completed: true,
          silent: false,
        });
      }
      return;
    }

    const now = Date.now();
    if (onSaveRef.current && pos >= 1 && now - lastSavedAtRef.current >= PLAYBACK_SAVE_INTERVAL_SECONDS * 1000) {
      lastSavedAtRef.current = now;
      void onSaveRef.current({
        positionSeconds: pos,
        durationSeconds: dur,
        silent: true,
      });
    }
  };

  const handlePause = () => {
    setIsPlaying(false);
    const el = videoRef.current;
    if (!el || !onSaveRef.current) return;
    if (el.currentTime >= 1 && Number.isFinite(el.currentTime)) {
      const dur = Number.isFinite(el.duration) ? el.duration : lastDurRef.current;
      lastSavedAtRef.current = Date.now();
      void onSaveRef.current({
        positionSeconds: el.currentTime,
        durationSeconds: dur,
        silent: true,
      });
    }
  };

  const handleEnded = () => {
    setIsPlaying(false);
    const el = videoRef.current;
    const dur = el && Number.isFinite(el.duration) ? el.duration : lastDurRef.current;
    const finalPos = dur || (el?.currentTime ?? lastPosRef.current);
    thresholdSavedRef.current = true;
    lastSavedAtRef.current = Date.now();
    if (onSaveRef.current) {
      void onSaveRef.current({
        positionSeconds: finalPos,
        durationSeconds: dur,
        completed: true,
        silent: false,
      });
    }
  };

  const handleError = async () => {
    const el = videoRef.current;
    const code = el?.error?.code ?? null;
    setIsBuffering(false);
    setIsPlaying(false);

    if (onStreamError && !refreshAttemptedRef.current && (code === 2 || code === 4 || code === null)) {
      refreshAttemptedRef.current = true;
      setRecovering(true);
      try {
        const refreshed = await onStreamError({ code, canRefreshTicket: true });
        if (refreshed) {
          setRecovering(false);
          return;
        }
      } catch {
        // fall through to user-visible error message
      }
      setRecovering(false);
    }

    setErrorMsg(describeMediaError(code));
  };

  const togglePlay = async () => {
    const el = videoRef.current;
    if (!el) return;
    setErrorMsg(null);
    if (el.paused) {
      try {
        await el.play();
        setIsPlaying(true);
      } catch {
        setErrorMsg('Unable to start playback. Tap Play again or check your audio/video permissions.');
      }
    } else {
      el.pause();
    }
  };

  const handleSeekChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = videoRef.current;
    const target = Number(e.target.value);
    if (!el || !Number.isFinite(target)) return;
    el.currentTime = target;
    setCurrentTime(target);
    lastPosRef.current = target;
  };

  const handleSeekCommit = () => {
    const el = videoRef.current;
    if (!el || !onSaveRef.current || el.currentTime < 1) return;
    const dur = Number.isFinite(el.duration) ? el.duration : lastDurRef.current;
    lastSavedAtRef.current = Date.now();
    void onSaveRef.current({
      positionSeconds: el.currentTime,
      durationSeconds: dur,
      silent: true,
    });
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setVolume(val);
    setMuted(val === 0);
    if (videoRef.current) {
      videoRef.current.volume = val;
      videoRef.current.muted = val === 0;
    }
  };

  const toggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (videoRef.current) {
      videoRef.current.muted = nextMuted;
      if (!nextMuted && volume === 0) {
        setVolume(0.7);
        videoRef.current.volume = 0.7;
      }
    }
  };

  const handleSpeedChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const rate = Number(e.target.value);
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
  };

  const toggleCaptions = () => {
    const next = !captionsOn;
    setCaptionsOn(next);
    applyCaptionsMode(next);
  };

  const toggleFullscreen = async () => {
    const container = containerRef.current;
    const el = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!container) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (container.requestFullscreen) {
        await container.requestFullscreen();
      } else if (el?.webkitEnterFullscreen) {
        el.webkitEnterFullscreen();
      }
    } catch {
      if (el?.webkitEnterFullscreen) {
        el.webkitEnterFullscreen();
      }
    }
  };

  const handleRetry = async () => {
    refreshAttemptedRef.current = false;
    setErrorMsg(null);
    setIsBuffering(true);
    if (onStreamError) {
      setRecovering(true);
      try {
        const refreshed = await onStreamError({ code: null, canRefreshTicket: true });
        if (refreshed) {
          setRecovering(false);
          return;
        }
      } catch {
        // fall through to reload current src
      }
      setRecovering(false);
    }
    const el = videoRef.current;
    if (el) {
      el.load();
      void el.play().catch(() => {
        setIsBuffering(false);
      });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const targetTag = (e.target as HTMLElement)?.tagName;
    if (targetTag === 'INPUT' || targetTag === 'SELECT') return;
    if (e.key === ' ' || e.key === 'k') {
      e.preventDefault();
      void togglePlay();
    } else if (e.key === 'ArrowRight' && videoRef.current) {
      e.preventDefault();
      videoRef.current.currentTime = Math.min(duration || videoRef.current.duration || 0, videoRef.current.currentTime + 10);
    } else if (e.key === 'ArrowLeft' && videoRef.current) {
      e.preventDefault();
      videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
    } else if (e.key === 'm') {
      e.preventDefault();
      toggleMute();
    } else if (e.key === 'f') {
      e.preventDefault();
      void toggleFullscreen();
    }
  };

  const playedPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPercent = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      aria-label={`Video player: ${title}`}
      className="relative bg-[#0F172A] text-white rounded-md overflow-hidden outline-none focus:ring-2 focus:ring-[#1E3A5F]"
    >
      <div className="relative aspect-video w-full bg-[#0B1220] flex items-center justify-center">
        <video
          ref={videoRef}
          src={src}
          playsInline
          preload="metadata"
          controlsList={downloadAllowed ? undefined : 'nodownload'}
          onClick={() => void togglePlay()}
          onLoadStart={() => setIsBuffering(true)}
          onWaiting={() => setIsBuffering(true)}
          onCanPlay={() => setIsBuffering(false)}
          onPlaying={() => {
            setIsBuffering(false);
            setIsPlaying(true);
            refreshAttemptedRef.current = false;
          }}
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
          onProgress={syncBuffered}
          onPause={handlePause}
          onEnded={handleEnded}
          onError={() => void handleError()}
          className="w-full h-full object-contain cursor-pointer"
        >
          {mimeType ? <source src={src} type={mimeType} /> : null}
          {captionsUrl ? (
            <track
              kind="subtitles"
              src={captionsUrl}
              srcLang="en"
              label={captionLabel || 'English'}
              default={captionsOn}
            />
          ) : null}
        </video>

        {(isBuffering || recovering) && !errorMsg ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0F172A]/45 pointer-events-none">
            <Loader2 className="w-7 h-7 animate-spin text-white" aria-hidden="true" />
            <span className="text-xs text-white/90 mt-2">
              {recovering ? 'Refreshing secure stream...' : 'Loading video...'}
            </span>
          </div>
        ) : null}

        {errorMsg ? (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center bg-[#0F172A]/90 px-6 text-center gap-3"
          >
            <AlertCircle className="w-7 h-7 text-[#FCA5A5]" aria-hidden="true" />
            <p className="text-sm font-medium text-white max-w-md">{errorMsg}</p>
            <button
              type="button"
              onClick={() => void handleRetry()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-white text-[#141A21] rounded-md hover:bg-[#F1F5F9] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry playback
            </button>
          </div>
        ) : null}
      </div>

      {/* Responsive control bar */}
      <div className="bg-[#111927] border-t border-white/10 px-3 sm:px-4 py-2.5 space-y-2">
        {/* Progress & seek bar */}
        <div className="relative flex items-center h-4">
          <div className="w-full h-1.5 bg-white/20 rounded-full overflow-hidden">
            <div
              className="absolute left-0 top-1/2 -translate-y-1/2 h-1.5 bg-white/35 rounded-full pointer-events-none"
              style={{ width: `${bufferedPercent}%` }}
            />
            <div
              className="absolute left-0 top-1/2 -translate-y-1/2 h-1.5 bg-[#60A5FA] rounded-full pointer-events-none"
              style={{ width: `${playedPercent}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(duration, 0.1)}
            step={0.5}
            value={Math.min(currentTime, Math.max(duration, 0.1))}
            onChange={handleSeekChange}
            onMouseUp={handleSeekCommit}
            onTouchEnd={handleSeekCommit}
            aria-label="Seek video timeline"
            className="absolute inset-0 w-full opacity-0 cursor-pointer"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => void togglePlay()}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="p-1.5 rounded hover:bg-white/10 cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Play className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                className="p-1.5 rounded hover:bg-white/10 cursor-pointer"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={handleVolumeChange}
                aria-label="Volume"
                className="w-16 sm:w-20 accent-[#60A5FA] cursor-pointer"
              />
            </div>

            <span className="font-mono tabular-nums text-[11px] text-white/85 whitespace-nowrap">
              {formatTimestamp(currentTime)} / {formatTimestamp(duration)}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <label className="sr-only" htmlFor={speedSelectId}>Playback speed</label>
            <select
              id={speedSelectId}
              value={playbackRate}
              onChange={handleSpeedChange}
              aria-label="Playback speed"
              className="px-2 py-1 text-[11px] font-mono bg-[#1E293B] border border-white/15 rounded text-white cursor-pointer"
            >
              {SPEED_OPTIONS.map((spd) => (
                <option key={spd} value={spd}>
                  {spd}x
                </option>
              ))}
            </select>

            {captionsUrl ? (
              <button
                type="button"
                onClick={toggleCaptions}
                aria-label={captionsOn ? 'Hide captions' : 'Show captions'}
                aria-pressed={captionsOn}
                title={captionsOn ? `Hide ${captionLabel} captions` : `Show ${captionLabel} captions`}
                className={`p-1.5 rounded cursor-pointer ${
                  captionsOn ? 'bg-[#60A5FA]/30 text-[#BFDBFE]' : 'hover:bg-white/10 text-white/80'
                }`}
              >
                <Captions className="w-4 h-4" aria-hidden="true" />
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="p-1.5 rounded hover:bg-white/10 cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Maximize className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
