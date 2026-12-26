import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ALL_ADMIN_PERMISSIONS,
  DEFAULT_PERMISSION_GROUPS,
  adminGrantSchema,
  adminInviteSchema,
  accountStatusChangeSchema,
  canModifyAdminAccount,
  filterAdminTabsByPermissions,
  isActiveAdminRecord,
  isSuperAdminRole,
  permissionGroupSchema,
  resolveEffectivePermissions,
  systemConfigSchema,
} from '../src/domain/superAdminEngine.ts';
import { BOOTSTRAPPED_ADMIN_EMAIL, Role, type PermissionGroup } from '../src/types/domain.ts';

test('Super Admin Stage 1: role resolution distinguishes Super Admin, suspended admin, and verified email', () => {
  assert.equal(isSuperAdminRole(BOOTSTRAPPED_ADMIN_EMAIL, true, null), true);
  assert.equal(isSuperAdminRole(BOOTSTRAPPED_ADMIN_EMAIL, false, null), false);
  assert.equal(
    isSuperAdminRole('other@example.com', true, {
      uid: 'admin_1',
      email: 'other@example.com',
      role: Role.SUPER_ADMIN,
      status: 'active',
      grantedBy: 'boot',
    }),
    true,
  );
  assert.equal(
    isSuperAdminRole('other@example.com', true, {
      uid: 'admin_1',
      email: 'other@example.com',
      role: Role.SUPER_ADMIN,
      status: 'suspended',
      grantedBy: 'boot',
    }),
    false,
  );
  assert.equal(
    isActiveAdminRecord({
      uid: 'admin_legacy',
      email: 'legacy@example.com',
      role: Role.PROGRAMME_ADMIN,
      grantedBy: 'boot',
    }),
    true,
  );
  assert.equal(
    isActiveAdminRecord({
      uid: 'admin_revoked',
      email: 'revoked@example.com',
      role: Role.PROGRAMME_ADMIN,
      status: 'revoked',
      grantedBy: 'boot',
    }),
    false,
  );
});

test('Super Admin Stage 1: permission group resolution and tab filtering enforce least privilege', () => {
  const groups: PermissionGroup[] = DEFAULT_PERMISSION_GROUPS.map((g) => ({
    ...g,
    updatedBy: 'super_1',
  }));
  const contentPerms = resolveEffectivePermissions(['grp_content_admin'], [], groups);
  assert.deepEqual(contentPerms, ['assessments.manage', 'live_pods.manage', 'programmes.manage']);

  const mergedPerms = resolveEffectivePermissions(['grp_content_admin'], ['audit.view'], groups);
  assert.ok(mergedPerms.includes('audit.view'));
  assert.ok(!mergedPerms.includes('users.manage'));

  const tabs = [
    { id: 'programmes' },
    { id: 'cohorts' },
    { id: 'ops' },
    { id: 'audit' },
  ];
  assert.deepEqual(
    filterAdminTabsByPermissions(tabs, false, contentPerms).map((t) => t.id),
    ['programmes'],
  );
  assert.deepEqual(
    filterAdminTabsByPermissions(tabs, true, []).map((t) => t.id),
    ['programmes', 'cohorts', 'ops', 'audit'],
  );
  assert.equal(ALL_ADMIN_PERMISSIONS.length, 10);
});

test('Super Admin Stage 1: governance guard blocks self-action, bootstrapped demotion, and last Super Admin loss', () => {
  assert.equal(
    canModifyAdminAccount({
      actorUid: 'admin_2',
      actorIsSuperAdmin: false,
      targetUid: 'admin_3',
      targetEmail: 'target@example.com',
      targetCurrentRole: Role.PROGRAMME_ADMIN,
      targetCurrentStatus: 'active',
      nextRole: Role.SUPER_ADMIN,
      nextStatus: 'active',
      activeSuperAdminCount: 1,
    }).allowed,
    false,
  );

  assert.equal(
    canModifyAdminAccount({
      actorUid: 'sa_2',
      actorIsSuperAdmin: true,
      targetUid: 'sa_boot',
      targetEmail: BOOTSTRAPPED_ADMIN_EMAIL,
      targetCurrentRole: Role.SUPER_ADMIN,
      targetCurrentStatus: 'active',
      nextRole: Role.PROGRAMME_ADMIN,
      nextStatus: 'active',
      activeSuperAdminCount: 2,
    }).allowed,
    false,
  );

  assert.equal(
    canModifyAdminAccount({
      actorUid: 'sa_2',
      actorIsSuperAdmin: true,
      targetUid: 'sa_2',
      targetEmail: 'sa2@example.com',
      targetCurrentRole: Role.SUPER_ADMIN,
      targetCurrentStatus: 'active',
      nextRole: Role.SUPER_ADMIN,
      nextStatus: 'suspended',
      activeSuperAdminCount: 2,
    }).allowed,
    false,
  );

  assert.equal(
    canModifyAdminAccount({
      actorUid: 'sa_1',
      actorIsSuperAdmin: true,
      targetUid: 'sa_2',
      targetEmail: 'sa2@example.com',
      targetCurrentRole: Role.SUPER_ADMIN,
      targetCurrentStatus: 'active',
      nextRole: Role.PROGRAMME_ADMIN,
      nextStatus: 'active',
      activeSuperAdminCount: 1,
    }).allowed,
    false,
  );

  assert.equal(
    canModifyAdminAccount({
      actorUid: 'sa_1',
      actorIsSuperAdmin: true,
      targetUid: 'sa_2',
      targetEmail: 'sa2@example.com',
      targetCurrentRole: Role.SUPER_ADMIN,
      targetCurrentStatus: 'active',
      nextRole: Role.PROGRAMME_ADMIN,
      nextStatus: 'active',
      activeSuperAdminCount: 2,
    }).allowed,
    true,
  );
});

test('Super Admin Stage 1: Zod schemas block super_admin invites and require audit reasons', () => {
  assert.equal(
    adminInviteSchema.safeParse({
      email: 'newadmin@example.com',
      role: Role.SUPER_ADMIN,
      permissionGroupIds: ['grp_content_admin'],
      permissions: ['programmes.manage'],
      reason: 'Attempting invalid invite role.',
    }).success,
    false,
  );

  assert.equal(
    adminInviteSchema.safeParse({
      email: 'newadmin@example.com',
      role: Role.PROGRAMME_ADMIN,
      permissionGroupIds: ['grp_operations_admin'],
      permissions: ['programmes.manage', 'cohorts.manage'],
      reason: 'Approved programme administrator onboarding.',
    }).success,
    true,
  );

  assert.equal(
    accountStatusChangeSchema.safeParse({
      targetUid: 'user_123',
      status: 'suspended',
      reason: 'no',
    }).success,
    false,
  );

  assert.equal(
    permissionGroupSchema.safeParse({
      name: 'Curriculum Ops',
      description: 'Manage programme structures and assessments.',
      permissions: ['programmes.manage', 'assessments.manage'],
    }).success,
    true,
  );

  assert.equal(
    adminGrantSchema.safeParse({
      uid: 'user_123',
      email: 'ops@example.com',
      role: Role.PROGRAMME_ADMIN,
      status: 'active',
      permissionGroupIds: ['grp_operations_admin'],
      permissions: ['programmes.manage'],
      reason: 'Granting initial operations admin permissions.',
    }).success,
    true,
  );

  assert.equal(
    systemConfigSchema.safeParse({
      maintenanceMode: false,
      maintenanceMessage: '',
      allowPublicSignup: true,
      requireVerifiedEmail: true,
      notifications: {
        inAppEnabled: true,
        emailVerificationNote: 'Firebase Auth email verification active.',
        externalSmsDeferred: true,
        externalWhatsappDeferred: true,
      },
      reason: 'Initial baseline system configuration.',
    }).success,
    true,
  );
});

test('Super Admin Stage 1: firestore.rules, blueprint, and indexes enforce RBAC and governance invariants', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /function isSuperAdmin\(\)/);
  assert.match(rules, /function isActiveAdmin\(\)/);
  assert.match(rules, /function hasAdminPermission\(perm\)/);
  assert.match(rules, /function isActiveUser\(\)/);
  assert.match(rules, /match \/permissionGroups\/\{groupId\}/);
  assert.match(rules, /match \/adminInvites\/\{inviteId\}/);
  assert.match(rules, /match \/systemConfig\/\{configId\}/);
  assert.match(rules, /match \/platformMeta\/\{docId\}/);
  assert.match(rules, /data\.role in \['programme_admin', 'content_editor'\]/);
  assert.match(rules, /existsAfter\(\/databases\/\$\(database\)\/documents\/programmes\/\$\(programmeId\)\)/);

  const adminsStart = rules.indexOf('match /admins/{userId}');
  const adminsBlock = rules.slice(adminsStart, rules.indexOf('match /roleAssignments/{assignmentId}'));
  assert.match(adminsBlock, /allow delete:\s*if false;/);
  assert.match(adminsBlock, /userId != request\.auth\.uid/);
  assert.match(adminsBlock, /existing\(\)\.email != 'starpress2001@gmail\.com'/);

  const bp = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8')) as {
    entities: Record<string, unknown>;
    firestore: Record<string, unknown>;
  };
  for (const entity of ['PermissionGroup', 'AdminInvite', 'SystemConfig', 'PlatformGovernanceMeta']) {
    assert.ok(bp.entities[entity], `Missing blueprint entity: ${entity}`);
  }
  for (const p of ['/permissionGroups/{groupId}', '/adminInvites/{inviteId}', '/systemConfig/{configId}', '/platformMeta/{docId}']) {
    assert.ok(bp.firestore[p], `Missing blueprint path: ${p}`);
  }

  const idx = JSON.parse(fs.readFileSync('firestore.indexes.json', 'utf8')) as {
    indexes: unknown[];
  };
  assert.equal(idx.indexes.length, 28);
});

test('Super Admin Stage 2: server routes, re-auth helper, and service layer enforce security invariants', () => {
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert.match(serverSrc, /function getSuperAdminEmails\(\)/);
  assert.match(serverSrc, /process\.env\.SUPER_ADMIN_EMAILS/);
  assert.match(serverSrc, /app\.get\('\/api\/super-admin\/integration-status'/);
  assert.match(serverSrc, /verifySuperAdminRequest\(req, res\)/);
  assert.doesNotMatch(
    serverSrc.slice(serverSrc.indexOf('/api/super-admin/integration-status')),
    /GEMINI_API_KEY\s*[,}]/,
  );

  const firebaseSrc = fs.readFileSync('src/lib/firebase.ts', 'utf8');
  assert.match(firebaseSrc, /export async function reauthenticateCurrentUser/);
  assert.match(firebaseSrc, /reauthenticateWithPopup/);
  assert.match(firebaseSrc, /reauthenticateWithCredential/);

  const serviceSrc = fs.readFileSync('src/services/superAdminService.ts', 'utf8');
  assert.match(serviceSrc, /getCountFromServer/);
  assert.match(serviceSrc, /runTransaction/);
  assert.doesNotMatch(serviceSrc, /\bdeleteDoc\b/);

  const fsServiceSrc = fs.readFileSync('src/services/firestoreService.ts', 'utf8');
  assert.match(fsServiceSrc, /isSuperAdmin:/);
  assert.match(fsServiceSrc, /isSuspended:/);
});

test('Super Admin Stage 3: App shell, AdminStudio, and Control Centre enforce UI governance gates', () => {
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /if \(isSuspended\)/);
  assert.match(appSrc, /<SuperAdminConsole actor=\{profile\} \/>/);
  assert.match(appSrc, /maintenanceNotice\?\.active && !isSuperAdmin/);
  assert.match(appSrc, /isSuperAdmin=\{isSuperAdmin\}/);
  assert.match(appSrc, /permissions=\{adminPermissions\}/);

  const adminSrc = fs.readFileSync('src/components/admin/AdminStudio.tsx', 'utf8');
  assert.match(adminSrc, /filterAdminTabsByPermissions\(ADMIN_TABS, isSuperAdmin, permissions\)/);
  assert.match(adminSrc, /canViewAudit = isSuperAdmin \|\| permissions\.includes\('audit\.view'\)/);

  const modalSrc = fs.readFileSync('src/components/common/SensitiveActionModal.tsx', 'utf8');
  assert.match(modalSrc, /reauthenticateCurrentUser/);

  const consoleSrc = fs.readFileSync('src/components/superadmin/SuperAdminConsole.tsx', 'utf8');
  for (const id of ['overview', 'users', 'admins', 'permissions', 'oversight', 'config', 'audit', 'maintenance']) {
    assert.match(consoleSrc, new RegExp(`id:\\s*'${id}'`));
  }
});
