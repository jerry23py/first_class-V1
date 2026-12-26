import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  buildCertificateId,
  buildPlaybackProgressId,
  buildResumedMediaUrl,
  canIssueCertificate,
  computePaginationMeta,
  formatTimestamp,
  generateCertificatePdfBytes,
  isPlaybackCompleted,
  parseTimestampInput,
  resolveMasteryFromPlayback,
  sanitizePageSize,
  shouldOfferResume,
  toCertificateVerificationResult,
} from '../src/domain/phaseDEngine.ts';
import { resolveMediaAsset } from '../src/lib/storageAdapter.ts';
import {
  MasteryStatus,
  type GraduationCriteria,
  type GraduationRecord,
} from '../src/types/domain.ts';

test('Phase D pagination metadata handles empty sets, clamping, and page sizes', () => {
  const empty = computePaginationMeta({ totalRecords: 0, page: 3, pageSize: 10 });
  assert.equal(empty.page, 1);
  assert.equal(empty.totalPages, 1);
  assert.equal(empty.rangeStart, 0);
  assert.equal(empty.rangeEnd, 0);
  assert.equal(empty.hasPrev, false);
  assert.equal(empty.hasNext, false);

  const mid = computePaginationMeta({ totalRecords: 45, page: 2, pageSize: 20 });
  assert.equal(mid.totalPages, 3);
  assert.equal(mid.rangeStart, 21);
  assert.equal(mid.rangeEnd, 40);
  assert.equal(mid.hasPrev, true);
  assert.equal(mid.hasNext, true);

  const clamped = computePaginationMeta({ totalRecords: 12, page: 99, pageSize: 10 });
  assert.equal(clamped.page, 2);
  assert.equal(clamped.rangeStart, 11);
  assert.equal(clamped.rangeEnd, 12);
  assert.equal(clamped.hasNext, false);

  assert.equal(sanitizePageSize(999), 50);
  assert.equal(sanitizePageSize(0), 10);
});

const baseCriteria: GraduationCriteria = {
  id: 'crit_1',
  programmeId: 'prog_1',
  title: 'Cohort Graduation Criteria',
  minRequiredBlocksCount: 5,
  minSubmittedAssignmentsCount: 2,
  minDemonstratedMasteryCount: 2,
  minAttendancePresentCount: 3,
  certificateEnabled: true,
  status: 'active',
  createdBy: 'admin_1',
  updatedBy: 'admin_1',
};

const baseGradRecord: GraduationRecord = {
  id: 'grad_1',
  userId: 'student_1',
  studentName: 'Ada Lovelace',
  cohortId: 'coh_2027_alpha',
  programmeId: 'prog_1',
  criteriaId: 'crit_1',
  status: 'graduated',
  observedBlocksCount: 5,
  observedAssignmentsCount: 2,
  observedMasteryCount: 2,
  observedAttendanceCount: 3,
  alumniAccessEnabled: true,
  certificateIssued: false,
  reviewedBy: 'admin_1',
};

test('Phase D certificate gate blocks ineligible records and deduplicates IDs', () => {
  const ok = canIssueCertificate({ criteria: baseCriteria, graduationRecord: baseGradRecord });
  assert.equal(ok.eligible, true);
  assert.deepEqual(ok.reasons, []);

  // Disabled flag blocks issuance
  const disabledFlag = canIssueCertificate({
    criteria: { ...baseCriteria, certificateEnabled: false },
    graduationRecord: baseGradRecord,
  });
  assert.equal(disabledFlag.eligible, false);
  assert.ok(disabledFlag.reasons.some((r) => r.toLowerCase().includes('not enabled')));

  // Video/blocks alone without mastery or human approval must block issuance
  const blocksOnly = canIssueCertificate({
    criteria: baseCriteria,
    graduationRecord: {
      ...baseGradRecord,
      status: 'in_progress',
      observedBlocksCount: 20,
      observedAssignmentsCount: 0,
      observedMasteryCount: 0,
      observedAttendanceCount: 0,
    },
  });
  assert.equal(blocksOnly.eligible, false);
  assert.ok(blocksOnly.reasons.length >= 2);

  // Deterministic unique ID prevents duplicates for same cohort + student + criteria
  const idA = buildCertificateId({ cohortId: 'coh_2027_alpha', userId: 'student_1', criteriaId: 'crit_1' });
  const idB = buildCertificateId({ cohortId: 'coh_2027_alpha', userId: 'student_1', criteriaId: 'crit_1' });
  const idC = buildCertificateId({ cohortId: 'coh_2027_alpha', userId: 'student_2', criteriaId: 'crit_1' });
  assert.equal(idA, idB);
  assert.notEqual(idA, idC);
  assert.match(idA, /^[a-zA-Z0-9_-]{4,128}$/);
});

test('Phase D certificate PDF generation produces valid binary PDF bytes and non-PII proof', async () => {
  const certId = buildCertificateId({
    cohortId: baseGradRecord.cohortId,
    userId: baseGradRecord.userId,
    criteriaId: baseCriteria.id,
  });

  const proof = toCertificateVerificationResult({
    certificateId: certId,
    studentName: 'Ada Lovelace',
    programmeTitle: 'Academic Transformation Programme',
    cohortName: 'Cohort 2027 Alpha',
    certificateTitle: 'Certificate of Programme Completion',
    issuedDate: '2026-12-20',
    status: 'valid',
  });
  assert.equal('userId' in proof, false);
  assert.equal('email' in proof, false);
  assert.equal(proof.certificateId, certId);

  const bytes = await generateCertificatePdfBytes(proof);
  assert.ok(bytes instanceof Uint8Array);
  assert.ok(bytes.length > 500, `Expected substantial PDF bytes, got ${bytes.length}`);
  const header = new TextDecoder().decode(bytes.slice(0, 5));
  assert.equal(header, '%PDF-');
});

test('Phase D video playback resume handles thresholds, completion, URLs, and mastery separation', () => {
  assert.equal(shouldOfferResume({ positionSeconds: 2, durationSeconds: 100 }), false);
  assert.equal(shouldOfferResume({ positionSeconds: 45, durationSeconds: 100 }), true);
  assert.equal(shouldOfferResume({ positionSeconds: 92, durationSeconds: 100 }), false);
  assert.equal(isPlaybackCompleted({ positionSeconds: 90, durationSeconds: 100 }), true);
  assert.equal(shouldOfferResume({ positionSeconds: 30, durationSeconds: 100, completed: true }), false);

  assert.equal(formatTimestamp(65), '01:05');
  assert.equal(formatTimestamp(3661), '1:01:01');
  assert.equal(parseTimestampInput('04:30'), 270);
  assert.equal(parseTimestampInput('1:02:03'), 3723);
  assert.equal(parseTimestampInput('125'), 125);
  assert.equal(parseTimestampInput('04:99'), null);

  assert.equal(
    buildResumedMediaUrl('https://www.youtube-nocookie.com/embed/abcdefghijk', 120, 'youtube'),
    'https://www.youtube-nocookie.com/embed/abcdefghijk?start=120',
  );
  assert.equal(
    buildResumedMediaUrl('https://player.vimeo.com/video/12345678', 75, 'vimeo'),
    'https://player.vimeo.com/video/12345678#t=75s',
  );
  assert.equal(
    buildResumedMediaUrl('https://example.org/lesson.mp4', 90, 'direct_video'),
    'https://example.org/lesson.mp4#t=90',
  );

  const direct = resolveMediaAsset('https://cdn.example.org/week1/intro.mp4', 'video');
  assert.equal(direct.isDirectVideo, true);
  assert.equal(direct.videoKind, 'direct_video');

  const yt = resolveMediaAsset('https://youtu.be/dQw4w9WgXcQ', 'video');
  assert.equal(yt.isDirectVideo, false);
  assert.equal(yt.videoKind, 'youtube');

  const pb1 = buildPlaybackProgressId({ cohortId: 'c1', weekId: 'w1', blockId: 'b1' });
  const pb2 = buildPlaybackProgressId({ cohortId: 'c2', weekId: 'w1', blockId: 'b1' });
  assert.notEqual(pb1, pb2);

  // Playback progress NEVER grants mastery
  assert.equal(resolveMasteryFromPlayback(), MasteryStatus.NOT_ASSESSED);
});

test('Phase D Firestore rules enforce immutable certificates and owner-isolated playbackProgress', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  assert.match(rules, /match \/playbackProgress\/\{progressId\}/);
  assert.match(rules, /isValidPlaybackProgress\(incoming\(\), userId\)/);
  assert.match(rules, /match \/certificates\/\{certificateId\}/);
  assert.match(rules, /!exists\(\/databases\/\$\(database\)\/documents\/certificates\/\$\(certificateId\)\)/);
  assert.match(rules, /incoming\(\)\.status == 'valid'/);
  assert.match(rules, /isValidCertificateRecord\(incoming\(\), certificateId\)/);
});
