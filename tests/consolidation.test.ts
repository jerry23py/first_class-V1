import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { verifyAdminAccess, verifySuperAdminAccess } from '../server/authMiddleware.ts';
import { classifyLegacyWeeklySelfReportRisk } from '../server/tallyWebhookService.ts';
import {
  classifyLegacyWeeklyReportRisk,
  computeAcademicRisk,
} from '../src/domain/academicEngine.ts';

test('Consolidation: server/authMiddleware unifies allowlist and active admins/{uid} checks', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const baseToken = {
      uid: 'u_test_1',
      email: 'admin@example.com',
      emailVerified: true,
      iat: 0,
      exp: 9999999999,
      aud: 'test',
      iss: 'test',
    };

    // Allowlisted verified email passes Super Admin check without Firestore call
    globalThis.fetch = async () => {
      throw new Error('should not fetch for verified allowlist');
    };
    const allowRes = await verifySuperAdminAccess({
      verified: { ...baseToken, email: 'super@example.com' },
      bearerToken: 'tok',
      projectId: 'p',
      databaseId: 'd',
      superAdminEmails: new Set(['super@example.com']),
    });
    assert.equal(allowRes.allowed, true);
    assert.equal(allowRes.isSuperAdmin, true);

    // Active admins/{uid} with role super_admin passes Super Admin check
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          fields: {
            role: { stringValue: 'super_admin' },
            status: { stringValue: 'active' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    const activeSuper = await verifySuperAdminAccess({
      verified: baseToken,
      bearerToken: 'tok',
      projectId: 'p',
      databaseId: 'd',
      superAdminEmails: new Set(),
    });
    assert.equal(activeSuper.allowed, true);
    assert.equal(activeSuper.isSuperAdmin, true);

    // Regular active admin is allowed for admin routes, denied for Super Admin routes
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          fields: {
            role: { stringValue: 'admin' },
            status: { stringValue: 'active' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    const regularAsAdmin = await verifyAdminAccess({
      verified: baseToken,
      bearerToken: 'tok',
      projectId: 'p',
      databaseId: 'd',
      superAdminEmails: new Set(),
    });
    assert.equal(regularAsAdmin.allowed, true);
    assert.equal(regularAsAdmin.isSuperAdmin, false);

    const regularAsSuper = await verifySuperAdminAccess({
      verified: baseToken,
      bearerToken: 'tok',
      projectId: 'p',
      databaseId: 'd',
      superAdminEmails: new Set(),
    });
    assert.equal(regularAsSuper.allowed, false);

    // Suspended admin fails closed
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          fields: {
            role: { stringValue: 'super_admin' },
            status: { stringValue: 'suspended' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    const suspended = await verifySuperAdminAccess({
      verified: baseToken,
      bearerToken: 'tok',
      projectId: 'p',
      databaseId: 'd',
      superAdminEmails: new Set(),
    });
    assert.equal(suspended.allowed, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Consolidation: legacy Tally risk classifier delegates to academicEngine and Academic Risk caps at 100', () => {
  for (const val of [null, undefined, 0, 2, 3, 4, 7, 8, 12]) {
    assert.equal(
      classifyLegacyWeeklySelfReportRisk(val),
      classifyLegacyWeeklyReportRisk(val).band,
    );
  }
  const extremeRisk = computeAcademicRisk({
    performancePct: 30,
    weeklyConsistencyPct: 20,
    verifiedMasteryPct: 25,
    weeklyReportRisk: 'danger',
  });
  assert.equal(extremeRisk.points, 100);
  assert.equal(extremeRisk.band, 'DANGER');
});

test('Consolidation: student navigation has zero duplicate view/subTab routes and single edit homes', () => {
  const ws = fs.readFileSync('src/components/student/StudentWorkspace.tsx', 'utf8');
  const navBlock = ws.slice(ws.indexOf('const NAV_GROUPS'), ws.indexOf('function weekStateBadgeTone'));
  const routeKeys = Array.from(
    navBlock.matchAll(/view:\s*'([^']+)'(?:,\s*subTab:\s*'([^']+)')?/g),
  ).map((m) => `${m[1]}::${m[2] ?? ''}`);
  assert.ok(routeKeys.length >= 9, 'Expected student sidebar destinations to be present');
  assert.equal(
    new Set(routeKeys).size,
    routeKeys.length,
    `Duplicate sidebar destinations detected: ${routeKeys.join(', ')}`,
  );

  const adminStudio = fs.readFileSync('src/components/admin/AdminStudio.tsx', 'utf8');
  assert.doesNotMatch(adminStudio, /id:\s*'ops'/);
  assert.doesNotMatch(adminStudio, /AdminOpsPanel/);

  const saSystem = fs.readFileSync('src/components/superadmin/SuperAdminSystemTab.tsx', 'utf8');
  assert.match(saSystem, /<AdminOpsPanel showGovernanceActions=\{false\} \/>/);

  const eco = fs.readFileSync('src/components/student/StudentEcosystemPanel.tsx', 'utf8');
  assert.doesNotMatch(eco, /saveMyNotificationPreferences/);

  const acad = fs.readFileSync('src/components/student/StudentAcademicPanel.tsx', 'utf8');
  assert.doesNotMatch(acad, /saveAcademicProfileAndGoal/);
});
