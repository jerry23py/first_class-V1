import { z } from 'zod';
import { isSafeHttpUrl } from './engine.ts';
import type {
  AlumniEvent,
  AlumniEventType,
  AttendanceRecord,
  AssignmentSubmission,
  DiagnosticDomainKey,
  DiagnosticResponseMap,
  InterventionRecord,
  InterventionRule,
  InterventionSignalType,
  MasteryRecord,
  Opportunity,
  OpportunityMatchResult,
  OpportunityMatchTier,
  StudentAcademicProfile,
  StudySession,
} from '../types/domain.ts';
import { measureStudyBehaviour } from './academicEngine.ts';

// ============================================================
// Module 04: Academic Intelligence Diagnostic Baseline
// Rule: Do NOT invent a numeric diagnostic score where an approved instrument is absent.
// ============================================================

export const DIAGNOSTIC_INSTRUMENT_VERSION = 'baseline-checkin-v1.0';

export interface DiagnosticDomainDef {
  key: DiagnosticDomainKey;
  label: string;
  prompt: string;
}

export const DIAGNOSTIC_DOMAINS: DiagnosticDomainDef[] = [
  {
    key: 'performance_readiness',
    label: 'Performance Readiness',
    prompt: 'How prepared do you feel to meet your current course assessment requirements?',
  },
  {
    key: 'study_discipline',
    label: 'Study Discipline',
    prompt: 'How consistently do you follow through on planned study blocks without distraction?',
  },
  {
    key: 'consistency',
    label: 'Weekly Consistency',
    prompt: 'How steady is your week-to-week academic engagement rather than last-minute cramming?',
  },
  {
    key: 'time_management',
    label: 'Time Management',
    prompt: 'How well do you balance lectures, coursework deadlines, revision, and rest?',
  },
  {
    key: 'exam_preparation',
    label: 'Examination Preparation',
    prompt: 'How structured is your approach to past questions, active recall, and exam revision?',
  },
  {
    key: 'academic_confidence',
    label: 'Academic Confidence',
    prompt: 'How confident are you in your ability to close current academic gaps?',
  },
  {
    key: 'goal_alignment',
    label: 'Goal Alignment',
    prompt: 'How clearly do your daily academic habits align with your target CGPA and goals?',
  },
];

const nullableRatingSchema = z.number().int().min(1).max(5).nullable();

export const diagnosticInputSchema = z.object({
  responses: z.object({
    performance_readiness: nullableRatingSchema,
    study_discipline: nullableRatingSchema,
    consistency: nullableRatingSchema,
    time_management: nullableRatingSchema,
    exam_preparation: nullableRatingSchema,
    academic_confidence: nullableRatingSchema,
    goal_alignment: nullableRatingSchema,
  }),
  learningPreference: z.enum(['visual', 'reading', 'practice', 'discussion', 'mixed']),
  selfReportedStrengths: z.array(z.string().trim().min(2).max(120)).max(10),
  selfReportedChallenges: z.array(z.string().trim().min(2).max(120)).max(10),
  priorityGoalSummary: z.string().trim().min(3, 'Enter a short goal focus summary.').max(400),
});

export interface DiagnosticBaselineSummary {
  answeredCount: number;
  totalDomains: number;
  evidenceCoveragePct: number;
  strongestDomains: string[];
  focusDomains: string[];
  unansweredDomains: string[];
  scoreLabel: string;
  disclosure: string;
}

/**
 * Summarizes self-reported diagnostic ratings strictly as qualitative bands and evidence coverage.
 * Never invents a composite numeric diagnostic score.
 */
export function summarizeDiagnosticBaseline(responses: DiagnosticResponseMap): DiagnosticBaselineSummary {
  const strongestDomains: string[] = [];
  const focusDomains: string[] = [];
  const unansweredDomains: string[] = [];
  let answeredCount = 0;

  for (const def of DIAGNOSTIC_DOMAINS) {
    const val = responses[def.key];
    if (val === null || val === undefined) {
      unansweredDomains.push(def.label);
      continue;
    }
    answeredCount += 1;
    if (val >= 4) strongestDomains.push(def.label);
    else if (val <= 2) focusDomains.push(def.label);
  }

  const totalDomains = DIAGNOSTIC_DOMAINS.length;
  const evidenceCoveragePct = Math.round((answeredCount / totalDomains) * 100);

  return {
    answeredCount,
    totalDomains,
    evidenceCoveragePct,
    strongestDomains,
    focusDomains,
    unansweredDomains,
    scoreLabel: 'No approved composite score',
    disclosure:
      'Self-reported baseline profile only. Evidence coverage measures answered prompts, not academic performance or mastery.',
  };
}

// ============================================================
// Modules 08 & 09: LIVE Chat/Q&A/Polls & Study Pod Hub
// ============================================================

export const liveMessageInputSchema = z.object({
  kind: z.enum(['chat', 'question']),
  body: z.string().trim().min(1, 'Message cannot be empty.').max(800),
});

export const liveQuestionAnswerSchema = z.object({
  answerText: z.string().trim().min(2, 'Answer must be at least 2 characters.').max(1000),
});

export const livePollInputSchema = z.object({
  question: z.string().trim().min(4, 'Poll question must be at least 4 characters.').max(240),
  options: z
    .array(z.string().trim().min(1, 'Option cannot be empty.').max(120))
    .min(2, 'Provide at least 2 options.')
    .max(6, 'Provide at most 6 options.'),
});

export const podDiscussionInputSchema = z.object({
  topic: z.string().trim().min(3, 'Topic must be at least 3 characters.').max(140),
  body: z.string().trim().min(3, 'Post body must be at least 3 characters.').max(1500),
});

export const podCalendarEventInputSchema = z.object({
  title: z.string().trim().min(3, 'Event title must be at least 3 characters.').max(140),
  scheduledAt: z.string().trim().min(8, 'Select a valid date and time.').max(40),
  durationMinutes: z.number().int().min(10).max(480),
  meetingUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === '' || isSafeHttpUrl(v), 'Meeting URL must start with https:// or http://.')
    .optional(),
  notes: z.string().trim().max(600).optional(),
});

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatIcsUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

/**
 * Generates a RFC 5545 .ics calendar invite for Study Pod or Alumni events.
 */
export function buildIcsEventContent(params: {
  uid: string;
  title: string;
  scheduledAt: string;
  durationMinutes: number;
  description?: string;
  location?: string;
}): string {
  const parsed = new Date(params.scheduledAt);
  const start = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const end = new Date(start.getTime() + Math.max(10, params.durationMinutes) * 60_000);
  const now = new Date();

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//FIRST CLASS//Academic Intelligence OS//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${params.uid.replace(/[^a-zA-Z0-9._-]/g, '_')}@firstclass.local`,
    `DTSTAMP:${formatIcsUtc(now)}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(params.title)}`,
  ];
  if (params.description) {
    lines.push(`DESCRIPTION:${escapeIcsText(params.description)}`);
  }
  if (params.location) {
    lines.push(`LOCATION:${escapeIcsText(params.location)}`);
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n');
}

// ============================================================
// Module 12: Automated Cohort Intervention Evaluator
// Respects cooldownDays, never treats missing evidence as risk.
// ============================================================

export interface CohortStudentEvidence {
  userId: string;
  studentName: string;
  submissions: Array<Pick<AssignmentSubmission, 'status'>>;
  masteryRecords: Array<Pick<MasteryRecord, 'status'>>;
  attendanceRecords: Array<Pick<AttendanceRecord, 'status'>>;
  completedStudySessionsLast7Days?: Array<Pick<StudySession, 'status' | 'endedAtIso' | 'startedAtIso' | 'durationMinutes'>>;
}

export interface EvaluatedInterventionCandidate {
  userId: string;
  studentName: string;
  ruleId: string;
  signalType: InterventionSignalType;
  detectionOutcome: 'risk_detected' | 'insufficient_information';
  evidenceSummary: string;
  recommendedAction: string;
  requiresHumanReview: boolean;
  skippedReason?: string;
}

function getTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'object' && val !== null && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

export function evaluateCohortInterventions(params: {
  rules: InterventionRule[];
  students: CohortStudentEvidence[];
  existingInterventions: InterventionRecord[];
  nowMs?: number;
}): { candidates: EvaluatedInterventionCandidate[]; skippedCooldownCount: number; skippedOpenCount: number; evaluatedRulesCount: number } {
  const nowMs = params.nowMs ?? Date.now();
  const activeRules = params.rules.filter((r) => r.status === 'active');
  const candidates: EvaluatedInterventionCandidate[] = [];
  let skippedCooldownCount = 0;
  let skippedOpenCount = 0;

  for (const rule of activeRules) {
    const cooldownMs = Math.max(0, rule.cooldownDays) * 86_400_000;

    for (const student of params.students) {
      // Skip if an open/in-review/in-progress intervention already exists for this student & signal
      const hasActiveOpen = params.existingInterventions.some(
        (rec) =>
          rec.userId === student.userId &&
          rec.signalType === rule.signalType &&
          (rec.status === 'open' || rec.status === 'in_review' || rec.status === 'in_progress'),
      );
      if (hasActiveOpen) {
        skippedOpenCount += 1;
        continue;
      }

      // Respect rule cooldown window
      const inCooldown = params.existingInterventions.some((rec) => {
        if (rec.userId !== student.userId || rec.signalType !== rule.signalType) return false;
        const createdMs = getTimestampMs(rec.createdAt);
        return createdMs > 0 && nowMs - createdMs < cooldownMs;
      });
      if (inCooldown) {
        skippedCooldownCount += 1;
        continue;
      }

      let outcome: 'risk_detected' | 'no_signal' | 'insufficient_information' = 'insufficient_information';
      let evidenceSummary = '';
      let requiresHumanReview = false;

      if (rule.signalType === 'low_mastery') {
        const assessed = student.masteryRecords.filter((m) => m.status !== 'not_assessed');
        if (assessed.length === 0) {
          outcome = 'insufficient_information';
          evidenceSummary = 'No rubric-verified competency assessments exist yet for this student.';
        } else {
          const low = assessed.filter((m) => m.status === 'not_yet_demonstrated').length;
          if (low >= 1) {
            outcome = 'risk_detected';
            requiresHumanReview = true;
            evidenceSummary = `${low} of ${assessed.length} assessed competenc(ies) are Not yet demonstrated.`;
          } else {
            outcome = 'no_signal';
          }
        }
      } else if (rule.signalType === 'poor_attendance') {
        if (student.attendanceRecords.length < 2) {
          outcome = 'insufficient_information';
          evidenceSummary = `Only ${student.attendanceRecords.length} attendance record(s) logged; at least 2 required.`;
        } else {
          const absences = student.attendanceRecords.filter((a) => a.status === 'absent').length;
          if (absences >= 2 || absences / student.attendanceRecords.length >= 0.5) {
            outcome = 'risk_detected';
            requiresHumanReview = true;
            evidenceSummary = `${absences} absence(s) across ${student.attendanceRecords.length} recorded live sessions.`;
          } else {
            outcome = 'no_signal';
          }
        }
      } else if (rule.signalType === 'missed_assignments') {
        if (student.submissions.length === 0) {
          outcome = 'insufficient_information';
          evidenceSummary = 'No submission records found for this student in the cohort yet.';
        } else {
          const revisionNeeded = student.submissions.filter((s) => s.status === 'revision_requested').length;
          if (revisionNeeded >= 1) {
            outcome = 'risk_detected';
            requiresHumanReview = true;
            evidenceSummary = `${revisionNeeded} submission(s) currently require revision.`;
          } else {
            outcome = 'no_signal';
          }
        }
      } else if (rule.signalType === 'low_consistency') {
        const sessions = student.completedStudySessionsLast7Days ?? [];
        if (sessions.length === 0) {
          outcome = 'insufficient_information';
          evidenceSummary = 'No completed study sessions logged in the last 7 days; cannot infer risk from absence of records.';
        } else {
          const res = measureStudyBehaviour(
            sessions.map((s) => ({
              id: 'eval',
              userId: student.userId,
              focusLabel: 'eval',
              status: s.status,
              startedAtIso: s.startedAtIso,
              endedAtIso: s.endedAtIso,
              durationMinutes: s.durationMinutes,
            })),
            new Date(nowMs),
          );
          if (res.status === 'MEASURED' && res.weeklyConsistencyPct !== null && res.weeklyConsistencyPct < 60) {
            outcome = 'risk_detected';
            requiresHumanReview = false;
            evidenceSummary = `Weekly study consistency is ${res.weeklyConsistencyPct}% (${res.distinctStudyDaysLast7d}/5 active days).`;
          } else {
            outcome = 'no_signal';
          }
        }
      } else {
        // Signal types requiring external exam/grade feeds remain honestly insufficient_information
        outcome = 'insufficient_information';
        evidenceSummary = `Automated evaluation for "${rule.signalType}" requires additional verified evidence records.`;
      }

      if (outcome === 'risk_detected') {
        candidates.push({
          userId: student.userId,
          studentName: student.studentName,
          ruleId: rule.id,
          signalType: rule.signalType,
          detectionOutcome: 'risk_detected',
          evidenceSummary,
          recommendedAction: rule.recommendedAction,
          requiresHumanReview,
        });
      }
    }
  }

  return {
    candidates,
    skippedCooldownCount,
    skippedOpenCount,
    evaluatedRulesCount: activeRules.length,
  };
}

// ============================================================
// Module 13: Profile-Aware Opportunity Matching Engine
// Transparent eligibility matching — NO invented percentage probability.
// ============================================================

export function matchOpportunitiesForStudent(params: {
  opportunities: Opportunity[];
  profile: StudentAcademicProfile | null;
  verifiedCompetencyCodes?: string[];
}): OpportunityMatchResult[] {
  const { opportunities, profile, verifiedCompetencyCodes = [] } = params;

  return opportunities
    .map((opp) => {
      if (!profile) {
        return {
          opportunity: opp,
          tier: 'general_listing' as OpportunityMatchTier,
          matchReasons: [],
          unmatchedNotes: ['Complete your academic profile to see personalized eligibility notes.'],
        };
      }

      const haystack = `${opp.title} ${opp.eligibilitySummary} ${opp.matchingRationale ?? ''} ${opp.category}`.toLowerCase();
      const matchReasons: string[] = [];
      const unmatchedNotes: string[] = [];

      const dept = profile.department.trim().toLowerCase();
      const prog = profile.programmeName.trim().toLowerCase();
      const level = profile.level.trim().toLowerCase();
      const inst = profile.institution.trim().toLowerCase();

      if (dept.length >= 3 && haystack.includes(dept)) {
        matchReasons.push(`Matches your department (${profile.department}).`);
      }
      if (prog.length >= 3 && haystack.includes(prog)) {
        matchReasons.push(`Mentions your programme (${profile.programmeName}).`);
      }
      if (level.length >= 3 && haystack.includes(level.replace('level', '').trim())) {
        matchReasons.push(`Relevant to your level (${profile.level}).`);
      }
      if (inst.length >= 3 && haystack.includes(inst)) {
        matchReasons.push(`References your institution (${profile.institution}).`);
      }

      const matchedComp = verifiedCompetencyCodes.filter(
        (code) => code.trim().length >= 2 && haystack.includes(code.trim().toLowerCase()),
      );
      if (matchedComp.length > 0) {
        matchReasons.push(`Aligns with verified competenc(ies): ${matchedComp.slice(0, 3).join(', ')}.`);
      }

      if (profile.goalTitle && profile.goalTitle.trim().length >= 4) {
        const goalTokens = profile.goalTitle
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((t) => t.length >= 5);
        const goalHit = goalTokens.find((tok) => haystack.includes(tok));
        if (goalHit) {
          matchReasons.push(`Connects with your academic goal ("${goalHit}").`);
        }
      }

      if (matchReasons.length === 0) {
        unmatchedNotes.push('No direct keyword overlap with your saved profile — verify full eligibility on the source page.');
      }
      if (opp.deadline) {
        const deadlineMs = Date.parse(opp.deadline);
        if (!Number.isNaN(deadlineMs) && deadlineMs < Date.now() - 86_400_000) {
          unmatchedNotes.push(`Listed deadline (${opp.deadline}) has passed.`);
        }
      }

      let tier: OpportunityMatchTier = 'general_listing';
      if (matchReasons.length >= 2) tier = 'strong_fit';
      else if (matchReasons.length === 1) tier = 'potential_fit';

      return {
        opportunity: opp,
        tier,
        matchReasons,
        unmatchedNotes,
      };
    })
    .sort((a, b) => {
      const rank: Record<OpportunityMatchTier, number> = {
        strong_fit: 0,
        potential_fit: 1,
        general_listing: 2,
      };
      return rank[a.tier] - rank[b.tier];
    });
}

// ============================================================
// Module 18: Alumni Networking & Events Hub
// ============================================================

export const ALUMNI_EVENT_TYPE_LABELS: Record<AlumniEventType, string> = {
  networking: 'Networking mixer',
  leadership: 'Leadership forum',
  career: 'Career roundtable',
  workshop: 'Alumni workshop',
  reunion: 'Cohort reunion',
};

export const alumniProfileInputSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  programmeTitle: z.string().trim().min(2).max(160),
  graduationCohortName: z.string().trim().min(2).max(140),
  department: z.string().trim().min(2).max(120),
  headline: z.string().trim().min(3, 'Add a brief alumni headline.').max(220),
  interests: z.array(z.string().trim().min(2).max(60)).max(10),
  availableForMentoring: z.boolean(),
  optInPublic: z.boolean(),
});

export const alumniEventInputSchema = z.object({
  title: z.string().trim().min(3).max(160),
  eventType: z.enum(['networking', 'leadership', 'career', 'workshop', 'reunion']),
  scheduledAt: z.string().trim().min(8).max(40),
  durationMinutes: z.number().int().min(15).max(480),
  locationOrRemote: z.string().trim().min(2).max(160),
  registrationUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === '' || isSafeHttpUrl(v), 'Registration URL must start with https:// or http://.')
    .optional(),
  description: z.string().trim().min(5).max(1500),
  status: z.enum(['draft', 'published', 'archived']),
});

export function filterActiveAlumniEvents(events: AlumniEvent[]): AlumniEvent[] {
  return events
    .filter((ev) => ev.status === 'published')
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}
