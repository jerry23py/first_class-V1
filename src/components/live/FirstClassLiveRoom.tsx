import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  VideoTrack,
  useConnectionState,
  useDataChannel,
  useLocalParticipant,
  useMediaDeviceSelect,
  useParticipants,
  useTracks,
  type TrackReferenceOrPlaceholder,
} from '@livekit/components-react';
import {
  ConnectionQuality,
  ConnectionState,
  RoomEvent,
  Track,
  type LocalParticipant,
  type Participant,
  type RemoteParticipant,
} from 'livekit-client';
import {
  BarChart2,
  Hand,
  Lock,
  Megaphone,
  MessageSquare,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  Radio,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  Unlock,
  UserMinus,
  Users,
  Video,
  VideoOff,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  formatDurationCompact,
  isSafeMeetingLink,
} from '../../domain/livePodsEngine.ts';
import {
  liveMessageInputSchema,
  livePollInputSchema,
  liveQuestionAnswerSchema,
} from '../../domain/modulesEngine.ts';
import { updateLiveSessionStatus } from '../../services/livePodsService.ts';
import {
  requestLiveRoomToken,
  sendLiveHostControl,
  type LiveHostControlAction,
  type LiveRoomJoinPayload,
} from '../../services/liveRoomService.ts';
import {
  answerLiveQuestion,
  castLivePollVote,
  closeLivePoll,
  createLivePoll,
  listLivePolls,
  listLiveSessionMessages,
  postLiveSessionMessage,
} from '../../services/modulesService.ts';
import {
  RECORDING_POLICY_LABELS,
  type LiveMessageKind,
  type LivePoll,
  type LivePollVote,
  type LiveSession,
  type LiveSessionMessage,
  type UserProfile,
} from '../../types/domain.ts';

interface RaisedHandEntry {
  identity: string;
  name: string;
  raisedAt: number;
}

interface AnnouncementEntry {
  id: string;
  authorName: string;
  text: string;
  sentAt: number;
}

type ClassroomSignal =
  | { type: 'hand_raise'; identity: string; name: string; raisedAt: number }
  | { type: 'hand_lower'; identity: string }
  | { type: 'speak_request'; identity: string; name: string; requestedAt: number }
  | { type: 'announcement'; id: string; authorName: string; text: string; sentAt: number };

const SIGNAL_TOPIC = 'fc-live-signal';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'FC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatQualityLabel(q: ConnectionQuality): { label: string; colorClass: string } {
  if (q === ConnectionQuality.Excellent || q === ConnectionQuality.Good) {
    return { label: 'Good', colorClass: 'text-emerald-600 dark:text-emerald-400' };
  }
  if (q === ConnectionQuality.Poor) {
    return { label: 'Low', colorClass: 'text-amber-600 dark:text-amber-400' };
  }
  if (q === ConnectionQuality.Lost) {
    return { label: 'Lost', colorClass: 'text-rose-600 dark:text-rose-400' };
  }
  return { label: 'Checking', colorClass: 'text-[var(--fc-ink-muted)]' };
}

function parseParticipantRole(p: Participant): 'host' | 'participant' {
  try {
    const meta = JSON.parse(p.metadata || '{}') as { role?: string };
    return meta.role === 'host' ? 'host' : 'participant';
  } catch {
    return 'participant';
  }
}

export interface FirstClassLiveRoomProps {
  cohortId: string;
  session: LiveSession;
  user: UserProfile;
  canHost: boolean;
  onClose: () => void;
  onSessionChanged?: () => void;
}

export function FirstClassLiveRoom({
  cohortId,
  session,
  user,
  canHost,
  onClose,
  onSessionChanged,
}: FirstClassLiveRoomProps) {
  const [joinData, setJoinData] = useState<LiveRoomJoinPayload | null>(null);
  const [audioOnly, setAudioOnly] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [missingVars, setMissingVars] = useState<string[]>([]);
  const [notConfigured, setNotConfigured] = useState(false);
  const [showOfflineChat, setShowOfflineChat] = useState(false);

  const handleJoin = useCallback(
    async (preferAudioOnly: boolean) => {
      setJoining(true);
      setJoinError(null);
      setNotConfigured(false);
      setMissingVars([]);
      setAudioOnly(preferAudioOnly);
      try {
        const res = await requestLiveRoomToken({
          cohortId,
          sessionId: session.id,
          audioOnly: preferAudioOnly,
        });
        if (!res.ok) {
          if (res.configured === false) {
            setNotConfigured(true);
            setMissingVars(res.missingEnvVars ?? ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET']);
          }
          setJoinError(res.error);
          return;
        }
        // If host opens a scheduled session, mark it 'live' in Firestore
        if (canHost && session.status === 'scheduled') {
          try {
            await updateLiveSessionStatus({
              cohortId,
              sessionId: session.id,
              status: 'live',
              hostStartedAt: new Date().toISOString(),
              actorUid: user.uid,
              actorEmail: user.email,
            });
            onSessionChanged?.();
          } catch (err) {
            console.warn('Could not update session live status:', err);
          }
        }
        setJoinData(res.data);
      } catch (err) {
        setJoinError(err instanceof Error ? err.message : 'Unable to connect to FIRST CLASS LIVE.');
      } finally {
        setJoining(false);
      }
    },
    [canHost, cohortId, onSessionChanged, session.id, session.status, user.email, user.uid],
  );

  // Pre-join Green Room / Unconfigured Server State
  if (!joinData) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-6">
        <div className="w-full max-w-2xl bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
          <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[var(--fc-border)] bg-[var(--fc-surface-muted)]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--fc-accent-text)]">
                <Radio className="w-3.5 h-3.5" />
                <span>FIRST CLASS LIVE · Virtual Classroom</span>
                {session.moduleId ? (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--fc-surface)] border border-[var(--fc-border)] text-[var(--fc-ink-secondary)]">
                    {session.moduleId.toUpperCase()}
                  </span>
                ) : null}
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-[var(--fc-ink)] mt-1 truncate">
                {session.title}
              </h2>
              <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                Host: {session.facilitatorName} · {session.scheduledAt.replace('T', ' ')} · {session.durationMinutes} min
                {session.topic ? ` · Topic: ${session.topic}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] hover:bg-[var(--fc-surface)]"
              aria-label="Close virtual classroom"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-5 space-y-4 overflow-y-auto">
            {session.objectives ? (
              <div className="rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fc-ink-muted)]">
                  Learning Objectives
                </p>
                <p className="text-sm text-[var(--fc-ink-secondary)] mt-1 leading-relaxed">
                  {session.objectives}
                </p>
              </div>
            ) : null}

            <div className="rounded-lg border border-[var(--fc-border)] p-3.5 space-y-1.5 text-xs text-[var(--fc-ink-secondary)]">
              <p>
                <span className="font-semibold text-[var(--fc-ink)]">Recording policy:</span>{' '}
                {RECORDING_POLICY_LABELS[session.recordingPolicy]}
              </p>
              <p className="text-[var(--fc-ink-muted)]">
                Automated server-side class recording requires LiveKit Egress and private object storage (not yet provisioned). This session will not be recorded.
              </p>
              <p className="text-[var(--fc-ink-muted)]">
                Attendance records engagement only and never unlocks curriculum modules or proves competency mastery.
              </p>
            </div>

            {session.materialsUrl && isSafeMeetingLink(session.materialsUrl) ? (
              <a
                href={session.materialsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--fc-accent-text)] underline underline-offset-2"
              >
                Open pre-class supporting materials
              </a>
            ) : null}

            {notConfigured ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 space-y-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-200">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>LiveKit media server is not configured yet</span>
                </div>
                <p className="text-amber-900/90 dark:text-amber-100/90 leading-relaxed">
                  Real-time audio/video tiles are disabled rather than simulated. Configure your self-hosted LiveKit server (or LiveKit Cloud project) using the server environment variables below and restart the server. See <code className="font-mono">docs/LIVEKIT_DEPLOYMENT.md</code> for the Docker Compose, TLS, and TURN setup guide.
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {missingVars.map((name) => (
                    <code
                      key={name}
                      className="px-2 py-0.5 rounded bg-[var(--fc-surface)] border border-amber-500/40 font-mono text-[11px] text-[var(--fc-ink)]"
                    >
                      {name}
                    </code>
                  ))}
                </div>
              </div>
            ) : joinError ? (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
                {joinError}
              </div>
            ) : null}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                disabled={joining}
                onClick={() => void handleJoin(false)}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-[var(--fc-accent)] text-white hover:opacity-95 disabled:opacity-60"
              >
                <Video className="w-4 h-4" />
                {joining && !audioOnly ? 'Connecting...' : canHost ? 'Start / Join with Video' : 'Join with Audio & Video'}
              </button>
              <button
                type="button"
                disabled={joining}
                onClick={() => void handleJoin(true)}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] disabled:opacity-60"
              >
                <Mic className="w-4 h-4" />
                {joining && audioOnly ? 'Connecting...' : 'Join Audio-Only (Low Bandwidth)'}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--fc-border)]">
              <button
                type="button"
                onClick={() => setShowOfflineChat((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--fc-accent-text)] hover:underline"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                {showOfflineChat ? 'Hide class chat, Q&A & polls' : 'Open class chat, Q&A & polls now'}
              </button>
              <span className="text-[11px] text-[var(--fc-ink-muted)]">
                Chat, Q&amp;A, and polls work via Firestore even before LiveKit is connected.
              </span>
            </div>

            {showOfflineChat ? (
              <div className="border border-[var(--fc-border)] rounded-lg overflow-hidden h-[360px]">
                <ClassroomChatAndPollsPanel
                  cohortId={cohortId}
                  sessionId={session.id}
                  user={user}
                  canModerate={canHost}
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[var(--fc-bg)] text-[var(--fc-ink)]">
      <LiveKitRoom
        token={joinData.token}
        serverUrl={joinData.url}
        connect={true}
        audio={joinData.role === 'host' || joinData.allowParticipantMic}
        video={!audioOnly}
        options={{
          adaptiveStream: true,
          dynacast: true,
          publishDefaults: {
            simulcast: true,
          },
        }}
        onDisconnected={() => {
          setJoinData(null);
          onSessionChanged?.();
        }}
        onError={(err) => {
          console.error('LiveKit room error:', err);
          setJoinError(err.message || 'Connection interrupted.');
        }}
        className="flex flex-col h-full w-full"
      >
        <RoomAudioRenderer />
        <ActiveLiveClassroomShell
          cohortId={cohortId}
          session={session}
          user={user}
          joinData={joinData}
          initialAudioOnly={audioOnly}
          onLeave={() => {
            setJoinData(null);
            onSessionChanged?.();
            onClose();
          }}
          onSessionChanged={onSessionChanged}
        />
      </LiveKitRoom>
    </div>
  );
}

interface ActiveLiveClassroomShellProps {
  cohortId: string;
  session: LiveSession;
  user: UserProfile;
  joinData: LiveRoomJoinPayload;
  initialAudioOnly: boolean;
  onLeave: () => void;
  onSessionChanged?: () => void;
}

function ActiveLiveClassroomShell({
  cohortId,
  session,
  user,
  joinData,
  initialAudioOnly,
  onLeave,
  onSessionChanged,
}: ActiveLiveClassroomShellProps) {
  const isHost = joinData.role === 'host';
  const connectionState = useConnectionState();
  const participants = useParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } =
    useLocalParticipant();

  const [audioOnlyMode, setAudioOnlyMode] = useState(initialAudioOnly);
  const [sideTab, setSideTab] = useState<'chat' | 'participants' | 'announcements' | null>('chat');
  const [showDevices, setShowDevices] = useState(false);
  const [isLocked, setIsLocked] = useState(joinData.isLocked);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [raisedHands, setRaisedHands] = useState<RaisedHandEntry[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementEntry[]>([]);
  const [announcementDraft, setAnnouncementDraft] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [joinTimeMs] = useState(() => Date.now());
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - joinTimeMs) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [joinTimeMs]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { updateOnlyOn: [RoomEvent.ActiveSpeakersChanged, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed], onlySubscribed: false },
  );

  const screenShareTrack = useMemo(
    () => tracks.find((t) => t.source === Track.Source.ScreenShare && t.publication),
    [tracks],
  );
  const cameraTracks = useMemo(
    () => tracks.filter((t) => t.source === Track.Source.Camera),
    [tracks],
  );

  const { send: sendSignal } = useDataChannel(SIGNAL_TOPIC, (msg) => {
    try {
      const payload = JSON.parse(decoder.decode(msg.payload)) as ClassroomSignal;
      if (payload.type === 'hand_raise') {
        setRaisedHands((prev) => {
          if (prev.some((h) => h.identity === payload.identity)) return prev;
          return [...prev, { identity: payload.identity, name: payload.name, raisedAt: payload.raisedAt }].sort(
            (a, b) => a.raisedAt - b.raisedAt,
          );
        });
      } else if (payload.type === 'hand_lower') {
        setRaisedHands((prev) => prev.filter((h) => h.identity !== payload.identity));
      } else if (payload.type === 'speak_request') {
        if (isHost) {
          showToast(`${payload.name} requested permission to speak.`);
        }
      } else if (payload.type === 'announcement') {
        setAnnouncements((prev) => {
          if (prev.some((a) => a.id === payload.id)) return prev;
          return [
            { id: payload.id, authorName: payload.authorName, text: payload.text, sentAt: payload.sentAt },
            ...prev,
          ].slice(0, 30);
        });
        showToast(`Announcement: ${payload.text}`);
      }
    } catch {
      // Ignore malformed data packets
    }
  });

  // Remove disconnected participants from raised-hand queue
  useEffect(() => {
    const activeIds = new Set(participants.map((p) => p.identity));
    setRaisedHands((prev) => prev.filter((h) => activeIds.has(h.identity)));
  }, [participants]);

  const myHandIndex = raisedHands.findIndex((h) => h.identity === localParticipant.identity);
  const myHandRaised = myHandIndex >= 0;

  const publishSignal = useCallback(
    async (signal: ClassroomSignal) => {
      const bytes = encoder.encode(JSON.stringify(signal));
      await sendSignal(bytes, { reliable: true });
    },
    [sendSignal],
  );

  const toggleHand = async () => {
    if (myHandRaised) {
      setRaisedHands((prev) => prev.filter((h) => h.identity !== localParticipant.identity));
      await publishSignal({ type: 'hand_lower', identity: localParticipant.identity });
    } else {
      const entry: RaisedHandEntry = {
        identity: localParticipant.identity,
        name: localParticipant.name || user.displayName || user.email,
        raisedAt: Date.now(),
      };
      setRaisedHands((prev) =>
        [...prev.filter((h) => h.identity !== entry.identity), entry].sort((a, b) => a.raisedAt - b.raisedAt),
      );
      await publishSignal({ type: 'hand_raise', ...entry });
    }
  };

  const handleRequestSpeak = async () => {
    await publishSignal({
      type: 'speak_request',
      identity: localParticipant.identity,
      name: localParticipant.name || user.displayName || user.email,
      requestedAt: Date.now(),
    });
    showToast('Request to speak sent to the host.');
  };

  const handleSendAnnouncement = async (e: FormEvent) => {
    e.preventDefault();
    const text = announcementDraft.trim();
    if (!text) return;
    const ann: AnnouncementEntry = {
      id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      authorName: user.displayName || user.email,
      text: text.slice(0, 300),
      sentAt: Date.now(),
    };
    setAnnouncements((prev) => [ann, ...prev].slice(0, 30));
    setAnnouncementDraft('');
    await publishSignal({ type: 'announcement', ...ann });
  };

  const toggleMic = async () => {
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch {
      showToast('Microphone permission is denied or unavailable.');
    }
  };

  const toggleCamera = async () => {
    try {
      const next = !isCameraEnabled;
      await localParticipant.setCameraEnabled(next);
      if (next) setAudioOnlyMode(false);
    } catch {
      showToast('Camera permission is denied or unavailable.');
    }
  };

  const toggleAudioOnly = async () => {
    const next = !audioOnlyMode;
    setAudioOnlyMode(next);
    if (next && isCameraEnabled) {
      await localParticipant.setCameraEnabled(false);
    }
    showToast(next ? 'Audio-only low-bandwidth mode enabled.' : 'Standard video mode enabled.');
  };

  const toggleScreenShare = async () => {
    try {
      await localParticipant.setScreenShareEnabled(!isScreenShareEnabled);
    } catch {
      showToast('Screen sharing is not permitted or was cancelled.');
    }
  };

  const runHostAction = async (action: LiveHostControlAction, targetIdentity?: string, label?: string) => {
    setBusyAction(`${action}_${targetIdentity || 'all'}`);
    try {
      await sendLiveHostControl({
        cohortId,
        sessionId: session.id,
        action,
        targetIdentity,
      });
      if (action === 'end_room') {
        await updateLiveSessionStatus({
          cohortId,
          sessionId: session.id,
          status: 'completed',
          endedAt: new Date().toISOString(),
          actorUid: user.uid,
          actorEmail: user.email,
        }).catch(() => undefined);
        onSessionChanged?.();
        onLeave();
        return;
      }
      showToast(label || `Applied ${action.replace(/_/g, ' ')}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Host control failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleLock = async () => {
    const next = !isLocked;
    setIsLocked(next);
    try {
      await updateLiveSessionStatus({
        cohortId,
        sessionId: session.id,
        isLocked: next,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      showToast(next ? 'Classroom locked. New students cannot join.' : 'Classroom unlocked.');
      onSessionChanged?.();
    } catch {
      setIsLocked(!next);
      showToast('Unable to update classroom lock state.');
    }
  };

  const localQuality = formatQualityLabel(localParticipant.connectionQuality);

  return (
    <>
      {/* Top Classroom Header */}
      <header className="flex items-center justify-between gap-3 px-3 sm:px-5 py-2.5 border-b border-[var(--fc-border)] bg-[var(--fc-surface)] shrink-0">
        <div className="min-w-0 flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold uppercase tracking-wide shrink-0">
            <Radio className="w-3 h-3 animate-pulse" />
            Live
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[var(--fc-ink)] truncate">{session.title}</h2>
            <p className="text-[11px] text-[var(--fc-ink-muted)] truncate">
              {session.facilitatorName} · {formatDurationCompact(elapsedSeconds)} · {participants.length} in room
              {isLocked ? ' · Locked' : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`hidden sm:inline-flex items-center gap-1 text-[11px] font-medium ${localQuality.colorClass}`}
            title="Your connection quality"
          >
            {connectionState === ConnectionState.Connected ? (
              <Wifi className="w-3.5 h-3.5" />
            ) : (
              <WifiOff className="w-3.5 h-3.5" />
            )}
            {connectionState === ConnectionState.Reconnecting
              ? 'Reconnecting...'
              : localQuality.label}
          </span>
          {isHost ? (
            <>
              <button
                type="button"
                onClick={() => void handleToggleLock()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] hover:border-[var(--fc-border-strong)]"
                title={isLocked ? 'Unlock classroom' : 'Lock classroom'}
              >
                {isLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                <span className="hidden md:inline">{isLocked ? 'Unlock' : 'Lock'}</span>
              </button>
              <button
                type="button"
                disabled={busyAction === 'end_room_all'}
                onClick={() => void runHostAction('end_room', undefined, 'Class ended for everyone.')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-60"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span className="hidden md:inline">End for all</span>
              </button>
            </>
          ) : null}
        </div>
      </header>

      {/* Reconnecting banner */}
      {connectionState === ConnectionState.Reconnecting ? (
        <div className="px-4 py-1.5 bg-amber-500/15 border-b border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-center gap-2 shrink-0">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          Connection interrupted — reconnecting automatically. Audio is prioritized.
        </div>
      ) : null}

      {/* Main Workspace: Stage + Side Drawer */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <main className="flex-1 min-w-0 min-h-0 flex flex-col p-3 gap-3 overflow-y-auto">
          {toast ? (
            <div className="px-3 py-2 rounded-lg border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-xs font-medium text-[var(--fc-ink)] shadow-sm">
              {toast}
            </div>
          ) : null}

          {screenShareTrack ? (
            <section className="relative rounded-xl border border-[var(--fc-border)] bg-slate-950 overflow-hidden min-h-[240px] lg:min-h-[380px] flex-1 flex flex-col">
              <div className="flex items-center justify-between px-3 py-1.5 bg-black/70 text-white text-xs">
                <span className="truncate">
                  Presenting: {screenShareTrack.participant.name || screenShareTrack.participant.identity}
                </span>
                {isHost && screenShareTrack.participant.identity !== localParticipant.identity ? (
                  <button
                    type="button"
                    onClick={() =>
                      void runHostAction(
                        'stop_screen_share',
                        screenShareTrack.participant.identity,
                        'Stopped participant screen share.',
                      )
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-[11px] font-semibold"
                  >
                    <MonitorOff className="w-3 h-3" />
                    Stop share
                  </button>
                ) : null}
              </div>
              <div className="flex-1 min-h-0 flex items-center justify-center">
                {screenShareTrack.publication ? (
                  <VideoTrack
                    trackRef={screenShareTrack as typeof screenShareTrack & { publication: NonNullable<typeof screenShareTrack.publication> }}
                    className="w-full h-full object-contain max-h-[60vh]"
                  />
                ) : null}
              </div>
            </section>
          ) : null}

          {/* Participant Video / Audio Grid */}
          <section
            className={`grid gap-3 ${
              screenShareTrack
                ? 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-5'
                : cameraTracks.length <= 1
                  ? 'grid-cols-1 max-w-3xl mx-auto w-full flex-1'
                  : cameraTracks.length <= 4
                    ? 'grid-cols-1 sm:grid-cols-2 flex-1'
                    : 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
            }`}
          >
            {cameraTracks.map((trackRef) => {
              const p = trackRef.participant;
              const handPos = raisedHands.findIndex((h) => h.identity === p.identity);
              return (
                <ParticipantVideoTile
                  key={p.identity}
                  trackRef={trackRef}
                  isLocal={p.identity === localParticipant.identity}
                  handPosition={handPos >= 0 ? handPos + 1 : null}
                  audioOnlyMode={audioOnlyMode}
                  compact={Boolean(screenShareTrack)}
                />
              );
            })}
          </section>
        </main>

        {/* Side Panel: Chat & Q&A, Participants, Announcements */}
        {sideTab ? (
          <aside className="w-full lg:w-[360px] h-[42vh] lg:h-auto border-t lg:border-t-0 lg:border-l border-[var(--fc-border)] bg-[var(--fc-surface)] flex flex-col shrink-0">
            <div className="flex items-center justify-between border-b border-[var(--fc-border)] px-2 py-1.5 shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSideTab('chat')}
                  className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1 ${
                    sideTab === 'chat'
                      ? 'bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] font-semibold'
                      : 'text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)]'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Chat &amp; Q&amp;A
                </button>
                <button
                  type="button"
                  onClick={() => setSideTab('participants')}
                  className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1 ${
                    sideTab === 'participants'
                      ? 'bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] font-semibold'
                      : 'text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  People ({participants.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSideTab('announcements')}
                  className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1 ${
                    sideTab === 'announcements'
                      ? 'bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] font-semibold'
                      : 'text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)]'
                  }`}
                >
                  <Megaphone className="w-3.5 h-3.5" />
                  <span className="sr-only sm:not-sr-only">Notes</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSideTab(null)}
                className="p-1 text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)]"
                aria-label="Close side panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-hidden">
              {sideTab === 'chat' ? (
                <ClassroomChatAndPollsPanel
                  cohortId={cohortId}
                  sessionId={session.id}
                  user={user}
                  canModerate={isHost}
                />
              ) : null}

              {sideTab === 'participants' ? (
                <div className="h-full overflow-y-auto p-3 space-y-3">
                  {raisedHands.length > 0 ? (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">
                        Hand-Raise Queue ({raisedHands.length})
                      </p>
                      {raisedHands.map((entry, idx) => (
                        <div
                          key={entry.identity}
                          className="flex items-center justify-between text-xs text-[var(--fc-ink)]"
                        >
                          <span>
                            #{idx + 1} · {entry.name}
                          </span>
                          {isHost ? (
                            <button
                              type="button"
                              onClick={() =>
                                void runHostAction('grant_speak', entry.identity, `Allowed ${entry.name} to speak.`)
                              }
                              className="text-[11px] font-medium text-[var(--fc-accent-text)] hover:underline"
                            >
                              Allow mic
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {isHost ? (
                    <button
                      type="button"
                      disabled={busyAction === 'mute_all_all'}
                      onClick={() => void runHostAction('mute_all', undefined, 'Muted all student microphones.')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)] hover:opacity-90 disabled:opacity-60"
                    >
                      <MicOff className="w-3.5 h-3.5" />
                      Mute all participants
                    </button>
                  ) : null}

                  <ul className="space-y-2">
                    {participants.map((p) => {
                      const pRole = parseParticipantRole(p);
                      const handIdx = raisedHands.findIndex((h) => h.identity === p.identity);
                      const isSelf = p.identity === localParticipant.identity;
                      const quality = formatQualityLabel(p.connectionQuality);
                      return (
                        <li
                          key={p.identity}
                          className="rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] p-2.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[var(--fc-ink)] truncate">
                                {p.name || p.identity} {isSelf ? '(You)' : ''}
                              </p>
                              <p className="text-[11px] text-[var(--fc-ink-muted)] flex items-center gap-1.5">
                                <span>{pRole === 'host' ? 'Host / Coach' : 'Student'}</span>
                                <span>·</span>
                                <span className={quality.colorClass}>{quality.label}</span>
                                {handIdx >= 0 ? (
                                  <span className="text-amber-600 dark:text-amber-400 font-semibold">
                                    · Hand #{handIdx + 1}
                                  </span>
                                ) : null}
                              </p>
                            </div>
                            <span className="text-[var(--fc-ink-muted)]">
                              {p.isMicrophoneEnabled ? (
                                <Mic className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <MicOff className="w-3.5 h-3.5" />
                              )}
                            </span>
                          </div>
                          {isHost && !isSelf ? (
                            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[var(--fc-border)]">
                              <button
                                type="button"
                                onClick={() =>
                                  void runHostAction('mute_participant', p.identity, `Muted ${p.name || p.identity}.`)
                                }
                                className="px-2 py-0.5 rounded border border-[var(--fc-border)] bg-[var(--fc-surface)] text-[11px] hover:border-[var(--fc-border-strong)]"
                              >
                                Mute
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void runHostAction('grant_speak', p.identity, `Enabled speaking for ${p.name || p.identity}.`)
                                }
                                className="px-2 py-0.5 rounded border border-[var(--fc-border)] bg-[var(--fc-surface)] text-[11px] hover:border-[var(--fc-border-strong)]"
                              >
                                Allow mic
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void runHostAction(
                                    'grant_screen_share',
                                    p.identity,
                                    `Enabled screen share for ${p.name || p.identity}.`,
                                  )
                                }
                                className="px-2 py-0.5 rounded border border-[var(--fc-border)] bg-[var(--fc-surface)] text-[11px] hover:border-[var(--fc-border-strong)]"
                              >
                                Allow share
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void runHostAction(
                                    'remove_participant',
                                    p.identity,
                                    `Removed ${p.name || p.identity}.`,
                                  )
                                }
                                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200 text-[11px]"
                              >
                                <UserMinus className="w-3 h-3" />
                                Remove
                              </button>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}

              {sideTab === 'announcements' ? (
                <div className="h-full flex flex-col p-3 gap-3 overflow-y-auto">
                  {isHost ? (
                    <form onSubmit={(e) => void handleSendAnnouncement(e)} className="space-y-2">
                      <label className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fc-ink-muted)]">
                        Broadcast Classroom Announcement
                      </label>
                      <textarea
                        value={announcementDraft}
                        onChange={(e) => setAnnouncementDraft(e.target.value)}
                        rows={2}
                        maxLength={300}
                        placeholder="e.g. We will start Q&A in 5 minutes..."
                        className="w-full px-2.5 py-2 text-xs rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)]"
                      />
                      <button
                        type="submit"
                        disabled={!announcementDraft.trim()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-[var(--fc-accent)] text-white disabled:opacity-50"
                      >
                        <Megaphone className="w-3.5 h-3.5" />
                        Send to room
                      </button>
                    </form>
                  ) : null}
                  {announcements.length === 0 ? (
                    <p className="text-xs text-[var(--fc-ink-muted)]">
                      No live announcements sent yet during this session.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {announcements.map((a) => (
                        <li
                          key={a.id}
                          className="rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] p-2.5 text-xs space-y-1"
                        >
                          <p className="font-semibold text-[var(--fc-ink)]">{a.authorName}</p>
                          <p className="text-[var(--fc-ink-secondary)] leading-relaxed">{a.text}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>

      {/* Optional device selector popover */}
      {showDevices ? (
        <DevicePickerBar onClose={() => setShowDevices(false)} />
      ) : null}

      {/* Bottom Classroom Controls Dock */}
      <footer className="flex flex-wrap items-center justify-center gap-2 px-3 py-2.5 border-t border-[var(--fc-border)] bg-[var(--fc-surface)] shrink-0">
        <button
          type="button"
          onClick={() => void toggleMic()}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border ${
            isMicrophoneEnabled
              ? 'border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)]'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-200'
          }`}
        >
          {isMicrophoneEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          <span className="hidden sm:inline">{isMicrophoneEnabled ? 'Mute' : 'Unmute'}</span>
        </button>

        <button
          type="button"
          onClick={() => void toggleCamera()}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border ${
            isCameraEnabled
              ? 'border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)]'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-200'
          }`}
        >
          {isCameraEnabled ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
          <span className="hidden sm:inline">{isCameraEnabled ? 'Stop Video' : 'Start Video'}</span>
        </button>

        <button
          type="button"
          onClick={() => void toggleAudioOnly()}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border ${
            audioOnlyMode
              ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-200'
              : 'border-[var(--fc-border)] bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)]'
          }`}
          title="Audio-only saves data on low-bandwidth connections"
        >
          <Wifi className="w-4 h-4" />
          <span className="hidden md:inline">{audioOnlyMode ? 'Audio-only' : 'Low Data'}</span>
        </button>

        <button
          type="button"
          onClick={() => void toggleScreenShare()}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border ${
            isScreenShareEnabled
              ? 'border-[var(--fc-accent)] bg-[var(--fc-accent)] text-white'
              : 'border-[var(--fc-border)] bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)]'
          }`}
        >
          {isScreenShareEnabled ? <MonitorOff className="w-4 h-4" /> : <MonitorUp className="w-4 h-4" />}
          <span className="hidden sm:inline">{isScreenShareEnabled ? 'Stop Share' : 'Share'}</span>
        </button>

        <button
          type="button"
          onClick={() => void toggleHand()}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border ${
            myHandRaised
              ? 'border-amber-500/60 bg-amber-500/20 text-amber-800 dark:text-amber-200'
              : 'border-[var(--fc-border)] bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)]'
          }`}
        >
          <Hand className="w-4 h-4" />
          <span className="hidden sm:inline">{myHandRaised ? `Lower (#${myHandIndex + 1})` : 'Raise Hand'}</span>
        </button>

        {!isHost && !joinData.allowParticipantMic ? (
          <button
            type="button"
            onClick={() => void handleRequestSpeak()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-[var(--fc-border)] bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)]"
          >
            Request Mic
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => setShowDevices((v) => !v)}
          className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium border border-[var(--fc-border)] bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)]"
          title="Audio & camera device settings"
        >
          <Settings className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setSideTab((t) => (t === 'chat' ? null : 'chat'))}
          className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium border ${
            sideTab === 'chat'
              ? 'border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] text-[var(--fc-ink)]'
              : 'border-[var(--fc-border)] bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)]'
          }`}
          title="Toggle chat & Q&A"
        >
          <MessageSquare className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onLeave}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700"
        >
          <PhoneOff className="w-4 h-4" />
          Leave
        </button>
      </footer>
    </>
  );
}

function ParticipantVideoTile({
  trackRef,
  isLocal,
  handPosition,
  audioOnlyMode,
  compact,
}: {
  trackRef: TrackReferenceOrPlaceholder;
  isLocal: boolean;
  handPosition: number | null;
  audioOnlyMode: boolean;
  compact: boolean;
}) {
  const p: Participant | LocalParticipant | RemoteParticipant = trackRef.participant;
  const hasLiveVideo =
    Boolean(trackRef.publication) &&
    !trackRef.publication?.isMuted &&
    trackRef.publication?.isSubscribed !== false &&
    (!audioOnlyMode || isLocal);
  const role = parseParticipantRole(p);
  const quality = formatQualityLabel(p.connectionQuality);

  return (
    <div
      className={`relative rounded-xl border overflow-hidden bg-slate-900 text-white flex items-center justify-center ${
        compact ? 'aspect-video min-h-[96px]' : 'aspect-video min-h-[170px]'
      } ${p.isSpeaking ? 'border-emerald-400 ring-2 ring-emerald-400/50' : 'border-[var(--fc-border)]'}`}
    >
      {hasLiveVideo && trackRef.publication ? (
        <VideoTrack
          trackRef={trackRef as typeof trackRef & { publication: NonNullable<typeof trackRef.publication> }}
          className={`w-full h-full object-cover ${isLocal ? '-scale-x-100' : ''}`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-1.5 p-3">
          <div className="w-12 h-12 rounded-full bg-slate-700 border border-slate-500 flex items-center justify-center text-sm font-bold">
            {getInitials(p.name || p.identity)}
          </div>
          {audioOnlyMode && !isLocal ? (
            <span className="text-[10px] text-slate-300">Audio-only mode</span>
          ) : null}
        </div>
      )}

      {handPosition ? (
        <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-bold">
          <Hand className="w-3 h-3" />#{handPosition}
        </span>
      ) : null}

      <div className="absolute bottom-0 inset-x-0 px-2.5 py-1.5 bg-gradient-to-t from-black/80 to-transparent flex items-center justify-between gap-2 text-[11px]">
        <span className="truncate font-medium">
          {p.name || p.identity}
          {isLocal ? ' (You)' : ''}
          {role === 'host' ? ' · Host' : ''}
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          <span className={`w-2 h-2 rounded-full ${quality.label === 'Good' ? 'bg-emerald-400' : quality.label === 'Low' ? 'bg-amber-400' : 'bg-slate-400'}`} />
          {p.isMicrophoneEnabled ? (
            <Mic className="w-3 h-3 text-emerald-300" />
          ) : (
            <MicOff className="w-3 h-3 text-rose-300" />
          )}
        </span>
      </div>
    </div>
  );
}

function DevicePickerBar({ onClose }: { onClose: () => void }) {
  const mic = useMediaDeviceSelect({ kind: 'audioinput' });
  const cam = useMediaDeviceSelect({ kind: 'videoinput' });

  return (
    <div className="px-4 py-3 border-t border-[var(--fc-border)] bg-[var(--fc-surface-muted)] flex flex-col sm:flex-row sm:items-end gap-3 text-xs shrink-0">
      <div className="flex-1">
        <label className="block text-[11px] font-medium text-[var(--fc-ink-muted)] mb-1">Microphone</label>
        <select
          value={mic.activeDeviceId}
          onChange={(e) => void mic.setActiveMediaDevice(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface)]"
        >
          {mic.devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `Microphone ${d.deviceId.slice(0, 6)}`}
            </option>
          ))}
        </select>
      </div>
      <div className="flex-1">
        <label className="block text-[11px] font-medium text-[var(--fc-ink-muted)] mb-1">Camera</label>
        <select
          value={cam.activeDeviceId}
          onChange={(e) => void cam.setActiveMediaDevice(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface)]"
        >
          {cam.devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `Camera ${d.deviceId.slice(0, 6)}`}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="px-3 py-1.5 rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-xs font-medium"
      >
        Done
      </button>
    </div>
  );
}

/**
 * Reuses existing Firestore live session messages (Chat/Q&A) and Polls so all
 * academic records remain authoritative inside FIRST CLASS.
 */
function ClassroomChatAndPollsPanel({
  cohortId,
  sessionId,
  user,
  canModerate,
}: {
  cohortId: string;
  sessionId: string;
  user: UserProfile;
  canModerate: boolean;
}) {
  const [subTab, setSubTab] = useState<'chat' | 'polls'>('chat');
  const [messages, setMessages] = useState<LiveSessionMessage[]>([]);
  const [polls, setPolls] = useState<Array<{ poll: LivePoll; votes: LivePollVote[] }>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [msgKind, setMsgKind] = useState<LiveMessageKind>('chat');
  const [msgBody, setMsgBody] = useState('');
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionsText, setPollOptionsText] = useState('Yes\nNo\nNeed clarification');

  const refresh = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [msgs, plls] = await Promise.all([
        listLiveSessionMessages(cohortId, sessionId),
        listLivePolls(cohortId, sessionId),
      ]);
      setMessages(msgs);
      setPolls(plls);
    } catch {
      setErrorMsg('Unable to load class chat or polls.');
    } finally {
      setLoading(false);
    }
  }, [cohortId, sessionId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = liveMessageInputSchema.safeParse({ kind: msgKind, body: msgBody });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Enter a valid message.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await postLiveSessionMessage({
        cohortId,
        sessionId,
        userId: user.uid,
        authorName: user.displayName || user.email,
        kind: parsed.data.kind,
        body: parsed.data.body,
      });
      setMsgBody('');
      await refresh();
    } catch {
      setErrorMsg('Could not send message.');
    } finally {
      setBusy(false);
    }
  };

  const handleAnswer = async (messageId: string) => {
    const parsed = liveQuestionAnswerSchema.safeParse({ answerText: answerDrafts[messageId] ?? '' });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Enter a valid answer.');
      return;
    }
    setBusy(true);
    try {
      await answerLiveQuestion({
        cohortId,
        sessionId,
        messageId,
        answerText: parsed.data.answerText,
        actorUid: user.uid,
        actorName: user.displayName || user.email,
      });
      setAnswerDrafts((prev) => ({ ...prev, [messageId]: '' }));
      await refresh();
    } catch {
      setErrorMsg('Unable to save answer.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePoll = async (e: FormEvent) => {
    e.preventDefault();
    const options = pollOptionsText
      .split('\n')
      .map((o) => o.trim())
      .filter(Boolean);
    const parsed = livePollInputSchema.safeParse({ question: pollQuestion, options });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Enter a poll question and at least 2 options.');
      return;
    }
    setBusy(true);
    try {
      await createLivePoll({
        cohortId,
        sessionId,
        question: parsed.data.question,
        options: parsed.data.options,
        actorUid: user.uid,
        actorName: user.displayName || user.email,
      });
      setPollQuestion('');
      await refresh();
    } catch {
      setErrorMsg('Unable to create poll.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--fc-surface)]">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--fc-border)] bg-[var(--fc-surface-muted)] shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSubTab('chat')}
            className={`px-2 py-0.5 rounded text-[11px] font-medium ${
              subTab === 'chat' ? 'bg-[var(--fc-surface)] text-[var(--fc-ink)] shadow-2xs' : 'text-[var(--fc-ink-muted)]'
            }`}
          >
            Chat &amp; Q&amp;A ({messages.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('polls')}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${
              subTab === 'polls' ? 'bg-[var(--fc-surface)] text-[var(--fc-ink)] shadow-2xs' : 'text-[var(--fc-ink-muted)]'
            }`}
          >
            <BarChart2 className="w-3 h-3" />
            Polls ({polls.length})
          </button>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] p-0.5"
          title="Refresh"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {errorMsg ? (
        <div className="px-3 py-1.5 text-[11px] text-rose-700 dark:text-rose-200 bg-rose-500/10 border-b border-rose-500/20">
          {errorMsg}
        </div>
      ) : null}

      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
        {loading ? (
          <p className="text-xs text-[var(--fc-ink-muted)]">Loading...</p>
        ) : subTab === 'chat' ? (
          messages.length === 0 ? (
            <p className="text-xs text-[var(--fc-ink-muted)]">No messages yet. Ask a question or share a note.</p>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`rounded-lg border p-2.5 text-xs space-y-1 ${
                  m.kind === 'question'
                    ? 'border-amber-500/40 bg-amber-500/5'
                    : 'border-[var(--fc-border)] bg-[var(--fc-surface-muted)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--fc-ink)] truncate">{m.authorName}</span>
                  <span className="text-[10px] uppercase tracking-wide text-[var(--fc-ink-muted)]">
                    {m.kind === 'question' ? 'Question' : 'Chat'}
                  </span>
                </div>
                <p className="text-[var(--fc-ink-secondary)] leading-relaxed">{m.body}</p>
                {m.answerText ? (
                  <div className="mt-1.5 pt-1.5 border-t border-[var(--fc-border)] text-[11px] text-emerald-700 dark:text-emerald-300">
                    <span className="font-semibold">{m.answeredByName || 'Coach'}:</span> {m.answerText}
                  </div>
                ) : canModerate && m.kind === 'question' ? (
                  <div className="flex gap-1.5 pt-1.5">
                    <input
                      value={answerDrafts[m.id] ?? ''}
                      onChange={(e) => setAnswerDrafts((prev) => ({ ...prev, [m.id]: e.target.value }))}
                      placeholder="Write answer..."
                      className="flex-1 px-2 py-1 rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[11px]"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAnswer(m.id)}
                      className="px-2 py-1 rounded bg-[var(--fc-accent)] text-white text-[11px] font-medium"
                    >
                      Reply
                    </button>
                  </div>
                ) : null}
              </div>
            ))
          )
        ) : (
          <div className="space-y-3">
            {canModerate ? (
              <form onSubmit={(e) => void handleCreatePoll(e)} className="rounded-lg border border-[var(--fc-border)] p-2.5 space-y-2 bg-[var(--fc-surface-muted)]">
                <input
                  value={pollQuestion}
                  onChange={(e) => setPollQuestion(e.target.value)}
                  placeholder="Poll question..."
                  className="w-full px-2 py-1 rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-xs"
                />
                <textarea
                  value={pollOptionsText}
                  onChange={(e) => setPollOptionsText(e.target.value)}
                  rows={2}
                  placeholder="One option per line"
                  className="w-full px-2 py-1 rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-xs"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-2.5 py-1 rounded bg-[var(--fc-accent)] text-white text-[11px] font-semibold"
                >
                  Launch Poll
                </button>
              </form>
            ) : null}
            {polls.map(({ poll, votes }) => {
              const myVote = votes.find((v) => v.userId === user.uid);
              return (
                <div key={poll.id} className="rounded-lg border border-[var(--fc-border)] p-2.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-[var(--fc-ink)]">{poll.question}</p>
                    {canModerate && poll.status === 'open' ? (
                      <button
                        type="button"
                        onClick={() =>
                          void closeLivePoll({ cohortId, sessionId, pollId: poll.id }).then(refresh)
                        }
                        className="text-[10px] text-rose-600 hover:underline shrink-0"
                      >
                        Close
                      </button>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    {poll.options.map((opt, idx) => {
                      const count = votes.filter((v) => v.optionIndex === idx).length;
                      const pct = votes.length > 0 ? Math.round((count / votes.length) * 100) : 0;
                      const isMine = myVote?.optionIndex === idx;
                      return (
                        <button
                          key={opt}
                          type="button"
                          disabled={poll.status !== 'open' || Boolean(myVote)}
                          onClick={() =>
                            void castLivePollVote({
                              cohortId,
                              sessionId,
                              pollId: poll.id,
                              userId: user.uid,
                              optionIndex: idx,
                            }).then(refresh)
                          }
                          className={`w-full text-left px-2 py-1.5 rounded border text-[11px] flex items-center justify-between ${
                            isMine
                              ? 'border-[var(--fc-accent)] bg-[var(--fc-surface-muted)] font-semibold'
                              : 'border-[var(--fc-border)] bg-[var(--fc-surface)] hover:border-[var(--fc-border-strong)]'
                          } disabled:cursor-default`}
                        >
                          <span className="truncate">{opt}</span>
                          <span className="text-[var(--fc-ink-muted)] shrink-0">
                            {count} ({pct}%)
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {subTab === 'chat' ? (
        <form onSubmit={(e) => void handleSend(e)} className="p-2.5 border-t border-[var(--fc-border)] bg-[var(--fc-surface-muted)] space-y-1.5 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMsgKind('chat')}
              className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                msgKind === 'chat'
                  ? 'border-[var(--fc-accent)] bg-[var(--fc-surface)] text-[var(--fc-ink)]'
                  : 'border-[var(--fc-border)] text-[var(--fc-ink-muted)]'
              }`}
            >
              Message
            </button>
            <button
              type="button"
              onClick={() => setMsgKind('question')}
              className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                msgKind === 'question'
                  ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                  : 'border-[var(--fc-border)] text-[var(--fc-ink-muted)]'
              }`}
            >
              Question
            </button>
          </div>
          <div className="flex gap-1.5">
            <input
              value={msgBody}
              onChange={(e) => setMsgBody(e.target.value)}
              placeholder={msgKind === 'question' ? 'Ask the host a question...' : 'Send a message...'}
              maxLength={600}
              className="flex-1 px-2.5 py-1.5 rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-xs"
            />
            <button
              type="submit"
              disabled={busy || !msgBody.trim()}
              className="inline-flex items-center justify-center px-2.5 py-1.5 rounded-md bg-[var(--fc-accent)] text-white disabled:opacity-50"
              aria-label="Send message"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
