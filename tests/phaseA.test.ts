import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  CANDIDATE_METRICS,
  COHORT_ROLE_LABELS,
  WEEKLY_SECTIONS,
} from '../src/types/domain.ts';

test('Phase A: Academic Coach role is unified and duplicate mentor role is removed', () => {
  assert.equal(COHORT_ROLE_LABELS.coach, 'Academic Coach');
  assert.deepEqual(Object.keys(COHORT_ROLE_LABELS).sort(), [
    'assessor',
    'coach',
    'facilitator',
    'student',
  ]);

  const domainSrc = fs.readFileSync('src/types/domain.ts', 'utf8');
  assert.doesNotMatch(domainSrc, /roleInCohort:[^;]*'mentor'/);

  const adminSrc = fs.readFileSync('src/components/admin/AdminStudio.tsx', 'utf8');
  assert.doesNotMatch(adminSrc, /value="mentor"/);
  assert.match(adminSrc, /<option value="coach">Academic Coach<\/option>/);

  const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(
    rulesSrc,
    /data\.roleInCohort in \['student', 'facilitator', 'coach', 'assessor'\]/,
  );
  assert.doesNotMatch(rulesSrc, /'mentor'/);

  const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8')) as {
    entities: {
      CohortMembership: {
        properties: {
          roleInCohort: { enum?: string[] };
        };
      };
    };
  };
  assert.deepEqual(blueprint.entities.CohortMembership.properties.roleInCohort.enum, [
    'student',
    'facilitator',
    'coach',
    'assessor',
  ]);
});

test('Phase A: firestore.rules isBoundedStringList validates both list endpoints', () => {
  const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(
    rulesSrc,
    /val\[0\] is string && val\[val\.size\(\) - 1\] is string/,
  );
});

test('Phase A: stale Phase 2-4 labels are removed from runtime copy and metric registry', () => {
  for (const section of WEEKLY_SECTIONS) {
    assert.doesNotMatch(section.description, /Phase [234]/);
  }
  for (const metric of CANDIDATE_METRICS) {
    assert.doesNotMatch(metric.formulaSummary || '', /Phase [234]/);
  }
  const firestoreSvc = fs.readFileSync('src/services/firestoreService.ts', 'utf8');
  assert.doesNotMatch(firestoreSvc, /\(Phase 2\)/);
});
