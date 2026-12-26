import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  detectAvatarImageType,
  isValidAvatarUserId,
  resolveConfinedAvatarPath,
} from '../server/avatarStore.ts';
import {
  academicProfileInputSchema,
  compareDiagnosticSnapshots,
} from '../src/domain/academicEngine.ts';
import type { AcademicDiagnostic } from '../src/types/domain.ts';

test('Profile Centre: avatar magic-byte validation accepts PNG/JPEG/WebP and rejects SVG/HTML/disguised files', () => {
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const webpHeader = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'latin1');
  const svgPayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const htmlPayload = Buffer.from('<html><body>not an image</body></html>');

  assert.deepEqual(detectAvatarImageType(pngHeader), { extension: '.png', mimeType: 'image/png' });
  assert.deepEqual(detectAvatarImageType(jpgHeader), { extension: '.jpg', mimeType: 'image/jpeg' });
  assert.deepEqual(detectAvatarImageType(webpHeader), { extension: '.webp', mimeType: 'image/webp' });
  assert.equal(detectAvatarImageType(svgPayload), null);
  assert.equal(detectAvatarImageType(htmlPayload), null);
  assert.equal(detectAvatarImageType(Buffer.alloc(4)), null);
});

test('Profile Centre: avatar userId validation and path confinement block traversal attempts', () => {
  assert.equal(isValidAvatarUserId('student_123-abc'), true);
  assert.equal(isValidAvatarUserId('../etc/passwd'), false);
  assert.equal(isValidAvatarUserId('user/../../secret'), false);
  assert.equal(isValidAvatarUserId(''), false);

  const safePath = resolveConfinedAvatarPath('avatar_user1.png');
  assert.equal(safePath.endsWith('avatar_user1.png'), true);
  const attempted = resolveConfinedAvatarPath('../../etc/passwd');
  assert.equal(attempted.includes('..'), false);
  assert.equal(attempted.endsWith('passwd'), true);
});

test('Profile Centre: compareDiagnosticSnapshots keeps original baseline intact and computes honest domain deltas', () => {
  const original: AcademicDiagnostic = {
    id: 'diag_orig',
    userId: 'u_1',
    instrumentVersion: 'v1',
    responses: {
      performance_readiness: 2,
      study_discipline: 3,
      consistency: 2,
      time_management: null,
      exam_preparation: 2,
      academic_confidence: 3,
      goal_alignment: 4,
    },
    learningPreference: 'reading',
    selfReportedStrengths: ['Note taking'],
    selfReportedChallenges: ['Consistency'],
    priorityGoalSummary: 'Build weekly routine',
    evidenceCoveragePct: 86,
    scoreStatus: 'NO_APPROVED_DIAGNOSTIC_SCORE',
    createdAt: new Date('2026-09-01T10:00:00.000Z'),
  };

  const latest: AcademicDiagnostic = {
    id: 'diag_new',
    userId: 'u_1',
    instrumentVersion: 'v1',
    responses: {
      performance_readiness: 4,
      study_discipline: 3,
      consistency: 5,
      time_management: 4,
      exam_preparation: 3,
      academic_confidence: 4,
      goal_alignment: 4,
    },
    learningPreference: 'practice',
    selfReportedStrengths: ['Consistency'],
    selfReportedChallenges: ['Exam timing'],
    priorityGoalSummary: 'Raise exam score',
    evidenceCoveragePct: 100,
    scoreStatus: 'NO_APPROVED_DIAGNOSTIC_SCORE',
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
  };

  const cmp = compareDiagnosticSnapshots([latest, original], 'diag_orig');
  assert.equal(cmp.original?.id, 'diag_orig');
  assert.equal(cmp.latest?.id, 'diag_new');
  assert.equal(cmp.hasMultipleSnapshots, true);

  const byKey = new Map(cmp.domains.map((d) => [d.key, d]));
  assert.equal(byKey.get('performance_readiness')?.delta, 2);
  assert.equal(byKey.get('consistency')?.delta, 3);
  assert.equal(byKey.get('study_discipline')?.delta, 0);
  // Missing original value MUST NOT be converted to zero!
  assert.equal(byKey.get('time_management')?.original, null);
  assert.equal(byKey.get('time_management')?.delta, null);
});

test('Profile Centre: academicProfileInputSchema accepts bounded academicChallenges and supportNeeds', () => {
  const parsed = academicProfileInputSchema.safeParse({
    institution: 'University of Lagos',
    department: 'Computer Science',
    level: '300 Level',
    programmeName: 'B.Sc. Computer Science',
    cgpaScale: 5,
    academicChallenges: ['Time management', 'Exam focus'],
    supportNeeds: ['Accountability', 'Study planning'],
    onboardingCompleted: true,
  });
  assert.equal(parsed.success, true);

  const tooMany = academicProfileInputSchema.safeParse({
    institution: 'University of Lagos',
    department: 'Computer Science',
    level: '300 Level',
    programmeName: 'B.Sc. Computer Science',
    cgpaScale: 5,
    supportNeeds: Array.from({ length: 11 }, (_, i) => `Need ${i}`),
    onboardingCompleted: true,
  });
  assert.equal(tooMany.success, false);
});

test('Profile Centre: firestore.rules enforce photo URL safety, immutable baseline ID, append-only history, and coach-only reads', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');

  // Owner updates allowed ONLY for safe identity/preference keys (email/role/status protected)
  assert.match(
    rules,
    /hasOnly\(\['displayName', 'phoneNumber', 'photoUrl', 'themePreference', 'completedTours', 'updatedAt'\]\)/,
  );
  // photoUrl restricted to relative avatar endpoint or https:// (blocks javascript:/data: XSS)
  assert.match(rules, /photoUrl\.matches\('\^\/api\/profile\/avatar\//);
  assert.match(rules, /photoUrl\.matches\('\^https:\/\/\.\*'\)/);

  // originalBaselineId protected once set on academicProfile
  assert.match(rules, /incoming\(\)\.originalBaselineId == existing\(\)\.originalBaselineId/);

  // goalHistory and diagnostics remain append-only
  assert.match(rules, /match \/goalHistory\/\{entryId\}[\s\S]*?allow update: if false;[\s\S]*?allow delete: if false;/);
  assert.match(rules, /match \/diagnostics\/\{diagnosticId\}[\s\S]*?allow update: if false;[\s\S]*?allow delete: if false;/);

  // Cohort members can list ONLY active coaches (never student roster PII, never write!)
  assert.match(
    rules,
    /isActiveCohortMember\(cohortId\) && existing\(\)\.roleInCohort == 'coach' && existing\(\)\.status == 'active'/,
  );
  assert.match(rules, /match \/memberships\/\{userId\}[\s\S]*?allow create: if isAdmin\(\)/);
});
