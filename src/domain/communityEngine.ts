import { z } from 'zod';
import {
  MasteryStatus,
  type CommunityConfig,
  type CommunityPod,
  type CommunityPodFormationSource,
  type CommunityPodMembershipStatus,
  type CommunityProfile,
  type LeaderboardEntry,
  type LeaderboardScope,
  type LeaderboardScoreBreakdown,
  type PodActivityKind,
} from '../types/domain.ts';
import { isSafeHttpUrl, safeIdSchema } from './engine.ts';

/**
 * FIRST CLASS — Pure Deterministic Study Pods & Academic Leaderboard Engine
 *
 * Core invariants:
 * - Study Pods are NOT cohorts. Cross-cohort peer learning is supported when configured.
 * - Oversized groups are automatically partitioned into multiple appropriately sized pods.
 * - Opting out of Study Pods or Leaderboards never impacts enrolment, mastery, assessments, or curriculum access.
 * - Neither Study Pod participation nor Leaderboard standing ever awards or removes Demonstrated mastery.
 * - Community projections exclude email, phone, CGPA, risk scores, coaching notes, wellbeing, and raw exam scores.
 * - Leaderboard scoring deduplicates completed items and caps daily/weekly contributions against gaming.
 */

export const COMMUNITY_FORMULA_VERSION = 'community_lb_v1';

export const DEFAULT_COMMUNITY_CONFIG: Omit<CommunityConfig, 'updatedAt'> = {
  id: 'global',
  defaultPodMinSize: 3,
  defaultPodMaxCapacity: 8,
  allowCrossCohortPods: true,
  requireSameInstitution: false,
  matchingWeights: {
    institution: 25,
    faculty: 15,
    department: 25,
    courseOfStudy: 15,
    academicLevel: 10,
    academicInterests: 10,
  },
  leaderboardWeights: {
    competencyAchievements: 25, // per unique Demonstrated mastery record
    masteryProgression: 10,     // per unique Developing / Approaching mastery progression
    consistentParticipation: 6, // per distinct completed study day (capped at 30 days)
    completedActivities: 8,     // per unique completed block / submitted assignment (daily-capped)
    academicImprovement: 15,    // per improving course assessment trend (capped)
    collaborativeContributions: 5, // per meaningful pod activity / challenge check-in (weekly-capped)
  },
  maxDailyActivityCount: 5,
  maxWeeklyCollaborativeCount: 6,
  formulaVersion: COMMUNITY_FORMULA_VERSION,
  updatedBy: 'system_default',
};

// --- Zod Schemas (aligned with firestore.rules & firebase-blueprint.json) ---

export const communityConfigInputSchema = z.object({
  defaultPodMinSize: z.number().int().min(2).max(10),
  defaultPodMaxCapacity: z.number().int().min(2).max(20),
  allowCrossCohortPods: z.boolean(),
  requireSameInstitution: z.boolean(),
  matchingWeights: z.object({
    institution: z.number().min(0).max(100),
    faculty: z.number().min(0).max(100),
    department: z.number().min(0).max(100),
    courseOfStudy: z.number().min(0).max(100),
    academicLevel: z.number().min(0).max(100),
    academicInterests: z.number().min(0).max(100),
  }),
  leaderboardWeights: z.object({
    competencyAchievements: z.number().min(0).max(100),
    masteryProgression: z.number().min(0).max(100),
    consistentParticipation: z.number().min(0).max(50),
    completedActivities: z.number().min(0).max(50),
    academicImprovement: z.number().min(0).max(100),
    collaborativeContributions: z.number().min(0).max(30),
  }),
  maxDailyActivityCount: z.number().int().min(1).max(20),
  maxWeeklyCollaborativeCount: z.number().int().min(1).max(20),
}).refine(
  (v) => v.defaultPodMinSize <= v.defaultPodMaxCapacity,
  { message: 'Minimum pod size cannot exceed maximum pod capacity.', path: ['defaultPodMinSize'] },
);

export const communityProfileInputSchema = z.object({
  displayName: z.string().trim().min(2, 'Display name is required.').max(120),
  institution: z.string().trim().max(140),
  faculty: z.string().trim().max(120),
  department: z.string().trim().max(120),
  courseOfStudy: z.string().trim().max(140),
  academicLevel: z.string().trim().max(40),
  academicInterests: z.array(z.string().trim().min(1).max(40)).max(10),
  originCohortId: z.string().trim().max(128).optional(),
  studyPodOptIn: z.boolean(),
  leaderboardOptIn: z.boolean(),
  leaderboardDisplayMode: z.enum(['named', 'anonymous']),
  podNotificationsEnabled: z.boolean(),
  challengeNotificationsEnabled: z.boolean(),
  leaderboardNotificationsEnabled: z.boolean(),
});

export const communityPodInputSchema = z.object({
  name: z.string().trim().min(3, 'Pod name must be at least 3 characters.').max(120),
  description: z.string().trim().max(1000).default(''),
  visibility: z.enum(['discoverable', 'invite_only']).default('discoverable'),
  institution: z.string().trim().max(140).default(''),
  faculty: z.string().trim().max(120).default(''),
  department: z.string().trim().max(120).default(''),
  courseOfStudy: z.string().trim().max(140).default(''),
  academicLevel: z.string().trim().max(40).default(''),
  academicInterests: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  minSize: z.number().int().min(2).max(10).default(3),
  maxCapacity: z.number().int().min(2).max(20).default(8),
  meetingSchedule: z.string().trim().max(200).optional(),
}).refine(
  (v) => v.minSize <= v.maxCapacity,
  { message: 'Minimum size cannot exceed maximum capacity.', path: ['minSize'] },
);

export const podActivityInputSchema = z.object({
  podId: safeIdSchema,
  kind: z.enum([
    'discussion',
    'goal',
    'challenge',
    'session',
    'resource',
    'announcement',
    'progress_checkin',
  ]),
  title: z.string().trim().min(2, 'Title must be at least 2 characters.').max(140),
  body: z.string().trim().min(3, 'Details must be at least 3 characters.').max(2000),
  resourceUrl: z.string().trim().max(600).optional().refine(
    (v) => !v || isSafeHttpUrl(v),
    'Resource URL must start with https:// or http://.',
  ),
  scheduledAt: z.string().trim().max(40).optional(),
  durationMinutes: z.number().int().min(10).max(480).optional(),
  targetCount: z.number().int().min(1).max(100).optional(),
});

export const podReportInputSchema = z.object({
  podId: safeIdSchema,
  targetActivityId: safeIdSchema,
  targetUserId: z.string().trim().max(128).optional(),
  reason: z.enum([
    'harassment',
    'spam',
    'academic_dishonesty',
    'privacy_violation',
    'off_topic',
    'other',
  ]),
  details: z.string().trim().min(5, 'Please provide a brief description of the concern.').max(1000),
});

// --- Normalization & Matching ---

export function normalizeGroupToken(value: string | undefined | null): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildPodGroupKey(profile: Pick<CommunityProfile, 'institution' | 'faculty' | 'department' | 'courseOfStudy'>): string {
  const parts = [
    normalizeGroupToken(profile.institution) || 'any-inst',
    normalizeGroupToken(profile.faculty) || 'any-fac',
    normalizeGroupToken(profile.department) || normalizeGroupToken(profile.courseOfStudy) || 'general',
  ];
  return parts.join('|').slice(0, 180);
}

export interface PodMatchEvaluation {
  eligible: boolean;
  score: number; // 0..100 normalized against total configured weights
  reasons: string[];
  disqualificationReason?: string;
}

export type PodMatchTarget = Pick<
  CommunityPod,
  | 'status'
  | 'visibility'
  | 'institution'
  | 'faculty'
  | 'department'
  | 'courseOfStudy'
  | 'academicLevel'
  | 'academicInterests'
  | 'activeMemberCount'
  | 'maxCapacity'
>;

export function computePodMatchScore(
  profile: Pick<
    CommunityProfile,
    | 'institution'
    | 'faculty'
    | 'department'
    | 'courseOfStudy'
    | 'academicLevel'
    | 'academicInterests'
    | 'studyPodOptIn'
  >,
  pod: PodMatchTarget,
  config: Pick<CommunityConfig, 'requireSameInstitution' | 'matchingWeights'> = DEFAULT_COMMUNITY_CONFIG,
): PodMatchEvaluation {
  if (!profile.studyPodOptIn) {
    return {
      eligible: false,
      score: 0,
      reasons: [],
      disqualificationReason: 'Student has opted out of Study Pods.',
    };
  }
  if (pod.status === 'archived') {
    return {
      eligible: false,
      score: 0,
      reasons: [],
      disqualificationReason: 'Pod is archived.',
    };
  }
  if (pod.activeMemberCount >= pod.maxCapacity || pod.status === 'full') {
    return {
      eligible: false,
      score: 0,
      reasons: [],
      disqualificationReason: 'Pod is currently at full capacity.',
    };
  }

  const pInst = normalizeGroupToken(profile.institution);
  const tInst = normalizeGroupToken(pod.institution);
  if (config.requireSameInstitution && pInst && tInst && pInst !== tInst) {
    return {
      eligible: false,
      score: 0,
      reasons: [],
      disqualificationReason: 'Institution does not match pod eligibility rule.',
    };
  }

  const w = config.matchingWeights;
  const totalPossible =
    w.institution +
    w.faculty +
    w.department +
    w.courseOfStudy +
    w.academicLevel +
    w.academicInterests;

  if (totalPossible <= 0) {
    return { eligible: true, score: 50, reasons: ['Open peer-learning pod'] };
  }

  let earned = 0;
  const reasons: string[] = [];

  if (pInst && tInst && pInst === tInst) {
    earned += w.institution;
    reasons.push(`Same institution (${pod.institution})`);
  }

  const pFac = normalizeGroupToken(profile.faculty);
  const tFac = normalizeGroupToken(pod.faculty);
  if (pFac && tFac && pFac === tFac) {
    earned += w.faculty;
    reasons.push(`Same faculty (${pod.faculty})`);
  }

  const pDept = normalizeGroupToken(profile.department);
  const tDept = normalizeGroupToken(pod.department);
  if (pDept && tDept && pDept === tDept) {
    earned += w.department;
    reasons.push(`Same department (${pod.department})`);
  }

  const pCourse = normalizeGroupToken(profile.courseOfStudy);
  const tCourse = normalizeGroupToken(pod.courseOfStudy);
  if (pCourse && tCourse && (pCourse === tCourse || pCourse.includes(tCourse) || tCourse.includes(pCourse))) {
    earned += w.courseOfStudy;
    reasons.push(`Compatible course (${pod.courseOfStudy})`);
  }

  const pLevel = normalizeGroupToken(profile.academicLevel);
  const tLevel = normalizeGroupToken(pod.academicLevel);
  if (pLevel && tLevel && pLevel === tLevel) {
    earned += w.academicLevel;
    reasons.push(`Same level (${pod.academicLevel})`);
  }

  const pInterests = new Set(profile.academicInterests.map(normalizeGroupToken).filter(Boolean));
  const tInterests = new Set(pod.academicInterests.map(normalizeGroupToken).filter(Boolean));
  if (pInterests.size > 0 && tInterests.size > 0) {
    const shared = [...pInterests].filter((x) => tInterests.has(x));
    if (shared.length > 0) {
      const ratio = Math.min(1, shared.length / Math.min(pInterests.size, tInterests.size));
      earned += w.academicInterests * ratio;
      reasons.push(`${shared.length} shared interest${shared.length === 1 ? '' : 's'}`);
    }
  }

  const score = Math.round((earned / totalPossible) * 100);
  if (reasons.length === 0) {
    reasons.push('Cross-cohort peer learning community');
  }

  return {
    eligible: true,
    score: Math.min(100, Math.max(0, score)),
    reasons,
  };
}

// --- Auto-Formation Partitioning (never places everyone in one oversized group) ---

export interface PlannedPod {
  groupKey: string;
  name: string;
  institution: string;
  faculty: string;
  department: string;
  courseOfStudy: string;
  academicLevel: string;
  academicInterests: string[];
  minSize: number;
  maxCapacity: number;
  formationSource: CommunityPodFormationSource;
  members: Array<{
    profile: CommunityProfile;
    matchScore: number;
    matchReasons: string[];
  }>;
}

/**
 * Deterministic clustering that splits any large department/academic group
 * into multiple balanced pods never exceeding `maxCapacity`.
 */
export function partitionStudentsIntoPods(
  profiles: CommunityProfile[],
  config: Pick<CommunityConfig, 'defaultPodMinSize' | 'defaultPodMaxCapacity' | 'matchingWeights' | 'requireSameInstitution'> = DEFAULT_COMMUNITY_CONFIG,
): PlannedPod[] {
  const maxCap = Math.max(2, Math.min(20, config.defaultPodMaxCapacity));
  const minSize = Math.max(2, Math.min(maxCap, config.defaultPodMinSize));

  // Strictly include only opted-in students
  const eligible = profiles.filter((p) => p.studyPodOptIn);
  if (eligible.length === 0) return [];

  // Group by normalized academic key (institution | faculty | department)
  const buckets = new Map<string, CommunityProfile[]>();
  for (const profile of eligible) {
    const key = buildPodGroupKey(profile);
    const list = buckets.get(key) ?? [];
    list.push(profile);
    buckets.set(key, list);
  }

  const planned: PlannedPod[] = [];

  for (const [groupKey, groupMembers] of [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    // Deterministic order: group by level, then course, then userId for stability
    const sorted = [...groupMembers].sort((a, b) =>
      normalizeGroupToken(a.academicLevel).localeCompare(normalizeGroupToken(b.academicLevel)) ||
      normalizeGroupToken(a.courseOfStudy).localeCompare(normalizeGroupToken(b.courseOfStudy)) ||
      a.userId.localeCompare(b.userId),
    );

    // Determine balanced chunk count so no pod exceeds maxCap
    const podCount = Math.max(1, Math.ceil(sorted.length / maxCap));
    const baseSize = Math.floor(sorted.length / podCount);
    const remainder = sorted.length % podCount;

    let cursor = 0;
    for (let i = 0; i < podCount; i += 1) {
      const size = baseSize + (i < remainder ? 1 : 0);
      const chunk = sorted.slice(cursor, cursor + size);
      cursor += size;
      if (chunk.length === 0) continue;

      const seed = chunk[0];
      const baseDept = seed.department || seed.courseOfStudy || 'General Studies';
      const labelSuffix = podCount > 1 ? ` · Pod ${i + 1}` : ' · Pod 1';
      const interestCounts = new Map<string, number>();
      for (const m of chunk) {
        for (const interest of m.academicInterests) {
          const clean = interest.trim();
          if (!clean) continue;
          interestCounts.set(clean, (interestCounts.get(clean) ?? 0) + 1);
        }
      }
      const sharedInterests = [...interestCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 6)
        .map(([k]) => k);

      const podTemplate: PodMatchTarget = {
        status: 'active',
        visibility: 'discoverable',
        institution: seed.institution,
        faculty: seed.faculty,
        department: seed.department,
        courseOfStudy: seed.courseOfStudy,
        academicLevel: seed.academicLevel,
        academicInterests: sharedInterests,
        activeMemberCount: 0,
        maxCapacity: maxCap,
      };

      planned.push({
        groupKey,
        name: `${baseDept}${labelSuffix}`.slice(0, 120),
        institution: seed.institution,
        faculty: seed.faculty,
        department: seed.department,
        courseOfStudy: seed.courseOfStudy,
        academicLevel: seed.academicLevel,
        academicInterests: sharedInterests,
        minSize,
        maxCapacity: maxCap,
        formationSource: 'auto_matched',
        members: chunk.map((profile) => {
          const evalResult = computePodMatchScore(profile, podTemplate, config);
          return {
            profile,
            matchScore: evalResult.score,
            matchReasons: evalResult.reasons,
          };
        }),
      });
    }
  }

  return planned;
}

// --- Membership State Transitions ---

export function canStudentJoinPod(
  status: CommunityPodMembershipStatus | null,
  podStatus: CommunityPod['status'],
  activeMemberCount: number,
  maxCapacity: number,
  studyPodOptIn: boolean,
): { allowed: boolean; reason?: string } {
  if (!studyPodOptIn) {
    return { allowed: false, reason: 'Turn on Study Pod participation to join a pod.' };
  }
  if (podStatus === 'archived') {
    return { allowed: false, reason: 'This pod has been archived.' };
  }
  if (status === 'active') {
    return { allowed: false, reason: 'You are already an active member of this pod.' };
  }
  if (activeMemberCount >= maxCapacity || podStatus === 'full') {
    return { allowed: false, reason: 'This pod is currently full.' };
  }
  return { allowed: true };
}

export function canTransitionPodMembership(
  from: CommunityPodMembershipStatus | null,
  to: CommunityPodMembershipStatus,
): boolean {
  if (from === null) return to === 'suggested' || to === 'active';
  if (from === 'suggested') return to === 'active' || to === 'declined' || to === 'left';
  if (from === 'declined') return to === 'active' || to === 'suggested';
  if (from === 'left') return to === 'active' || to === 'suggested';
  if (from === 'reassignment_requested') return to === 'active' || to === 'left' || to === 'suggested';
  if (from === 'active') return to === 'left' || to === 'reassignment_requested';
  return false;
}

// --- Academic Leaderboard (Transparent, Anti-Gaming, Privacy-Preserving) ---

export interface LeaderboardCalculationInput {
  /** Unique competency IDs where status is rubric-verified DEMONSTRATED */
  demonstratedCompetencyIds: string[];
  /** Unique competency IDs with DEVELOPING or APPROACHING (excludes NOT_ASSESSED / DEMONSTRATED) */
  progressingCompetencyIds: string[];
  /** ISO timestamps or YYYY-MM-DD keys of completed study sessions */
  completedStudyDayKeys: string[];
  /** Unique completed learning block IDs or assignment submission IDs, paired with dayKey */
  completedActivities: Array<{ uniqueId: string; dayKey: string }>;
  /** Count of courses with confirmed 'Improving' assessment trend (capped at 5) */
  improvingCoursesCount: number;
  /** Meaningful pod activities / challenge check-ins paired with ISO week key */
  collaborativeContributions: Array<{ uniqueId: string; weekKey: string }>;
}

export interface LeaderboardCalculationResult {
  scoreBreakdown: LeaderboardScoreBreakdown;
  totalPoints: number;
  formulaVersion: string;
  explanationLines: string[];
}

export function buildAnonymousAlias(userId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < userId.length; i += 1) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const code = (Math.abs(hash) % 9000) + 1000;
  return `Scholar #${code}`;
}

export function toUtcDayKey(value: string | Date | { seconds?: number } | undefined): string {
  if (!value) return 'unknown-day';
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
    return 'unknown-day';
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value.seconds === 'number') return new Date(value.seconds * 1000).toISOString().slice(0, 10);
  return 'unknown-day';
}

export function toIsoWeekKey(dayKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return 'unknown-week';
  const d = new Date(`${dayKey}T00:00:00.000Z`);
  if (!Number.isFinite(d.getTime())) return 'unknown-week';
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Deterministic, deduplicated, anti-gaming leaderboard scoring.
 * Deliberately accepts ZERO confidential inputs (no risk scores, wellbeing reports,
 * coaching notes, CGPA, or raw exam scores).
 */
export function computeLeaderboardBreakdown(
  input: LeaderboardCalculationInput,
  config: Pick<CommunityConfig, 'leaderboardWeights' | 'maxDailyActivityCount' | 'maxWeeklyCollaborativeCount' | 'formulaVersion'> = DEFAULT_COMMUNITY_CONFIG,
): LeaderboardCalculationResult {
  const w = config.leaderboardWeights;

  // 1. Unique rubric-verified demonstrated competencies
  const demonstratedSet = new Set(input.demonstratedCompetencyIds.filter(Boolean));
  const competencyAchievements = Math.round(demonstratedSet.size * w.competencyAchievements);

  // 2. Unique progressing competencies (excluding already demonstrated)
  const progressingSet = new Set(
    input.progressingCompetencyIds.filter((id) => Boolean(id) && !demonstratedSet.has(id)),
  );
  const masteryProgression = Math.round(progressingSet.size * w.masteryProgression);

  // 3. Consistent participation: distinct UTC study days (capped at 30 days)
  const distinctDays = new Set(
    input.completedStudyDayKeys.map((d) => toUtcDayKey(d)).filter((k) => k !== 'unknown-day'),
  );
  const cappedDays = Math.min(distinctDays.size, 30);
  const consistentParticipation = Math.round(cappedDays * w.consistentParticipation);

  // 4. Completed academic activities: deduplicated by uniqueId AND capped per UTC day
  const seenActivityIds = new Set<string>();
  const dailyActivityCounts = new Map<string, number>();
  let countedActivities = 0;
  for (const act of input.completedActivities) {
    if (!act.uniqueId || seenActivityIds.has(act.uniqueId)) continue;
    seenActivityIds.add(act.uniqueId);
    const day = toUtcDayKey(act.dayKey);
    const used = dailyActivityCounts.get(day) ?? 0;
    if (used >= config.maxDailyActivityCount) continue;
    dailyActivityCounts.set(day, used + 1);
    countedActivities += 1;
  }
  const completedActivities = Math.round(countedActivities * w.completedActivities);

  // 5. Academic improvement: improving course trends (capped at 5 courses)
  const cappedImproving = Math.max(0, Math.min(5, Math.floor(input.improvingCoursesCount)));
  const academicImprovement = Math.round(cappedImproving * w.academicImprovement);

  // 6. Collaborative pod contributions: deduplicated AND weekly-capped
  const seenCollabIds = new Set<string>();
  const weeklyCollabCounts = new Map<string, number>();
  let countedCollab = 0;
  for (const c of input.collaborativeContributions) {
    if (!c.uniqueId || seenCollabIds.has(c.uniqueId)) continue;
    seenCollabIds.add(c.uniqueId);
    const week = c.weekKey || 'unknown-week';
    const used = weeklyCollabCounts.get(week) ?? 0;
    if (used >= config.maxWeeklyCollaborativeCount) continue;
    weeklyCollabCounts.set(week, used + 1);
    countedCollab += 1;
  }
  const collaborativeContributions = Math.round(countedCollab * w.collaborativeContributions);

  const scoreBreakdown: LeaderboardScoreBreakdown = {
    competencyAchievements,
    masteryProgression,
    consistentParticipation,
    completedActivities,
    academicImprovement,
    collaborativeContributions,
  };

  const totalPoints =
    competencyAchievements +
    masteryProgression +
    consistentParticipation +
    completedActivities +
    academicImprovement +
    collaborativeContributions;

  const explanationLines = [
    `Verified competencies: ${demonstratedSet.size} × ${w.competencyAchievements} = ${competencyAchievements} pts`,
    `Mastery progression: ${progressingSet.size} × ${w.masteryProgression} = ${masteryProgression} pts`,
    `Consistent study days: ${cappedDays} (max 30) × ${w.consistentParticipation} = ${consistentParticipation} pts`,
    `Completed activities: ${countedActivities} unique (cap ${config.maxDailyActivityCount}/day) × ${w.completedActivities} = ${completedActivities} pts`,
    `Academic improvement: ${cappedImproving} improving course(s) (max 5) × ${w.academicImprovement} = ${academicImprovement} pts`,
    `Collaborative contributions: ${countedCollab} unique (cap ${config.maxWeeklyCollaborativeCount}/wk) × ${w.collaborativeContributions} = ${collaborativeContributions} pts`,
  ];

  return {
    scoreBreakdown,
    totalPoints,
    formulaVersion: config.formulaVersion,
    explanationLines,
  };
}

export interface RankedLeaderboardRow {
  rank: number;
  entry: LeaderboardEntry;
  displayLabel: string;
}

export function rankLeaderboardEntries(
  entries: LeaderboardEntry[],
  scope: LeaderboardScope,
  filterValue: string,
): RankedLeaderboardRow[] {
  const normFilter = normalizeGroupToken(filterValue);

  const filtered = entries.filter((entry) => {
    // Strictly exclude opted-out students
    if (!entry.optedIn) return false;
    if (!filterValue) return false;

    if (scope === 'pod') {
      return entry.podIds.includes(filterValue);
    }
    if (scope === 'cohort') {
      return entry.cohortId === filterValue;
    }
    // department / course scope
    return (
      normalizeGroupToken(entry.department) === normFilter ||
      normalizeGroupToken(entry.courseOfStudy) === normFilter
    );
  });

  const sorted = [...filtered].sort(
    (a, b) =>
      b.totalPoints - a.totalPoints ||
      b.scoreBreakdown.competencyAchievements - a.scoreBreakdown.competencyAchievements ||
      b.scoreBreakdown.consistentParticipation - a.scoreBreakdown.consistentParticipation ||
      a.userId.localeCompare(b.userId),
  );

  let currentRank = 0;
  let lastPoints: number | null = null;
  return sorted.map((entry, idx) => {
    if (lastPoints === null || entry.totalPoints < lastPoints) {
      currentRank = idx + 1;
      lastPoints = entry.totalPoints;
    }
    return {
      rank: currentRank,
      entry,
      displayLabel:
        entry.displayMode === 'anonymous'
          ? buildAnonymousAlias(entry.userId)
          : entry.displayLabel,
    };
  });
}

// --- Non-Negotiable Integrity & Privacy Invariants ---

export function resolveMasteryFromPodActivity(_kind: PodActivityKind): MasteryStatus {
  return MasteryStatus.NOT_ASSESSED;
}

export function resolveMasteryFromLeaderboardRank(_rank: number): MasteryStatus {
  return MasteryStatus.NOT_ASSESSED;
}

export function canCommunityPodMemberAccessPrivateRecord(
  _recordKind:
    | 'submission'
    | 'quiz_attempt'
    | 'rubric_evaluation'
    | 'mastery_record'
    | 'cgpa'
    | 'risk_score'
    | 'coaching_notes'
    | 'wellbeing_report'
    | 'email',
): boolean {
  return false;
}

// --- Deterministic Study Pod Overview Helpers (Zero Fabricated Data) ---

/**
 * Extracts a short 1-2 character uppercase monogram for avatar tiles.
 */
export function getInitials(label: string): string {
  const cleaned = label.trim();
  if (!cleaned) return 'SP';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

/**
 * Extracts a YYYY-MM-DD UTC day key from a Date, ISO string, or Firestore-like Timestamp.
 */
export function extractUtcDayKey(value: unknown): string | null {
  if (!value) return null;
  let d: Date | null = null;
  if (value instanceof Date) {
    d = value;
  } else if (typeof value === 'string' || typeof value === 'number') {
    d = new Date(value);
  } else if (typeof value === 'object') {
    const maybe = value as { toDate?: () => Date; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      d = maybe.toDate();
    } else if (typeof maybe.seconds === 'number') {
      d = new Date(maybe.seconds * 1000);
    }
  }
  if (!d || Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * Computes consecutive UTC days with at least one recorded pod check-in,
 * ending on today or yesterday (UTC). Returns 0 if no recent activity exists.
 */
export function computePodStreakDays(
  completions: ReadonlyArray<{ createdAt?: unknown }>,
  referenceDate: Date = new Date(),
): number {
  const activeDays = new Set<string>();
  for (const item of completions) {
    const key = extractUtcDayKey(item.createdAt);
    if (key) activeDays.add(key);
  }
  if (activeDays.size === 0) return 0;

  const cursor = new Date(Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  ));
  const todayKey = cursor.toISOString().slice(0, 10);
  if (!activeDays.has(todayKey)) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const yesterdayKey = cursor.toISOString().slice(0, 10);
    if (!activeDays.has(yesterdayKey)) return 0;
  }

  let streak = 0;
  while (activeDays.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export interface PodGoalOverviewStats {
  totalGoals: number;
  myCompletedGoals: number;
  completionPercent: number;
  totalCheckIns: number;
  myCompletedActivityIds: Set<string>;
}

/**
 * Summarizes real goal & challenge completion progress for a Study Pod.
 * Excludes moderated/hidden activities. Never fabricates targets or percentages.
 */
export function computePodGoalStats(
  activities: ReadonlyArray<{ id: string; kind: PodActivityKind; isModeratedHidden?: boolean }>,
  completions: ReadonlyArray<{ activityId: string; userId: string }>,
  userId: string,
): PodGoalOverviewStats {
  const goalActivities = activities.filter(
    (a) => !a.isModeratedHidden && (a.kind === 'goal' || a.kind === 'challenge'),
  );
  const goalIdSet = new Set(goalActivities.map((a) => a.id));
  const myCompletedActivityIds = new Set<string>();
  let totalCheckIns = 0;

  for (const c of completions) {
    if (!goalIdSet.has(c.activityId)) continue;
    totalCheckIns += 1;
    if (c.userId === userId) {
      myCompletedActivityIds.add(c.activityId);
    }
  }

  const totalGoals = goalActivities.length;
  const myCompletedGoals = myCompletedActivityIds.size;
  const completionPercent = totalGoals > 0 ? Math.round((myCompletedGoals / totalGoals) * 100) : 0;

  return {
    totalGoals,
    myCompletedGoals,
    completionPercent,
    totalCheckIns,
    myCompletedActivityIds,
  };
}

/**
 * Counts recorded check-ins per member inside a Study Pod (non-PII participation metric).
 */
export function computeMemberCheckInCounts(
  completions: ReadonlyArray<{ userId: string }>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const c of completions) {
    if (!c.userId) continue;
    counts[c.userId] = (counts[c.userId] ?? 0) + 1;
  }
  return counts;
}

