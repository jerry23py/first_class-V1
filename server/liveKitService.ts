import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
} from 'livekit-server-sdk';
import {
  buildLiveRoomName,
  isLiveSessionJoinable,
} from '../src/domain/livePodsEngine.ts';
import {
  fetchFirestoreDocAsUser,
  readFirestoreBool,
  readFirestoreStr,
  verifyAdminAccess,
  type FirestoreRestValue,
} from './authMiddleware.ts';
import type { VerifiedFirebaseToken } from './firebaseTokenVerifier.ts';

export interface LiveKitRuntimeConfig {
  configured: boolean;
  url: string;
  httpUrl: string;
  apiKey: string;
  apiSecret: string;
  webhookSecret: string;
  recordingConfigured: boolean;
}

const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export function getLiveKitConfig(): LiveKitRuntimeConfig {
  const url = (process.env.LIVEKIT_URL || '').trim();
  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  const webhookSecret = (process.env.LIVEKIT_WEBHOOK_SECRET || '').trim() || apiSecret;
  const httpUrl = url
    ? url.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://')
    : '';
  const configured = Boolean(url && apiKey && apiSecret);
  return {
    configured,
    url,
    httpUrl,
    apiKey,
    apiSecret,
    webhookSecret,
    // LiveKit Egress + private object storage (S3/GCS) is not provisioned yet.
    recordingConfigured: false,
  };
}

export function getPublicLiveStatus() {
  const cfg = getLiveKitConfig();
  return {
    ok: true,
    configured: cfg.configured,
    provider: 'livekit',
    deploymentMode: cfg.configured
      ? cfg.url.includes('livekit.cloud')
        ? 'livekit_cloud'
        : 'self_hosted'
      : 'unconfigured',
    recordingConfigured: cfg.recordingConfigured,
    breakoutRoomsSupported: false,
    missingEnvVars: [
      ...(!cfg.url ? ['LIVEKIT_URL'] : []),
      ...(!cfg.apiKey ? ['LIVEKIT_API_KEY'] : []),
      ...(!cfg.apiSecret ? ['LIVEKIT_API_SECRET'] : []),
    ],
    webhookEndpoint: '/api/live/webhooks/livekit',
    timestamp: new Date().toISOString(),
  };
}

function readFirestoreInt(
  fields: Record<string, FirestoreRestValue>,
  key: string,
  fallback: number,
): number {
  const raw = fields[key]?.integerValue;
  if (typeof raw === 'string') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  const dbl = fields[key]?.doubleValue;
  if (typeof dbl === 'number' && Number.isFinite(dbl)) return Math.floor(dbl);
  return fallback;
}

export interface VerifiedLiveSessionAccess {
  allowed: boolean;
  status: number;
  reason?: string;
  isHost: boolean;
  isAdmin: boolean;
  cohortRole: string;
  displayName: string;
  roomName: string;
  sessionTitle: string;
  sessionStatus: string;
  durationMinutes: number;
  isLocked: boolean;
  allowParticipantMic: boolean;
  allowParticipantScreenShare: boolean;
  recordingPolicy: string;
  recordingConsentRequired: boolean;
}

/**
 * Authoritative server-side verification for FIRST CLASS LIVE classroom access.
 * Never trusts client-claimed roles — reads admins/{uid}, cohorts/{cohortId}/memberships/{uid},
 * and cohorts/{cohortId}/liveSessions/{sessionId} using the caller's verified Firebase ID token.
 */
export async function verifyLiveSessionAccess(params: {
  verified: VerifiedFirebaseToken;
  bearerToken: string;
  projectId: string;
  databaseId: string;
  superAdminEmails: Set<string>;
  cohortId: string;
  sessionId: string;
  requireHost?: boolean;
}): Promise<VerifiedLiveSessionAccess> {
  const emptyDeny = (status: number, reason: string): VerifiedLiveSessionAccess => ({
    allowed: false,
    status,
    reason,
    isHost: false,
    isAdmin: false,
    cohortRole: '',
    displayName: params.verified.email.split('@')[0] || params.verified.uid,
    roomName: '',
    sessionTitle: '',
    sessionStatus: '',
    durationMinutes: 60,
    isLocked: false,
    allowParticipantMic: true,
    allowParticipantScreenShare: false,
    recordingPolicy: 'not_recorded',
    recordingConsentRequired: true,
  });

  if (!SAFE_ID.test(params.cohortId) || !SAFE_ID.test(params.sessionId)) {
    return emptyDeny(400, 'Invalid cohort or live session identifier.');
  }

  const adminAccess = await verifyAdminAccess({
    verified: params.verified,
    bearerToken: params.bearerToken,
    projectId: params.projectId,
    databaseId: params.databaseId,
    superAdminEmails: params.superAdminEmails,
  });

  const [membershipRes, sessionRes, profileRes] = await Promise.all([
    fetchFirestoreDocAsUser({
      projectId: params.projectId,
      databaseId: params.databaseId,
      docPath: `cohorts/${params.cohortId}/memberships/${params.verified.uid}`,
      bearerToken: params.bearerToken,
    }).catch(() => ({ ok: false as const, status: 500 })),
    fetchFirestoreDocAsUser({
      projectId: params.projectId,
      databaseId: params.databaseId,
      docPath: `cohorts/${params.cohortId}/liveSessions/${params.sessionId}`,
      bearerToken: params.bearerToken,
    }).catch(() => ({ ok: false as const, status: 500 })),
    fetchFirestoreDocAsUser({
      projectId: params.projectId,
      databaseId: params.databaseId,
      docPath: `users/${params.verified.uid}`,
      bearerToken: params.bearerToken,
    }).catch(() => ({ ok: false as const, status: 500 })),
  ]);

  const memberStatus = membershipRes.ok ? readFirestoreStr(membershipRes.fields, 'status') : '';
  const cohortRole =
    membershipRes.ok && memberStatus === 'active'
      ? readFirestoreStr(membershipRes.fields, 'roleInCohort')
      : '';
  const isCohortMember = membershipRes.ok && memberStatus === 'active';
  const isCohortHost = cohortRole === 'coach' || cohortRole === 'facilitator';
  const isHost = adminAccess.allowed || isCohortHost;

  if (!adminAccess.allowed && !isCohortMember) {
    return emptyDeny(403, 'You are not an active member of this cohort.');
  }

  if (params.requireHost && !isHost) {
    return emptyDeny(403, 'Only authorized Academic Coaches, Facilitators, or Administrators can perform this action.');
  }

  if (!sessionRes.ok) {
    return emptyDeny(
      sessionRes.status === 404 ? 404 : 403,
      sessionRes.status === 404
        ? 'Live class session not found.'
        : 'You do not have permission to access this live class session.',
    );
  }

  const isPublished = readFirestoreBool(sessionRes.fields, 'isPublished');
  if (!isHost && !isPublished) {
    return emptyDeny(403, 'This live class session has not been published yet.');
  }

  const sessionStatus = readFirestoreStr(sessionRes.fields, 'status') || 'scheduled';
  const isLocked = readFirestoreBool(sessionRes.fields, 'isLocked');
  if (!params.requireHost && !isLiveSessionJoinable({ status: sessionStatus, isLocked }, isHost)) {
    const msg =
      sessionStatus === 'cancelled'
        ? 'This live class was cancelled.'
        : sessionStatus === 'completed'
          ? 'This live class has already ended.'
          : 'This classroom is currently locked by the host.';
    return emptyDeny(403, msg);
  }

  const storedRoom = readFirestoreStr(sessionRes.fields, 'liveRoomName');
  const roomName = storedRoom || buildLiveRoomName(params.cohortId, params.sessionId);
  const displayName =
    (profileRes.ok && readFirestoreStr(profileRes.fields, 'displayName')) ||
    (membershipRes.ok && readFirestoreStr(membershipRes.fields, 'displayName')) ||
    params.verified.email.split('@')[0] ||
    'Participant';

  const allowParticipantMic =
    'allowParticipantMic' in sessionRes.fields
      ? readFirestoreBool(sessionRes.fields, 'allowParticipantMic')
      : true;
  const allowParticipantScreenShare =
    'allowParticipantScreenShare' in sessionRes.fields
      ? readFirestoreBool(sessionRes.fields, 'allowParticipantScreenShare')
      : false;

  return {
    allowed: true,
    status: 200,
    isHost,
    isAdmin: adminAccess.allowed,
    cohortRole,
    displayName: displayName.slice(0, 120),
    roomName,
    sessionTitle: readFirestoreStr(sessionRes.fields, 'title') || 'FIRST CLASS LIVE',
    sessionStatus,
    durationMinutes: readFirestoreInt(sessionRes.fields, 'durationMinutes', 60),
    isLocked,
    allowParticipantMic,
    allowParticipantScreenShare,
    recordingPolicy: readFirestoreStr(sessionRes.fields, 'recordingPolicy') || 'not_recorded',
    recordingConsentRequired:
      'recordingConsentRequired' in sessionRes.fields
        ? readFirestoreBool(sessionRes.fields, 'recordingConsentRequired')
        : true,
  };
}

export async function mintLiveKitParticipantToken(params: {
  config: LiveKitRuntimeConfig;
  access: VerifiedLiveSessionAccess;
  userId: string;
  cohortId: string;
  sessionId: string;
  audioOnly?: boolean;
}): Promise<{
  token: string;
  url: string;
  roomName: string;
  expiresAt: string;
  role: 'host' | 'participant';
}> {
  const ttlSeconds = 2 * 60 * 60; // 2 hours max
  const role: 'host' | 'participant' = params.access.isHost ? 'host' : 'participant';

  const at = new AccessToken(params.config.apiKey, params.config.apiSecret, {
    identity: params.userId,
    name: params.access.displayName,
    ttl: ttlSeconds,
    metadata: JSON.stringify({
      role,
      cohortId: params.cohortId,
      sessionId: params.sessionId,
      cohortRole: params.access.cohortRole || (params.access.isAdmin ? 'admin' : 'student'),
    }),
  });

  const canPublishSources: TrackSource[] = params.access.isHost
    ? [
        TrackSource.CAMERA,
        TrackSource.MICROPHONE,
        TrackSource.SCREEN_SHARE,
        TrackSource.SCREEN_SHARE_AUDIO,
      ]
    : [
        ...(params.access.allowParticipantMic ? [TrackSource.MICROPHONE] : []),
        ...(params.audioOnly ? [] : [TrackSource.CAMERA]),
        ...(params.access.allowParticipantScreenShare
          ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
          : []),
      ];

  at.addGrant({
    room: params.access.roomName,
    roomJoin: true,
    roomCreate: params.access.isHost,
    roomAdmin: params.access.isHost,
    canSubscribe: true,
    canPublish: params.access.isHost || canPublishSources.length > 0,
    canPublishData: true,
    canPublishSources,
    canUpdateOwnMetadata: true,
  });

  const token = await at.toJwt();
  return {
    token,
    url: params.config.url,
    roomName: params.access.roomName,
    expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
    role,
  };
}

export function createRoomServiceClient(config: LiveKitRuntimeConfig): RoomServiceClient {
  return new RoomServiceClient(config.httpUrl, config.apiKey, config.apiSecret);
}

export async function executeHostRoomControl(params: {
  config: LiveKitRuntimeConfig;
  roomName: string;
  action:
    | 'mute_participant'
    | 'mute_all'
    | 'remove_participant'
    | 'stop_screen_share'
    | 'grant_speak'
    | 'revoke_speak'
    | 'grant_screen_share'
    | 'revoke_screen_share'
    | 'end_room';
  targetIdentity?: string;
}): Promise<{ ok: true; action: string; affectedCount?: number }> {
  const client = createRoomServiceClient(params.config);

  if (params.action === 'end_room') {
    await client.deleteRoom(params.roomName);
    return { ok: true, action: params.action };
  }

  if (params.action === 'mute_all') {
    const participants = await client.listParticipants(params.roomName);
    let affected = 0;
    for (const p of participants) {
      let isHostMeta = false;
      try {
        const meta = JSON.parse(p.metadata || '{}') as { role?: string };
        isHostMeta = meta.role === 'host';
      } catch {
        isHostMeta = false;
      }
      if (isHostMeta) continue;
      for (const track of p.tracks) {
        if (track.source === TrackSource.MICROPHONE && !track.muted) {
          await client.mutePublishedTrack(params.roomName, p.identity, track.sid, true);
          affected += 1;
        }
      }
    }
    return { ok: true, action: params.action, affectedCount: affected };
  }

  const target = (params.targetIdentity || '').trim();
  if (!target || !SAFE_ID.test(target)) {
    throw new Error('A valid target participant identity is required.');
  }

  if (params.action === 'remove_participant') {
    await client.removeParticipant(params.roomName, target);
    return { ok: true, action: params.action, affectedCount: 1 };
  }

  const participant = await client.getParticipant(params.roomName, target);
  if (params.action === 'mute_participant') {
    let muted = 0;
    for (const track of participant.tracks) {
      if (track.source === TrackSource.MICROPHONE) {
        await client.mutePublishedTrack(params.roomName, target, track.sid, true);
        muted += 1;
      }
    }
    return { ok: true, action: params.action, affectedCount: muted };
  }

  if (params.action === 'stop_screen_share') {
    let stopped = 0;
    for (const track of participant.tracks) {
      if (
        track.source === TrackSource.SCREEN_SHARE ||
        track.source === TrackSource.SCREEN_SHARE_AUDIO
      ) {
        await client.mutePublishedTrack(params.roomName, target, track.sid, true);
        stopped += 1;
      }
    }
    return { ok: true, action: params.action, affectedCount: stopped };
  }

  const currentSources = new Set<TrackSource>(participant.permission?.canPublishSources ?? [
    TrackSource.CAMERA,
    TrackSource.MICROPHONE,
  ]);
  if (params.action === 'grant_speak') {
    currentSources.add(TrackSource.MICROPHONE);
  } else if (params.action === 'revoke_speak') {
    currentSources.delete(TrackSource.MICROPHONE);
  } else if (params.action === 'grant_screen_share') {
    currentSources.add(TrackSource.SCREEN_SHARE);
    currentSources.add(TrackSource.SCREEN_SHARE_AUDIO);
  } else if (params.action === 'revoke_screen_share') {
    currentSources.delete(TrackSource.SCREEN_SHARE);
    currentSources.delete(TrackSource.SCREEN_SHARE_AUDIO);
  }

  await client.updateParticipant(params.roomName, target, {
    permission: {
      canSubscribe: true,
      canPublish: currentSources.size > 0,
      canPublishData: true,
      canPublishSources: Array.from(currentSources),
      canUpdateMetadata: true,
    },
  });

  return { ok: true, action: params.action, affectedCount: 1 };
}

export async function verifyAndDecodeLiveKitWebhook(params: {
  config: LiveKitRuntimeConfig;
  rawBody: string;
  authHeader: string | undefined;
}) {
  const receiver = new WebhookReceiver(params.config.apiKey, params.config.webhookSecret);
  return receiver.receive(params.rawBody, params.authHeader);
}
