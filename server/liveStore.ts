import fs from 'node:fs';
import path from 'node:path';
import {
  computeAttendanceStatusFromDuration,
} from '../src/domain/livePodsEngine.ts';
import type { AttendanceStatus } from '../src/types/domain.ts';

export interface LiveParticipantConnection {
  participantSid: string;
  joinedAtMs: number;
  leftAtMs?: number;
}

export interface LiveParticipantAttendance {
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
  connections: LiveParticipantConnection[];
}

export interface LiveSessionLedger {
  cohortId: string;
  sessionId: string;
  roomName: string;
  roomStartedAt?: string;
  roomFinishedAt?: string;
  processedEventIds: string[];
  participants: Record<string, LiveParticipantAttendance>;
}

const SAFE_SEGMENT = /^[a-zA-Z0-9_-]{1,128}$/;

export function getLiveAttendanceDir(): string {
  const configured = process.env.LIVE_ATTENDANCE_DIR?.trim();
  return path.resolve(configured || path.join(process.cwd(), 'live_attendance_storage'));
}

function ensureDir(): string {
  const dir = getLiveAttendanceDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getLedgerFilePath(cohortId: string, sessionId: string): string {
  if (!SAFE_SEGMENT.test(cohortId) || !SAFE_SEGMENT.test(sessionId)) {
    throw new Error('Invalid cohort or session identifier.');
  }
  const base = ensureDir();
  const target = path.resolve(base, `${cohortId}__${sessionId}.json`);
  if (!target.startsWith(`${base}${path.sep}`)) {
    throw new Error('Ledger path escaped storage directory.');
  }
  return target;
}

function createEmptyLedger(cohortId: string, sessionId: string, roomName: string): LiveSessionLedger {
  return {
    cohortId,
    sessionId,
    roomName,
    processedEventIds: [],
    participants: {},
  };
}

export function loadSessionLedger(cohortId: string, sessionId: string, roomName = ''): LiveSessionLedger {
  const filePath = getLedgerFilePath(cohortId, sessionId);
  if (!fs.existsSync(filePath)) {
    return createEmptyLedger(cohortId, sessionId, roomName);
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<LiveSessionLedger>;
    return {
      cohortId,
      sessionId,
      roomName: raw.roomName || roomName,
      roomStartedAt: raw.roomStartedAt,
      roomFinishedAt: raw.roomFinishedAt,
      processedEventIds: Array.isArray(raw.processedEventIds) ? raw.processedEventIds.slice(-500) : [],
      participants: raw.participants && typeof raw.participants === 'object' ? raw.participants : {},
    };
  } catch {
    return createEmptyLedger(cohortId, sessionId, roomName);
  }
}

function saveSessionLedger(ledger: LiveSessionLedger): void {
  const filePath = getLedgerFilePath(ledger.cohortId, ledger.sessionId);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(ledger, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

/**
 * Merges overlapping [joinedAtMs, leftAtMs] intervals so multi-tab duplicate
 * connections for the same userId never double-count attendance duration.
 */
export function computeMergedDurationSeconds(
  connections: LiveParticipantConnection[],
  nowMs: number = Date.now(),
): number {
  const intervals = connections
    .map((c) => [c.joinedAtMs, Math.max(c.joinedAtMs, c.leftAtMs ?? nowMs)] as const)
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end >= start)
    .sort((a, b) => a[0] - b[0]);

  if (intervals.length === 0) return 0;

  let mergedMs = 0;
  let [curStart, curEnd] = intervals[0];
  for (let i = 1; i < intervals.length; i += 1) {
    const [nextStart, nextEnd] = intervals[i];
    if (nextStart <= curEnd) {
      curEnd = Math.max(curEnd, nextEnd);
    } else {
      mergedMs += curEnd - curStart;
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  mergedMs += curEnd - curStart;
  return Math.max(0, Math.floor(mergedMs / 1000));
}

export function parseLiveRoomName(roomName: string): { cohortId: string; sessionId: string } | null {
  if (!roomName.startsWith('fc_')) return null;
  const body = roomName.slice(3);
  const sepIdx = body.indexOf('__');
  if (sepIdx <= 0) return null;
  const cohortId = body.slice(0, sepIdx);
  const sessionId = body.slice(sepIdx + 2);
  if (!SAFE_SEGMENT.test(cohortId) || !SAFE_SEGMENT.test(sessionId)) return null;
  return { cohortId, sessionId };
}

export interface LiveWebhookAttendanceUpdate {
  eventId: string;
  eventType: 'room_started' | 'room_finished' | 'participant_joined' | 'participant_left';
  roomName: string;
  timestampMs: number;
  userId?: string;
  displayName?: string;
  role?: 'host' | 'participant';
  participantSid?: string;
  expectedDurationMinutes?: number;
}

/**
 * Idempotently applies a verified LiveKit webhook event (or verified backend token event)
 * into the server-side attendance ledger.
 */
export function recordLiveAttendanceEvent(input: LiveWebhookAttendanceUpdate): {
  duplicate: boolean;
  ledger: LiveSessionLedger | null;
} {
  const parsed = parseLiveRoomName(input.roomName);
  if (!parsed) return { duplicate: false, ledger: null };

  const ledger = loadSessionLedger(parsed.cohortId, parsed.sessionId, input.roomName);
  if (input.eventId && ledger.processedEventIds.includes(input.eventId)) {
    return { duplicate: true, ledger };
  }

  const tsIso = new Date(input.timestampMs).toISOString();
  const expectedMins = input.expectedDurationMinutes ?? 60;

  if (input.eventType === 'room_started') {
    if (!ledger.roomStartedAt) ledger.roomStartedAt = tsIso;
  } else if (input.eventType === 'room_finished') {
    ledger.roomFinishedAt = tsIso;
    for (const participant of Object.values(ledger.participants)) {
      for (const conn of participant.connections) {
        if (!conn.leftAtMs) conn.leftAtMs = input.timestampMs;
      }
      participant.activeConnectionSids = [];
      participant.lastLeftAt = tsIso;
      participant.totalDurationSeconds = computeMergedDurationSeconds(
        participant.connections,
        input.timestampMs,
      );
      participant.status = computeAttendanceStatusFromDuration(
        participant.totalDurationSeconds,
        expectedMins,
      );
      participant.updatedAt = tsIso;
    }
  } else if (input.eventType === 'participant_joined' && input.userId && input.participantSid) {
    const existing = ledger.participants[input.userId];
    if (!existing) {
      ledger.participants[input.userId] = {
        cohortId: parsed.cohortId,
        sessionId: parsed.sessionId,
        userId: input.userId,
        displayName: (input.displayName || input.userId).slice(0, 120),
        role: input.role ?? 'participant',
        firstJoinedAt: tsIso,
        joinCount: 1,
        rejoinCount: 0,
        activeConnectionSids: [input.participantSid],
        totalDurationSeconds: 0,
        status: 'late',
        updatedAt: tsIso,
        connections: [{ participantSid: input.participantSid, joinedAtMs: input.timestampMs }],
      };
    } else {
      const alreadyTracked = existing.connections.some(
        (c) => c.participantSid === input.participantSid,
      );
      if (!alreadyTracked) {
        const hadNoActiveConnection = existing.activeConnectionSids.length === 0;
        existing.connections.push({
          participantSid: input.participantSid,
          joinedAtMs: input.timestampMs,
        });
        existing.joinCount += 1;
        if (hadNoActiveConnection) {
          existing.rejoinCount += 1;
        }
      }
      if (!existing.activeConnectionSids.includes(input.participantSid)) {
        existing.activeConnectionSids.push(input.participantSid);
      }
      if (input.displayName) existing.displayName = input.displayName.slice(0, 120);
      if (input.role === 'host') existing.role = 'host';
      existing.updatedAt = tsIso;
    }
  } else if (input.eventType === 'participant_left' && input.userId && input.participantSid) {
    const existing = ledger.participants[input.userId];
    if (existing) {
      const conn = existing.connections.find((c) => c.participantSid === input.participantSid);
      if (conn && !conn.leftAtMs) {
        conn.leftAtMs = input.timestampMs;
      }
      existing.activeConnectionSids = existing.activeConnectionSids.filter(
        (sid) => sid !== input.participantSid,
      );
      if (existing.activeConnectionSids.length === 0) {
        existing.lastLeftAt = tsIso;
      }
      const roomStartMs = ledger.roomStartedAt ? Date.parse(ledger.roomStartedAt) : undefined;
      const firstJoinMs = Date.parse(existing.firstJoinedAt);
      const lateMins =
        roomStartMs && Number.isFinite(roomStartMs) && Number.isFinite(firstJoinMs)
          ? Math.max(0, Math.floor((firstJoinMs - roomStartMs) / 60000))
          : 0;
      existing.totalDurationSeconds = computeMergedDurationSeconds(
        existing.connections,
        input.timestampMs,
      );
      existing.status = computeAttendanceStatusFromDuration(
        existing.totalDurationSeconds,
        expectedMins,
        lateMins,
      );
      existing.updatedAt = tsIso;
    }
  }

  if (input.eventId) {
    ledger.processedEventIds.push(input.eventId);
    if (ledger.processedEventIds.length > 500) {
      ledger.processedEventIds = ledger.processedEventIds.slice(-500);
    }
  }

  saveSessionLedger(ledger);
  return { duplicate: false, ledger };
}

export function summarizeSessionLedger(
  cohortId: string,
  sessionId: string,
  expectedDurationMinutes = 60,
  nowMs: number = Date.now(),
): {
  cohortId: string;
  sessionId: string;
  roomName: string;
  roomStartedAt?: string;
  roomFinishedAt?: string;
  totalUniqueParticipants: number;
  activeParticipants: number;
  participants: Array<Omit<LiveParticipantAttendance, 'connections'>>;
} {
  const ledger = loadSessionLedger(cohortId, sessionId);
  const participants = Object.values(ledger.participants).map(({ connections, ...rest }) => {
    const duration = computeMergedDurationSeconds(connections, nowMs);
    const roomStartMs = ledger.roomStartedAt ? Date.parse(ledger.roomStartedAt) : undefined;
    const firstJoinMs = Date.parse(rest.firstJoinedAt);
    const lateMins =
      roomStartMs && Number.isFinite(roomStartMs) && Number.isFinite(firstJoinMs)
        ? Math.max(0, Math.floor((firstJoinMs - roomStartMs) / 60000))
        : 0;
    return {
      ...rest,
      totalDurationSeconds: duration,
      status:
        rest.activeConnectionSids.length > 0 && duration < 30
          ? 'present'
          : computeAttendanceStatusFromDuration(duration, expectedDurationMinutes, lateMins),
    };
  });

  participants.sort((a, b) => b.totalDurationSeconds - a.totalDurationSeconds);

  return {
    cohortId,
    sessionId,
    roomName: ledger.roomName,
    roomStartedAt: ledger.roomStartedAt,
    roomFinishedAt: ledger.roomFinishedAt,
    totalUniqueParticipants: participants.length,
    activeParticipants: participants.filter((p) => p.activeConnectionSids.length > 0).length,
    participants,
  };
}
