import { z } from 'zod';
import {
  Role,
  type GraduationCriteria,
  type NotificationCategory,
} from '../types/domain.ts';
import { isSafeHttpUrl, safeIdSchema } from './engine.ts';

export const opportunityInputSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(160),
  category: z.enum([
    'scholarship',
    'internship',
    'research',
    'graduate_school',
    'leadership',
    'fellowship',
    'career',
    'competition',
    'first_class_approved',
  ]),
  source: z.string().trim().min(2, 'Source organization is required.').max(160),
  eligibilitySummary: z
    .string()
    .trim()
    .min(5, 'Eligibility summary must be at least 5 characters.')
    .max(800),
  locationOrRemote: z.string().trim().min(2).max(160),
  deadline: z.string().trim().max(30).optional(),
  applicationUrl: z
    .string()
    .trim()
    .min(8)
    .max(500)
    .refine((val) => isSafeHttpUrl(val), 'Application URL must start with https:// or http://.'),
  verificationDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Verification date must be YYYY-MM-DD.'),
  matchingRationale: z.string().trim().max(600).optional(),
  status: z.enum(['draft', 'published', 'archived']),
});

export const NOTIFICATION_CATEGORY_VALUES = [
  'session',
  'assignment',
  'assessment_result',
  'study_reminder',
  'curriculum',
  'coach_message',
  'risk',
  'opportunity',
  'goal',
  'intervention',
  'milestone',
  'pod',
  'system',
] as const;

export const NOTIFICATION_ACTION_TARGETS = [
  'learning',
  'weekly_reports',
  'community',
  'live_pod',
  'intelligence',
  'ecosystem',
  'profile',
] as const;

export const notificationInputSchema = z.object({
  userId: safeIdSchema,
  cohortId: z.string().trim().max(128).optional(),
  category: z.enum(NOTIFICATION_CATEGORY_VALUES),
  title: z.string().trim().min(2).max(160),
  body: z.string().trim().min(2).max(600),
  actionLabel: z.string().trim().max(80).optional(),
  actionTarget: z.enum(NOTIFICATION_ACTION_TARGETS).optional(),
});

export const notificationPreferenceSchema = z.object({
  inAppEnabled: z.boolean(),
  quietHoursStart: z.string().trim().max(10).optional(),
  quietHoursEnd: z.string().trim().max(10).optional(),
  timezone: z.string().trim().min(2).max(80),
  mutedCategories: z.array(z.enum(NOTIFICATION_CATEGORY_VALUES)).max(20),
});

export const subscriptionPlanInputSchema = z.object({
  code: safeIdSchema,
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(3).max(500),
  billingCycle: z.enum(['unconfigured', 'monthly', 'quarterly', 'annual', 'one_time']),
  priceLabel: z.string().trim().max(64).optional(),
  currency: z.string().trim().max(16).optional(),
  entitlements: z.array(z.string().trim().min(1).max(140)).max(20),
  status: z.enum(['draft', 'active', 'archived']),
});

export const subscriptionRecordInputSchema = z.object({
  userId: safeIdSchema,
  studentName: z.string().trim().min(1).max(120),
  planId: safeIdSchema,
  planName: z.string().trim().min(2).max(120),
  cohortId: z.string().trim().max(128).optional(),
  status: z.enum(['pending_provider', 'active', 'expired', 'cancelled']),
  paymentStatus: z.enum(['not_configured', 'pending', 'manual_grant', 'paid', 'refunded']),
  notes: z.string().trim().max(500).optional(),
});

export const graduationCriteriaInputSchema = z.object({
  programmeId: safeIdSchema,
  title: z.string().trim().min(3).max(140),
  minRequiredBlocksCount: z.number().int().min(0).max(500),
  minSubmittedAssignmentsCount: z.number().int().min(0).max(200),
  minDemonstratedMasteryCount: z.number().int().min(0).max(200),
  minAttendancePresentCount: z.number().int().min(0).max(200),
  alumniAccessSummary: z.string().trim().max(500).optional(),
  certificateEnabled: z.boolean(),
  status: z.enum(['draft', 'active', 'archived']),
});

/**
 * Spec §8.3: Deterministic deduplication key so identical alerts are not duplicated.
 */
export function buildNotificationDedupKey(params: {
  userId: string;
  category: NotificationCategory;
  title: string;
  dateBucket?: string;
}): string {
  const bucket = params.dateBucket ?? new Date().toISOString().slice(0, 10);
  const slug = params.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60);
  return `${params.category}_${params.userId.slice(0, 24)}_${bucket}_${slug || 'notice'}`.slice(0, 160);
}

/**
 * Spec §8.2: Evaluate graduation readiness strictly against configured criteria and real evidence counts.
 * Never auto-graduates a student; the highest automated state is 'eligible_for_review'.
 */
export function evaluateGraduationReadiness(params: {
  criteria: Pick<
    GraduationCriteria,
    | 'minRequiredBlocksCount'
    | 'minSubmittedAssignmentsCount'
    | 'minDemonstratedMasteryCount'
    | 'minAttendancePresentCount'
  >;
  observedBlocksCount: number;
  observedAssignmentsCount: number;
  observedMasteryCount: number;
  observedAttendanceCount: number;
}): {
  recommendedStatus: 'in_progress' | 'eligible_for_review';
  allCriteriaMet: boolean;
  gaps: string[];
} {
  const gaps: string[] = [];
  if (params.observedBlocksCount < params.criteria.minRequiredBlocksCount) {
    gaps.push(
      `Content completion: ${params.observedBlocksCount}/${params.criteria.minRequiredBlocksCount} required items.`,
    );
  }
  if (params.observedAssignmentsCount < params.criteria.minSubmittedAssignmentsCount) {
    gaps.push(
      `Submitted assignments: ${params.observedAssignmentsCount}/${params.criteria.minSubmittedAssignmentsCount} required.`,
    );
  }
  if (params.observedMasteryCount < params.criteria.minDemonstratedMasteryCount) {
    gaps.push(
      `Demonstrated mastery: ${params.observedMasteryCount}/${params.criteria.minDemonstratedMasteryCount} competencies.`,
    );
  }
  if (params.observedAttendanceCount < params.criteria.minAttendancePresentCount) {
    gaps.push(
      `Live attendance (present/late): ${params.observedAttendanceCount}/${params.criteria.minAttendancePresentCount} sessions.`,
    );
  }

  const allCriteriaMet = gaps.length === 0;
  return {
    recommendedStatus: allCriteriaMet ? 'eligible_for_review' : 'in_progress',
    allCriteriaMet,
    gaps,
  };
}

/**
 * Spec §8.4: Never fabricate prices or imply live payment provider processing.
 */
export function formatPlanPriceLabel(priceLabel?: string, currency?: string): string {
  const clean = priceLabel?.trim();
  if (!clean) return 'Price not yet configured';
  return currency?.trim() ? `${currency.trim()} ${clean}` : clean;
}

/**
 * Grounded cohort & pod analytics summary strictly derived from real counts.
 */
export function computeCohortAnalyticsSummary(params: {
  memberCount: number;
  studentCount: number;
  deliveredWeeksCount: number;
  releasedWeeksCount: number;
  liveSessionsCount: number;
  studyPodsCount: number;
  submissionsCount: number;
  openInterventionsCount: number;
  graduatedCount: number;
}) {
  return {
    memberCount: params.memberCount,
    studentCount: params.studentCount,
    deliveredWeeksCount: params.deliveredWeeksCount,
    releasedWeeksCount: params.releasedWeeksCount,
    liveSessionsCount: params.liveSessionsCount,
    studyPodsCount: params.studyPodsCount,
    submissionsCount: params.submissionsCount,
    openInterventionsCount: params.openInterventionsCount,
    graduatedCount: params.graduatedCount,
    avgCohortScoreLabel: 'Not yet available',
    firstClassProbabilityLabel: 'Not yet available',
    disclosure:
      'Operational counts only. Composite scores, trends, and probabilities remain unavailable until formulas are approved.',
  };
}

export interface StaffRoleScope {
  role: Role;
  title: string;
  permittedScope: string;
  explicitlyRestricted: string;
}

/**
 * Spec §7.3 & §9: Explicit role-scoped responsibility matrix for non-admin staff dashboards.
 */
export const STAFF_ROLE_SCOPES: Record<Role, StaffRoleScope> = {
  [Role.SUPER_ADMIN]: {
    role: Role.SUPER_ADMIN,
    title: 'Super Administrator',
    permittedScope: 'Full platform configuration, RBAC, curriculum publishing, intelligence governance, and audit oversight.',
    explicitlyRestricted: 'Must follow audit logging and privacy policies on all sensitive changes.',
  },
  [Role.PROGRAMME_ADMIN]: {
    role: Role.PROGRAMME_ADMIN,
    title: 'Programme Administrator',
    permittedScope: 'Programmes, curriculum templates, cohorts, releases, and operational scheduling.',
    explicitlyRestricted: 'Cannot alter bootstrapped super-administrator privileges.',
  },
  [Role.CONTENT_EDITOR]: {
    role: Role.CONTENT_EDITOR,
    title: 'Content Editor',
    permittedScope: 'Drafting and revising learning blocks, resources, and weekly structures.',
    explicitlyRestricted: 'Cannot access private student grades, submissions, or confidential interventions.',
  },
  [Role.ACADEMIC_FACILITATOR]: {
    role: Role.ACADEMIC_FACILITATOR,
    title: 'Academic Facilitator',
    permittedScope: 'Assigned FIRST CLASS LIVE sessions, attendance logging, follow-up notes, and cohort progress.',
    explicitlyRestricted: 'Access is limited to assigned cohorts; cannot change institutional billing or RBAC.',
  },
  [Role.TUTOR]: {
    role: Role.TUTOR,
    title: 'Tutor / Subject Expert',
    permittedScope: 'Assigned office hours and subject-specific academic support.',
    explicitlyRestricted: 'Cannot view unassigned student records or modify mastery statuses.',
  },
  [Role.ACADEMIC_COACH]: {
    role: Role.ACADEMIC_COACH,
    title: 'Academic Coach',
    permittedScope: 'Assigned students’ progress, weekly reports, study plans, coaching sessions, and interventions.',
    explicitlyRestricted: 'Cannot access unassigned students or alter global grading/billing configuration.',
  },
  [Role.ASSESSOR]: {
    role: Role.ASSESSOR,
    title: 'Assessor',
    permittedScope: 'Assigned submissions, rubrics, criterion evaluations, feedback, and mastery updates.',
    explicitlyRestricted: 'Cannot modify cohort enrollments, billing, or private coaching notes.',
  },
  [Role.STUDY_POD_LEADER]: {
    role: Role.STUDY_POD_LEADER,
    title: 'Study Pod Leader',
    permittedScope: 'Assigned Study Pod membership list, weekly accountability commitments, and follow-up notes only.',
    explicitlyRestricted: 'No access to submissions, quiz attempts, rubric evaluations, mastery records, interventions, or user PII.',
  },
  [Role.STUDENT]: {
    role: Role.STUDENT,
    title: 'Student',
    permittedScope: 'Own profile, enrolled cohort weeks, activities, Study Pod, study plan, reports, opportunities, and AI Coach.',
    explicitlyRestricted: 'Zero access to other students’ records, unpublished drafts, or staff administration.',
  },
};

export function isStaffRole(role: Role): boolean {
  return role !== Role.STUDENT;
}
