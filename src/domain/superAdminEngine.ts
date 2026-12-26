import { z } from 'zod';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  Role,
  type AdminAccountStatus,
  type AdminPermission,
  type AdminRecord,
  type PermissionGroup,
} from '../types/domain.ts';

export const ALL_ADMIN_PERMISSIONS: AdminPermission[] = [
  'programmes.manage',
  'cohorts.manage',
  'assessments.manage',
  'live_pods.manage',
  'intelligence.manage',
  'ecosystem.manage',
  'metrics.manage',
  'ops.view',
  'audit.view',
  'users.manage',
];

export interface AdminPermissionDescriptor {
  id: AdminPermission;
  label: string;
  description: string;
  sensitivity: 'standard' | 'elevated';
  adminTabId?: string;
}

export const ADMIN_PERMISSION_CATALOG: AdminPermissionDescriptor[] = [
  {
    id: 'programmes.manage',
    label: 'Programmes & Curriculum',
    description: 'Create and edit programme templates, versions, weeks, and content blocks.',
    sensitivity: 'standard',
    adminTabId: 'programmes',
  },
  {
    id: 'cohorts.manage',
    label: 'Cohorts & Enrolments',
    description: 'Create cohorts, manage memberships, and release weekly schedules.',
    sensitivity: 'standard',
    adminTabId: 'cohorts',
  },
  {
    id: 'assessments.manage',
    label: 'Activities & Assessment',
    description: 'Manage activities, rubrics, and assessment workflows.',
    sensitivity: 'standard',
    adminTabId: 'assessments',
  },
  {
    id: 'live_pods.manage',
    label: 'LIVE & Study Pods',
    description: 'Manage LIVE sessions, polls, Q&A moderation, and Study Pods.',
    sensitivity: 'standard',
    adminTabId: 'live_pods',
  },
  {
    id: 'intelligence.manage',
    label: 'Academic Intelligence Ops',
    description: 'Configure intervention rules and run automated cohort evaluations.',
    sensitivity: 'elevated',
    adminTabId: 'intelligence',
  },
  {
    id: 'ecosystem.manage',
    label: 'Ecosystem & Graduation',
    description: 'Manage opportunities, notifications, graduation criteria, certificates, and alumni events.',
    sensitivity: 'elevated',
    adminTabId: 'ecosystem',
  },
  {
    id: 'metrics.manage',
    label: 'Metric Registry',
    description: 'Review and govern academic metric definitions (no unapproved composite scores).',
    sensitivity: 'elevated',
    adminTabId: 'metrics',
  },
  {
    id: 'ops.view',
    label: 'Platform Ops (Read-Only)',
    description: 'View runtime telemetry and export read-only governance snapshots.',
    sensitivity: 'elevated',
    adminTabId: 'ops',
  },
  {
    id: 'audit.view',
    label: 'Audit Trail (Read-Only)',
    description: 'Inspect immutable operational audit logs.',
    sensitivity: 'elevated',
    adminTabId: 'audit',
  },
  {
    id: 'users.manage',
    label: 'Non-Admin User Access',
    description: 'Activate or suspend student and Academic Coach accounts (never admins or Super Admins).',
    sensitivity: 'elevated',
  },
];

export const DEFAULT_PERMISSION_GROUPS: Array<
  Pick<PermissionGroup, 'id' | 'name' | 'description' | 'permissions' | 'isSystemDefault'>
> = [
  {
    id: 'grp_operations_admin',
    name: 'Operations Administrator',
    description: 'Day-to-day management of programmes, cohorts, assessments, LIVE, Study Pods, intelligence, and ecosystem.',
    permissions: [
      'programmes.manage',
      'cohorts.manage',
      'assessments.manage',
      'live_pods.manage',
      'intelligence.manage',
      'ecosystem.manage',
      'audit.view',
    ],
    isSystemDefault: true,
  },
  {
    id: 'grp_content_admin',
    name: 'Content Administrator',
    description: 'Curriculum authoring, activities, and LIVE/Study Pod content without sensitive user or ops controls.',
    permissions: ['programmes.manage', 'assessments.manage', 'live_pods.manage'],
    isSystemDefault: true,
  },
  {
    id: 'grp_support_oversight',
    name: 'Support & Oversight Administrator',
    description: 'Non-admin account activation/suspension, operational telemetry, and audit trail review.',
    permissions: ['users.manage', 'ops.view', 'audit.view', 'metrics.manage'],
    isSystemDefault: true,
  },
];

export const NON_ADMIN_ROLES: Role[] = [
  Role.STUDENT,
  Role.ACADEMIC_COACH,
  Role.ACADEMIC_FACILITATOR,
  Role.TUTOR,
  Role.ASSESSOR,
  Role.STUDY_POD_LEADER,
];

export const ADMIN_TAB_PERMISSION_MAP: Record<string, AdminPermission> = {
  programmes: 'programmes.manage',
  cohorts: 'cohorts.manage',
  assessments: 'assessments.manage',
  live_pods: 'live_pods.manage',
  intelligence: 'intelligence.manage',
  ecosystem: 'ecosystem.manage',
  metrics: 'metrics.manage',
  ops: 'ops.view',
  audit: 'audit.view',
};

export function isActiveAdminRecord(record: AdminRecord | null | undefined): boolean {
  if (!record) return false;
  return !record.status || record.status === 'active';
}

export function isSuperAdminRole(
  email: string | null | undefined,
  emailVerified: boolean,
  adminRecord: AdminRecord | null | undefined,
): boolean {
  if (!emailVerified) return false;
  if (email && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  return Boolean(
    adminRecord &&
      adminRecord.role === Role.SUPER_ADMIN &&
      isActiveAdminRecord(adminRecord),
  );
}

export function resolveEffectivePermissions(
  permissionGroupIds: string[],
  directPermissions: AdminPermission[],
  groups: PermissionGroup[],
): AdminPermission[] {
  const validSet = new Set<AdminPermission>(ALL_ADMIN_PERMISSIONS);
  const resolved = new Set<AdminPermission>();

  for (const gid of permissionGroupIds) {
    const group = groups.find((g) => g.id === gid);
    if (!group) continue;
    for (const perm of group.permissions) {
      if (validSet.has(perm)) resolved.add(perm);
    }
  }
  for (const perm of directPermissions) {
    if (validSet.has(perm)) resolved.add(perm);
  }
  return Array.from(resolved).sort();
}

export function hasAdminCapability(params: {
  isSuperAdmin: boolean;
  permissions: readonly AdminPermission[];
  required: AdminPermission;
}): boolean {
  if (params.isSuperAdmin) return true;
  return params.permissions.includes(params.required);
}

export function filterAdminTabsByPermissions<T extends { id: string }>(
  tabs: T[],
  isSuperAdmin: boolean,
  permissions: readonly AdminPermission[],
): T[] {
  if (isSuperAdmin) return tabs;
  return tabs.filter((tab) => {
    const required = ADMIN_TAB_PERMISSION_MAP[tab.id];
    if (!required) return false;
    return permissions.includes(required);
  });
}

export function canModifyAdminAccount(params: {
  actorUid: string;
  actorIsSuperAdmin: boolean;
  targetUid: string;
  targetEmail: string;
  targetCurrentRole: Role;
  targetCurrentStatus: AdminAccountStatus;
  nextRole: Role;
  nextStatus: AdminAccountStatus;
  activeSuperAdminCount: number;
}): { allowed: boolean; reason?: string } {
  if (!params.actorIsSuperAdmin) {
    return {
      allowed: false,
      reason: 'Only an active Super Admin can manage administrator roles or privileges.',
    };
  }
  if (
    params.targetEmail.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase() &&
    (params.nextRole !== Role.SUPER_ADMIN || params.nextStatus !== 'active')
  ) {
    return {
      allowed: false,
      reason: 'The bootstrapped Super Admin account cannot be demoted, suspended, or revoked.',
    };
  }
  if (
    params.actorUid === params.targetUid &&
    (params.nextRole !== params.targetCurrentRole || params.nextStatus !== params.targetCurrentStatus)
  ) {
    return {
      allowed: false,
      reason: 'You cannot change your own role or suspend/revoke your own Super Admin access.',
    };
  }
  const targetWasActiveSuperAdmin =
    params.targetCurrentRole === Role.SUPER_ADMIN && params.targetCurrentStatus === 'active';
  const targetRemainsActiveSuperAdmin =
    params.nextRole === Role.SUPER_ADMIN && params.nextStatus === 'active';

  if (targetWasActiveSuperAdmin && !targetRemainsActiveSuperAdmin && params.activeSuperAdminCount <= 1) {
    return {
      allowed: false,
      reason: 'At least one active Super Admin must remain on the platform.',
    };
  }
  return { allowed: true };
}

export const auditReasonSchema = z
  .string()
  .trim()
  .min(5, 'Provide a brief reason (at least 5 characters) for the audit trail.')
  .max(400, 'Audit reason must be 400 characters or fewer.');

export const adminPermissionEnum = z.enum([
  'programmes.manage',
  'cohorts.manage',
  'assessments.manage',
  'live_pods.manage',
  'intelligence.manage',
  'ecosystem.manage',
  'metrics.manage',
  'ops.view',
  'audit.view',
  'users.manage',
]);

export const permissionGroupSchema = z.object({
  name: z.string().trim().min(3, 'Group name must be at least 3 characters.').max(80),
  description: z.string().trim().min(5, 'Provide a concise group description.').max(300),
  permissions: z.array(adminPermissionEnum).min(1, 'Select at least one permission.').max(20),
});

export const adminInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  role: z.enum([Role.PROGRAMME_ADMIN, Role.CONTENT_EDITOR]),
  permissionGroupIds: z.array(z.string().trim().min(1).max(128)).max(10),
  permissions: z.array(adminPermissionEnum).min(1, 'Assign at least one permission.').max(20),
  notes: z.string().trim().max(300).optional(),
  reason: auditReasonSchema,
});

export const adminGrantSchema = z.object({
  uid: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  email: z.string().trim().toLowerCase().email().max(254),
  role: z.enum([Role.SUPER_ADMIN, Role.PROGRAMME_ADMIN, Role.CONTENT_EDITOR]),
  status: z.enum(['active', 'suspended', 'revoked']),
  permissionGroupIds: z.array(z.string().trim().min(1).max(128)).max(10),
  permissions: z.array(adminPermissionEnum).max(20),
  notes: z.string().trim().max(300).optional(),
  reason: auditReasonSchema,
});

export const accountStatusChangeSchema = z.object({
  targetUid: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  status: z.enum(['active', 'inactive', 'suspended']),
  reason: auditReasonSchema,
});

export const systemConfigSchema = z.object({
  maintenanceMode: z.boolean(),
  maintenanceMessage: z.string().trim().max(400),
  allowPublicSignup: z.boolean(),
  requireVerifiedEmail: z.boolean(),
  notifications: z.object({
    inAppEnabled: z.boolean(),
    emailVerificationNote: z.string().trim().max(300),
    externalSmsDeferred: z.boolean(),
    externalWhatsappDeferred: z.boolean(),
  }),
  reason: auditReasonSchema,
});
