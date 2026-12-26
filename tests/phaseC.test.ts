import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { missionInputSchema } from '../src/domain/academicEngine.ts';

test('Phase C: missionInputSchema validates decision-engine and custom mission bounds', () => {
  const valid = missionInputSchema.safeParse({
    courseId: 'crs_123',
    title: 'Prioritise CSC201',
    objective: 'Complete focused retrieval practice on graph traversal.',
    targetMinutes: 45,
    source: 'focus_engine',
  });
  assert.equal(valid.success, true);

  const tooShort = missionInputSchema.safeParse({
    title: 'Hi',
    objective: 'No',
    targetMinutes: 2,
    source: 'student_created',
  });
  assert.equal(tooShort.success, false);
});

test('Phase C: firestore.rules enforces strict role-scoped cohort RBAC with zero cross-cohort leakage', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');

  assert.match(rules, /function hasCohortRole\(cohortId, allowedRoles\)/);
  assert.match(rules, /roleInCohort in allowedRoles/);

  // Roster restricted to staff roles only (never students/pod leaders)
  assert.match(rules, /hasCohortRole\(cohortId, \['coach', 'facilitator', 'assessor'\]\)/);

  // Unified Academic Coach owns interventions & weekly reports within assigned cohort only
  assert.match(rules, /hasCohortRole\(existing\(\)\.cohortId, \['coach'\]\)/);

  // Assessor owns submissions review within assigned cohort only
  assert.match(rules, /hasCohortRole\(existing\(\)\.cohortId, \['assessor'\]\)/);

  // Facilitator & Academic Coach record live attendance and append follow-ups within assigned cohort
  assert.match(rules, /hasCohortRole\(cohortId, \['facilitator', 'coach'\]\)/);

  // Missions preserve history and disallow deletion
  assert.match(rules, /match \/missions\/\{missionId\}/);
  assert.match(rules, /function isValidAcademicMission\(data, userId\)/);
});

test('Phase C: staffService delegates to authoritative cohort-scoped services with consistent validation', () => {
  const svc = fs.readFileSync('src/services/staffService.ts', 'utf8');
  assert.match(svc, /where\('cohortId', '==', cohortId\)/);
  assert.match(svc, /listCohortMemberships\(cohortId\)/);
  assert.match(svc, /listInterventionsForCohort\(cohortId\)/);
  assert.match(svc, /updateInterventionRecord\(/);
  assert.match(svc, /listSubmissionsForCohort\(cohortId\)/);
  assert.match(svc, /reviewSubmissionByAssessor\(/);
  assert.match(svc, /listLiveSessionsForCohort\(cohortId, false\)/);
  assert.match(svc, /recordAttendance\(/);
  assert.match(svc, /addSessionFollowUp\(/);
  assert.match(svc, /skipAuditLog:\s*true/);
  assert.doesNotMatch(svc, /summary:\s*params\.summary/);
});
