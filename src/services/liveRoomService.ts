import { auth } from '../lib/firebase.ts';
import type { AttendanceStatus } from '../types/domain.ts';

export interface LiveInfrastructureStatus {
  ok: boolean;
  configured: boolean;
  provider: string;
  deploymentMode: 'self_hosted' | 'livekit_cloud' | 'unconfigured';
  recordingConfigured: boolean;
  breakoutRoomsSupported: boolean;
  missingEnvVars: string[];
  webhookEndpoint: string;
  timestamp: string;
}

export interface LiveRoomJoinPayload {
  ok: true;
  token: string;
  url: string;
  roomName: string;
  expiresAt: string;
  role: 'host' | 'participant';
  sessionTitle: string;
  durationMinutes: number;
  isLocked: boolean;
  allowParticipantMic: boolean;
  allowParticipantScreenShare: boolean;
  recordingPolicy: string;
  recordingConsentRequired: boolean;
  recordingConfigured: boolean;
}

export type LiveHostControlAction =
  | 'mute_participant'
  | 'mute_all'
  | 'remove_participant'
  | 'stop_screen_share'
  | 'grant_speak'
  | 'revoke_speak'
  | 'grant_screen_share'
  | 'revoke_screen_share'
  | 'end_room';

export interface LiveAttendanceLedgerRow {
  cohortId: string;
  sessionId: string;
  userId: string;
  displayName: string;
  role: 'host' | 'participant';
  firstJoinedAt: string;
  lastLeftAt?: string;
  joinCount: number;
  rejoinCount: number;
  activeConnectionSids: string[];
  totalDurationSeconds: number;
  status: AttendanceStatus;
  updatedAt: string;
}

export interface LiveAttendanceLedgerResponse {
  ok: true;
  scope: 'host' | 'self';
  cohortId: string;
  sessionId: string;
  roomName: string;
  roomStartedAt?: string;
  roomFinishedAt?: string;
  totalUniqueParticipants: number;
  activeParticipants: number;
  participants: LiveAttendanceLedgerRow[];
}

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in to access FIRST CLASS LIVE.');
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

export async function fetchLiveInfrastructureStatus(): Promise<LiveInfrastructureStatus> {
  const res = await fetch('/api/live/status', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Unable to check live classroom infrastructure status.');
  }
  return (await res.json()) as LiveInfrastructureStatus;
}

export async function requestLiveRoomToken(params: {
  cohortId: string;
  sessionId: string;
  audioOnly?: boolean;
}): Promise<
  | { ok: true; data: LiveRoomJoinPayload }
  | { ok: false; status: number; error: string; configured?: boolean; missingEnvVars?: string[] }
> {
  const authHeader = await getBearerHeader();
  const res = await fetch(
    `/api/live/sessions/${encodeURIComponent(params.cohortId)}/${encodeURIComponent(params.sessionId)}/token`,
    {
      method: 'POST',
      headers: {
        ...authHeader,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ audioOnly: Boolean(params.audioOnly) }),
      cache: 'no-store',
    },
  );
  const body = (await res.json().catch(() => ({}))) as Partial<LiveRoomJoinPayload> & {
    error?: string;
    configured?: boolean;
    missingEnvVars?: string[];
  };
  if (!res.ok || !body.token || !body.url) {
    return {
      ok: false,
      status: res.status,
      error: body.error || 'Could not authorize access to this live classroom.',
      configured: body.configured,
      missingEnvVars: body.missingEnvVars,
    };
  }
  return { ok: true, data: body as LiveRoomJoinPayload };
}

export async function sendLiveHostControl(params: {
  cohortId: string;
  sessionId: string;
  action: LiveHostControlAction;
  targetIdentity?: string;
}): Promise<{ ok: true; action: string; affectedCount?: number }> {
  const authHeader = await getBearerHeader();
  const res = await fetch(
    `/api/live/sessions/${encodeURIComponent(params.cohortId)}/${encodeURIComponent(params.sessionId)}/controls`,
    {
      method: 'POST',
      headers: {
        ...authHeader,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        action: params.action,
        targetIdentity: params.targetIdentity,
      }),
    },
  );
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    action?: string;
    affectedCount?: number;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error || 'Failed to apply classroom moderation action.');
  }
  return { ok: true, action: body.action || params.action, affectedCount: body.affectedCount };
}

export async function fetchLiveAttendanceLedger(params: {
  cohortId: string;
  sessionId: string;
}): Promise<LiveAttendanceLedgerResponse> {
  const authHeader = await getBearerHeader();
  const res = await fetch(
    `/api/live/sessions/${encodeURIComponent(params.cohortId)}/${encodeURIComponent(params.sessionId)}/attendance`,
    {
      method: 'GET',
      headers: { ...authHeader, Accept: 'application/json' },
      cache: 'no-store',
    },
  );
  const body = (await res.json().catch(() => ({}))) as Partial<LiveAttendanceLedgerResponse> & {
    error?: string;
  };
  if (!res.ok || !Array.isArray(body.participants)) {
    throw new Error(body.error || 'Unable to load verified attendance ledger.');
  }
  return body as LiveAttendanceLedgerResponse;
}
