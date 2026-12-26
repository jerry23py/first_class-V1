import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  canPodLeaderAccessAcademicRecord,
  commitmentInputSchema,
  followUpInputSchema,
  getDefaultRecordingPolicy,
  isSafeMeetingLink,
  liveSessionInputSchema,
  resolveMasteryFromAttendance,
  resolveMasteryFromCommitment,
  studyPodInputSchema,
  summarizeAttendance,
  validateRecordingPolicy,
  type ConfidentialAcademicRecordKind,
} from '../src/domain/livePodsEngine.ts';
import { MasteryStatus, SessionType } from '../src/types/domain.ts';

test('AT-10: recording policies default to not_recorded for private sessions and require consent if recorded', () => {
  assert.equal(getDefaultRecordingPolicy(SessionType.STUDY_POD), 'not_recorded');
  assert.equal(getDefaultRecordingPolicy(SessionType.INDIVIDUAL_COACHING), 'not_recorded');
  assert.equal(getDefaultRecordingPolicy(SessionType.COHORT_SESSION), 'optional_with_consent');

  assert.equal(
    validateRecordingPolicy(SessionType.STUDY_POD, 'not_recorded', false).valid,
    true,
  );
  assert.equal(
    validateRecordingPolicy(SessionType.STUDY_POD, 'recorded_with_notice', false).valid,
    false,
  );
  assert.equal(
    validateRecordingPolicy(SessionType.INDIVIDUAL_COACHING, 'optional_with_consent', false).valid,
    false,
  );
  assert.equal(
    validateRecordingPolicy(SessionType.INDIVIDUAL_COACHING, 'optional_with_consent', true).valid,
    true,
  );
});

test('AT-10: live session validation enforces safe meeting URLs and attendance summaries disclose separation', () => {
  assert.equal(isSafeMeetingLink('https://meet.example.org/fc-w1'), true);
  assert.equal(isSafeMeetingLink('http://localhost:8080/room'), true);
  assert.equal(isSafeMeetingLink('javascript:alert(1)'), false);
  assert.equal(isSafeMeetingLink('data:text/html,<script>alert(1)</script>'), false);

  const validSession = liveSessionInputSchema.safeParse({
    weekId: 'wk_1_foundation',
    sessionType: SessionType.COHORT_SESSION,
    title: 'Week 1 Live Kickoff',
    facilitatorId: 'fac_001',
    facilitatorName: 'Dr. Ada Mensah',
    scheduledAt: '2027-01-15T16:00',
    durationMinutes: 60,
    meetingUrl: 'https://meet.example.org/fc-w1',
    recordingPolicy: 'optional_with_consent',
    recordingConsentRequired: true,
    isPublished: true,
  });
  assert.equal(validSession.success, true);

  const badUrlSession = liveSessionInputSchema.safeParse({
    weekId: 'wk_1_foundation',
    sessionType: SessionType.COHORT_SESSION,
    title: 'Bad Link Session',
    facilitatorId: 'fac_001',
    facilitatorName: 'Dr. Ada Mensah',
    scheduledAt: '2027-01-15T16:00',
    durationMinutes: 60,
    meetingUrl: 'javascript:evil()',
    recordingPolicy: 'not_recorded',
    recordingConsentRequired: true,
    isPublished: false,
  });
  assert.equal(badUrlSession.success, false);

  const summary = summarizeAttendance([
    { status: 'present' },
    { status: 'present' },
    { status: 'late' },
    { status: 'excused' },
  ]);
  assert.equal(summary.total, 4);
  assert.equal(summary.present, 2);
  assert.equal(summary.late, 1);
  assert.equal(summary.absent, 0);
  assert.equal(summary.excused, 1);
  assert.match(summary.disclosure, /never marks a competency as Demonstrated/i);
});

test('AT-09: attendance and Study Pod commitments never create Demonstrated mastery', () => {
  for (const status of ['present', 'late', 'absent', 'excused'] as const) {
    assert.equal(resolveMasteryFromAttendance(status), MasteryStatus.NOT_ASSESSED);
  }
  for (const status of ['open', 'in_progress', 'completed', 'blocked'] as const) {
    assert.equal(resolveMasteryFromCommitment(status), MasteryStatus.NOT_ASSESSED);
  }
});

test('AT-12: Study Pod leadership grants zero access to confidential academic records', () => {
  const confidentialKinds: ConfidentialAcademicRecordKind[] = [
    'submission',
    'quiz_attempt',
    'rubric_evaluation',
    'mastery_record',
    'user_profile_pii',
  ];
  for (const kind of confidentialKinds) {
    assert.equal(canPodLeaderAccessAcademicRecord(kind), false);
  }

  // Verify Firestore rules enforce scoped pod leader access
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /isPodLeader\(cohortId, podId\)\s*&& incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\['followUpNote', 'updatedAt'\]\)/);
  assert.match(rules, /!\('followUpNote' in incoming\(\)\)/);

  // Confirm isPodLeader is never referenced outside the Study Pods match block
  const lines = rules.split('\n');
  const podBlockStart = lines.findIndex((l) => l.includes('match /cohorts/{cohortId}/studyPods/{podId}'));
  const podLeaderDefStart = lines.findIndex((l) => l.includes('function isPodLeader'));
  const auditStart = lines.findIndex((l) => l.includes('match /auditLogs/{logId}'));
  assert.ok(podBlockStart > 0 && podLeaderDefStart > 0 && auditStart > podBlockStart);
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].includes('isPodLeader')) {
      const inDef = i >= podLeaderDefStart && i <= podLeaderDefStart + 4;
      const inPodBlock = i >= podBlockStart && i < auditStart;
      assert.ok(inDef || inPodBlock, `isPodLeader leaked outside Study Pods block at line ${i + 1}`);
    }
  }
});

test('Study Pod, commitment, and follow-up schemas validate bounds cleanly', () => {
  assert.equal(
    studyPodInputSchema.safeParse({
      name: 'Pod Meridian',
      leaderUserId: 'uid_leader_1',
      leaderDisplayName: 'Kofi Boateng',
      meetingSchedule: 'Thursdays 18:00 UTC',
    }).success,
    true,
  );
  assert.equal(
    studyPodInputSchema.safeParse({
      name: 'X',
      leaderUserId: 'uid_leader_1',
      leaderDisplayName: 'Kofi',
    }).success,
    false,
  );
  assert.equal(
    commitmentInputSchema.safeParse({
      weekId: 'wk_1_foundation',
      goalText: 'Finish retrieval practice block before Friday.',
      obstacleNote: 'Late lab shift',
      status: 'open',
    }).success,
    true,
  );
  assert.equal(followUpInputSchema.safeParse({ text: 'A' }).success, false);
  assert.equal(followUpInputSchema.safeParse({ text: 'Share Week 1 summary sheet.' }).success, true);
});
