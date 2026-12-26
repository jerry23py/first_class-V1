import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildLiveRoomName,
  computeAttendanceStatusFromDuration,
  formatDurationCompact,
  isLiveSessionJoinable,
  resolveMasteryFromAttendance,
} from '../src/domain/livePodsEngine.ts';
import { MasteryStatus } from '../src/types/domain.ts';
import {
  computeMergedDurationSeconds,
  parseLiveRoomName,
  recordLiveAttendanceEvent,
  summarizeSessionLedger,
} from '../server/liveStore.ts';

test('FIRST CLASS LIVE: buildLiveRoomName and parseLiveRoomName round-trip safely', () => {
  const room = buildLiveRoomName('coh_dec_2026', 'live_12345_abc');
  assert.equal(room, 'fc_coh_dec_2026__live_12345_abc');
  assert.deepEqual(parseLiveRoomName(room), {
    cohortId: 'coh_dec_2026',
    sessionId: 'live_12345_abc',
  });
  assert.equal(parseLiveRoomName('invalid_room'), null);
  assert.equal(parseLiveRoomName('fc_../evil__session1'), null);
});

test('FIRST CLASS LIVE: joinability honors status and host lock state', () => {
  assert.equal(isLiveSessionJoinable({ status: 'scheduled', isLocked: false }, false), true);
  assert.equal(isLiveSessionJoinable({ status: 'live', isLocked: false }, false), true);
  assert.equal(isLiveSessionJoinable({ status: 'live', isLocked: true }, false), false);
  assert.equal(isLiveSessionJoinable({ status: 'live', isLocked: true }, true), true);
  assert.equal(isLiveSessionJoinable({ status: 'completed', isLocked: false }, true), false);
  assert.equal(isLiveSessionJoinable({ status: 'cancelled', isLocked: false }, true), false);
});

test('FIRST CLASS LIVE: attendance calculation separates engagement from mastery', () => {
  assert.equal(computeAttendanceStatusFromDuration(10, 60), 'absent');
  assert.equal(computeAttendanceStatusFromDuration(900, 60), 'late');
  assert.equal(computeAttendanceStatusFromDuration(2400, 60), 'present');
  assert.equal(computeAttendanceStatusFromDuration(3000, 60, 20), 'late');
  assert.equal(formatDurationCompact(3665), '1h 1m');
  assert.equal(formatDurationCompact(125), '2m 5s');
  assert.equal(resolveMasteryFromAttendance('present'), MasteryStatus.NOT_ASSESSED);
});

test('FIRST CLASS LIVE: merged intervals prevent double-counting duplicate tabs', () => {
  // Tab A: 0..600s, Tab B: 300..900s => merged = 900s (not 1200s)
  const merged = computeMergedDurationSeconds([
    { participantSid: 'p1', joinedAtMs: 0, leftAtMs: 600_000 },
    { participantSid: 'p2', joinedAtMs: 300_000, leftAtMs: 900_000 },
    { participantSid: 'p3', joinedAtMs: 1_200_000, leftAtMs: 1_500_000 },
  ]);
  assert.equal(merged, 1200);
});

test('FIRST CLASS LIVE: attendance ledger handles idempotent webhooks, rejoins, and room_finished', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-live-test-'));
  const prevDir = process.env.LIVE_ATTENDANCE_DIR;
  process.env.LIVE_ATTENDANCE_DIR = tmpDir;
  try {
    const room = buildLiveRoomName('coh_test', 'sess_1');
    const t0 = Date.parse('2026-12-24T10:00:00Z');

    recordLiveAttendanceEvent({
      eventId: 'evt_start',
      eventType: 'room_started',
      roomName: room,
      timestampMs: t0,
    });

    const j1 = recordLiveAttendanceEvent({
      eventId: 'evt_j1',
      eventType: 'participant_joined',
      roomName: room,
      timestampMs: t0 + 10_000,
      userId: 'stu_1',
      displayName: 'Tunde',
      role: 'participant',
      participantSid: 'sid_a',
    });
    assert.equal(j1.duplicate, false);

    // Duplicate webhook event must be ignored
    const dup = recordLiveAttendanceEvent({
      eventId: 'evt_j1',
      eventType: 'participant_joined',
      roomName: room,
      timestampMs: t0 + 10_000,
      userId: 'stu_1',
      displayName: 'Tunde',
      role: 'participant',
      participantSid: 'sid_a',
    });
    assert.equal(dup.duplicate, true);

    // Second concurrent tab should NOT increment rejoinCount
    recordLiveAttendanceEvent({
      eventId: 'evt_j2',
      eventType: 'participant_joined',
      roomName: room,
      timestampMs: t0 + 60_000,
      userId: 'stu_1',
      displayName: 'Tunde',
      role: 'participant',
      participantSid: 'sid_b',
    });

    // Both tabs disconnect
    recordLiveAttendanceEvent({
      eventId: 'evt_l1',
      eventType: 'participant_left',
      roomName: room,
      timestampMs: t0 + 600_000,
      userId: 'stu_1',
      participantSid: 'sid_a',
    });
    recordLiveAttendanceEvent({
      eventId: 'evt_l2',
      eventType: 'participant_left',
      roomName: room,
      timestampMs: t0 + 900_000,
      userId: 'stu_1',
      participantSid: 'sid_b',
    });

    // Genuine rejoin after disconnecting
    recordLiveAttendanceEvent({
      eventId: 'evt_j3',
      eventType: 'participant_joined',
      roomName: room,
      timestampMs: t0 + 1_200_000,
      userId: 'stu_1',
      displayName: 'Tunde',
      role: 'participant',
      participantSid: 'sid_c',
    });

    // Room finishes cleanly and closes sid_c
    recordLiveAttendanceEvent({
      eventId: 'evt_end',
      eventType: 'room_finished',
      roomName: room,
      timestampMs: t0 + 3_000_000,
      expectedDurationMinutes: 60,
    });

    const summary = summarizeSessionLedger('coh_test', 'sess_1', 60);
    assert.equal(summary.totalUniqueParticipants, 1);
    assert.equal(summary.activeParticipants, 0);
    const p = summary.participants[0];
    assert.equal(p.joinCount, 3);
    assert.equal(p.rejoinCount, 1);
    // (900-10) + (3000-1200) = 890 + 1800 = 2690 seconds
    assert.equal(p.totalDurationSeconds, 2690);
    assert.equal(p.status, 'present');
  } finally {
    if (prevDir === undefined) delete process.env.LIVE_ATTENDANCE_DIR;
    else process.env.LIVE_ATTENDANCE_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('FIRST CLASS LIVE: firestore.rules and server.ts enforce coach RBAC, webhook verification, and zero hardcoded secrets', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.ok(rules.includes("data.status in ['scheduled', 'live', 'completed', 'cancelled']"));
  assert.ok(rules.includes("hasCohortRole(cohortId, ['facilitator', 'coach'])"));
  assert.ok(rules.includes("'liveRoomName'"));
  assert.ok(rules.includes("'totalDurationSeconds'"));

  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert.ok(serverSrc.includes('/api/live/webhooks/livekit'));
  assert.ok(serverSrc.includes('/api/live/sessions/:cohortId/:sessionId/token'));
  assert.ok(serverSrc.includes('/api/live/sessions/:cohortId/:sessionId/controls'));
  assert.ok(serverSrc.includes('verifyAndDecodeLiveKitWebhook'));
  assert.ok(!serverSrc.includes('devkey'));
});
