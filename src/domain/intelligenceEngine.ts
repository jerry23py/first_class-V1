import { z } from 'zod';
import {
  CURRICULUM_COMPLETED_LABELS,
  MasteryStatus,
  MetricStatus,
  WEEKLY_REPORT_DELIVERY_LABELS,
  WEEKLY_REPORT_FORM_PROVIDER_LABELS,
  type CurriculumCompletedStatus,
  type InterventionSignalType,
  type MetricDefinition,
  type StudyTaskStatus,
  type WeeklyReport,
  type WeeklyReportDeliveryChannel,
  type WeeklyReportDeliveryStatus,
  type WeeklyReportFormProvider,
} from '../types/domain.ts';
import { safeIdSchema } from './engine.ts';

export const AI_COACH_PROMPT_VERSION = 'fc-coach-v1.0';
export const AI_COACH_MODEL = 'gemini-helium';

export const studyPlanTaskInputSchema = z.object({
  weekId: safeIdSchema,
  title: z.string().trim().min(2, 'Task title must be at least 2 characters.').max(160),
  focusArea: z.string().trim().max(120).optional(),
  dueDate: z.string().trim().max(30).optional(),
  plannedMinutes: z.number().int().min(0).max(1440).optional(),
  status: z.enum(['planned', 'in_progress', 'completed', 'deferred']),
  notes: z.string().trim().max(600).optional(),
});

export const WEEKLY_REPORT_QUESTIONS = [
  'Stress level for the week (1–5)',
  'Number of lectures attended this week',
  'How fruitful was the week? (1–5)',
  'Did you finish this week’s curriculum? (Yes / Partial / No)',
  'Biggest win, challenges/blockers, and main focus for next week',
] as const;

export function isSafeHttpsFormUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 300) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export const weeklyBaselineInputSchema = z.object({
  weekId: safeIdSchema,
  formProvider: z.enum(['tally', 'google_form']),
  formUrl: z
    .string()
    .trim()
    .max(300, 'Form link must be 300 characters or fewer.')
    .optional()
    .refine((val) => !val || isSafeHttpsFormUrl(val), {
      message: 'Enter a valid https:// Tally or Google Form link.',
    }),
  stressLevel: z.number().int().min(1, 'Select a stress level from 1 to 5.').max(5).optional(),
  lecturesAttended: z
    .number()
    .int()
    .min(0, 'Lectures attended cannot be negative.')
    .max(50, 'Enter 50 or fewer lectures for one week.')
    .optional(),
  weekFruitfulness: z.number().int().min(1, 'Rate how fruitful the week was from 1 to 5.').max(5).optional(),
  curriculumCompleted: z.enum(['yes', 'partial', 'no']).optional(),
  winsHighlight: z.string().trim().max(500).optional(),
  challengesNote: z.string().trim().max(500).optional(),
  nextWeekFocus: z.string().trim().max(400).optional(),
  deliveryChannel: z.enum(['email', 'whatsapp', 'both']),
  deliveryTarget: z.string().trim().max(160).optional(),
});

export type WeeklyBaselineInput = z.infer<typeof weeklyBaselineInputSchema>;

export const STRESS_LEVEL_LABELS: Record<number, string> = {
  1: 'Calm & balanced',
  2: 'Manageable',
  3: 'Moderate',
  4: 'High pressure',
  5: 'Overwhelmed',
};

export const FRUITFULNESS_LABELS: Record<number, string> = {
  1: 'Off track',
  2: 'Light progress',
  3: 'Steady',
  4: 'Productive',
  5: 'Breakthrough week',
};

export const metricGovernanceInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().min(1).max(80),
  status: z.enum(['not_configured', 'draft_review', 'approved']),
  versionTag: z.string().trim().max(40).optional(),
  approvalStatus: z.enum(['not_configured', 'draft_review', 'proposed_v1', 'approved', 'research_pending']).optional(),
  validationStatus: z.enum(['unvalidated', 'provisional_pending_validation', 'empirically_validated']).optional(),
  formulaSummary: z.string().trim().max(1500).optional(),
  inputFields: z.string().trim().max(500).optional(),
  dataWindow: z.string().trim().max(240).optional(),
  interpretationBands: z.string().trim().max(600).optional(),
  missingDataPolicy: z.string().trim().max(600).optional(),
  minimumEvidenceRule: z.string().trim().max(600).optional(),
  limitations: z.string().trim().max(800).optional(),
  evidenceSources: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  dependentDecisionRules: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  missingDataLabel: z.string().trim().min(1).max(120),
  ownerRole: z.string().trim().min(1).max(80),
  changeNote: z.string().trim().max(400).optional(),
});

export const interventionRuleInputSchema = z.object({
  title: z.string().trim().min(3, 'Rule title must be at least 3 characters.').max(140),
  signalType: z.enum([
    'missed_assignments',
    'low_mastery',
    'poor_attendance',
    'academic_decline',
    'low_consistency',
    'exam_readiness',
    'potential_overload',
  ]),
  thresholdDescription: z.string().trim().min(3).max(500),
  evidenceSource: z.string().trim().min(2).max(240),
  cooldownDays: z.number().int().min(0).max(180),
  reviewPeriodDays: z.number().int().min(1).max(365).optional(),
  minimumEvidenceNote: z.string().trim().max(400).optional(),
  repeatPolicy: z.enum(['block_repeat_without_review', 'allow_after_cooldown', 'escalate_to_coach']).optional(),
  recipientRole: z.string().trim().min(2).max(80),
  recommendedAction: z.string().trim().min(3).max(500),
  escalationCriteria: z.string().trim().max(400).optional(),
  closureCriteria: z.string().trim().max(400).optional(),
  status: z.enum(['draft', 'active', 'paused']),
  versionTag: z.string().trim().max(40).optional(),
  approvalStatus: z.enum(['draft_review', 'proposed_v1', 'approved', 'retired']).optional(),
  defaultOutcomeClassification: z.enum([
    'successful',
    'partially_successful',
    'unsuccessful',
    'no_measurable_change',
    'deteriorated',
    'insufficient_evidence',
    'student_declined',
    'abandoned',
  ]).optional(),
  changeNote: z.string().trim().max(400).optional(),
});

export const interventionRecordInputSchema = z.object({
  userId: safeIdSchema,
  studentName: z.string().trim().min(1).max(120),
  cohortId: safeIdSchema,
  ruleId: z.string().trim().max(128).optional(),
  signalType: z.enum([
    'missed_assignments',
    'low_mastery',
    'poor_attendance',
    'academic_decline',
    'low_consistency',
    'exam_readiness',
    'potential_overload',
  ]),
  detectionOutcome: z.enum(['risk_detected', 'insufficient_information']),
  interventionType: z.enum([
    'recovery_plan',
    'coaching',
    'revision_plan',
    'live_intervention',
    'accountability_challenge',
    'pod_support',
    'academic_support',
  ]),
  evidenceSummary: z.string().trim().min(3).max(1000),
  recommendedAction: z.string().trim().min(3).max(600),
  requiresHumanReview: z.boolean(),
  status: z.enum(['open', 'in_review', 'in_progress', 'resolved', 'dismissed']),
  reviewNote: z.string().trim().max(1000).optional(),
});

export const aiCoachRequestSchema = z.object({
  cohortId: safeIdSchema,
  focusQuestion: z.string().trim().max(500).optional(),
  context: z.object({
    weekLabel: z.string().trim().max(120),
    contentCompletedCount: z.number().int().min(0).max(500),
    contentRequiredCount: z.number().int().min(0).max(500),
    assignmentsSubmittedCount: z.number().int().min(0).max(500),
    quizAttemptsCount: z.number().int().min(0).max(500),
    masteryRecords: z
      .array(
        z.object({
          id: z.string().trim().max(128),
          competencyCode: z.string().trim().max(64),
          status: z.string().trim().max(40),
        }),
      )
      .max(25),
    attendanceSummary: z.string().trim().max(240),
    studyTasksCompletedCount: z.number().int().min(0).max(500),
    studyTasksTotalCount: z.number().int().min(0).max(500),
    openInterventionsCount: z.number().int().min(0).max(100),
    unavailableMetrics: z.array(z.string().trim().max(120)).max(25),
    citedRecordIds: z.array(z.string().trim().max(128)).max(40),
  }),
});

export type AiCoachBriefingRequest = z.infer<typeof aiCoachRequestSchema>;

export interface AiCoachBriefingResponse {
  headline: string;
  observations: string[];
  recommendations: string[];
  uncertaintyNote: string;
  citedRecordIds: string[];
  requiresHumanReview: boolean;
  promptVersion: string;
  model: string;
  generatedAt: string;
}

/**
 * Spec §6.2 & AT-13: Never display a numeric score unless a metric definition is explicitly approved
 * and backed by verified data.
 */
export function resolveMetricDisplayState(
  metric: Pick<MetricDefinition, 'name' | 'status' | 'missingDataLabel' | 'formulaSummary'>,
): { displayValue: string; isConfigured: boolean; disclosure: string } {
  if (metric.status !== MetricStatus.APPROVED) {
    return {
      displayValue: metric.missingDataLabel || 'Not yet available',
      isConfigured: false,
      disclosure:
        metric.status === MetricStatus.DRAFT_REVIEW
          ? 'Definition under review — no live score computed.'
          : 'Not yet configured — awaiting approved formula.',
    };
  }
  return {
    displayValue: metric.missingDataLabel || 'Awaiting data pipeline',
    isConfigured: true,
    disclosure: metric.formulaSummary || 'Approved definition configured.',
  };
}

/**
 * Spec §4.6 & AT-09: Completing personal study tasks never proves competency mastery.
 */
export function resolveMasteryFromStudyTask(_status: StudyTaskStatus): MasteryStatus {
  return MasteryStatus.NOT_ASSESSED;
}

export type SignalEvaluationOutcome = 'risk_detected' | 'no_signal' | 'insufficient_information';

export interface SignalEvaluationResult {
  outcome: SignalEvaluationOutcome;
  signalType: InterventionSignalType;
  reason: string;
  requiresHumanReview: boolean;
}

/**
 * Spec §6.5: Never infer a risk solely from missing data. Distinguish 'risk_detected' from 'insufficient_information'.
 */
export function evaluateInterventionSignal(params: {
  signalType: InterventionSignalType;
  observedCount: number;
  failingOrMissedCount: number;
  minimumObservationsRequired: number;
  riskThresholdCount: number;
}): SignalEvaluationResult {
  const {
    signalType,
    observedCount,
    failingOrMissedCount,
    minimumObservationsRequired,
    riskThresholdCount,
  } = params;

  if (observedCount < minimumObservationsRequired) {
    return {
      outcome: 'insufficient_information',
      signalType,
      reason: `Only ${observedCount} verified record(s) available; at least ${minimumObservationsRequired} required before evaluating this signal.`,
      requiresHumanReview: false,
    };
  }

  if (failingOrMissedCount >= riskThresholdCount) {
    const highImpact =
      signalType === 'low_mastery' ||
      signalType === 'academic_decline' ||
      signalType === 'missed_assignments';
    return {
      outcome: 'risk_detected',
      signalType,
      reason: `${failingOrMissedCount} of ${observedCount} verified record(s) met the configured threshold (${riskThresholdCount}).`,
      requiresHumanReview: highImpact,
    };
  }

  return {
    outcome: 'no_signal',
    signalType,
    reason: `Evaluated ${observedCount} verified record(s); threshold (${riskThresholdCount}) was not reached.`,
    requiresHumanReview: false,
  };
}

/**
 * Build an honest, non-fabricated weekly report snapshot strictly from persisted records.
 */
export function buildWeeklyReportPayload(params: {
  userId: string;
  cohortId: string;
  weekId: string;
  weekLabel: string;
  contentCompletedCount: number;
  contentRequiredCount: number;
  assignmentsSubmittedCount: number;
  quizAttemptsCount: number;
  masteryStatuses: MasteryStatus[];
  attendanceRecordedCount: number;
  studyTasksCompletedCount: number;
  studyTasksTotalCount: number;
  openInterventionsCount: number;
  metrics: Array<Pick<MetricDefinition, 'name' | 'status' | 'missingDataLabel'>>;
  formProvider?: WeeklyReportFormProvider;
  formUrl?: string;
  stressLevel?: number;
  lecturesAttended?: number;
  weekFruitfulness?: number;
  curriculumCompleted?: CurriculumCompletedStatus;
  winsHighlight?: string;
  challengesNote?: string;
  nextWeekFocus?: string;
  deliveryChannel?: WeeklyReportDeliveryChannel;
  deliveryTarget?: string;
  deliveryStatus?: WeeklyReportDeliveryStatus;
  createdBy: string;
}) {
  const masteryDemonstratedCount = params.masteryStatuses.filter(
    (s) =>
      s === MasteryStatus.DEMONSTRATED ||
      s === MasteryStatus.RETAINED ||
      s === MasteryStatus.TRANSFERRED,
  ).length;

  const unavailableMetrics = params.metrics
    .filter((m) => m.status !== MetricStatus.APPROVED)
    .map((m) => `${m.name} (${m.missingDataLabel})`);

  const totalObserved =
    params.contentCompletedCount +
    params.assignmentsSubmittedCount +
    params.quizAttemptsCount +
    params.masteryStatuses.length +
    params.attendanceRecordedCount +
    params.studyTasksTotalCount;

  const hasBaselineCheckIn =
    params.stressLevel !== undefined ||
    params.lecturesAttended !== undefined ||
    params.weekFruitfulness !== undefined ||
    params.curriculumCompleted !== undefined;

  const dataCoverageNote =
    totalObserved === 0
      ? hasBaselineCheckIn
        ? 'Student weekly baseline check-in recorded. No platform activity records exist yet for this week.'
        : 'No platform activity records exist yet for this week. Metrics remain labelled unavailable.'
      : hasBaselineCheckIn
        ? `Includes student weekly baseline check-in plus ${totalObserved} persisted record(s) across separate evidence types.`
        : `Summarizes ${totalObserved} persisted record(s) across separate evidence types. ${unavailableMetrics.length} candidate metric(s) remain unconfigured.`;

  const basePayload: Omit<WeeklyReport, 'id' | 'createdAt'> = {
    userId: params.userId,
    cohortId: params.cohortId,
    weekId: params.weekId,
    weekLabel: params.weekLabel.slice(0, 120),
    contentCompletedCount: params.contentCompletedCount,
    contentRequiredCount: params.contentRequiredCount,
    assignmentsSubmittedCount: params.assignmentsSubmittedCount,
    quizAttemptsCount: params.quizAttemptsCount,
    masteryDemonstratedCount,
    masteryTotalRecords: params.masteryStatuses.length,
    attendanceRecordedCount: params.attendanceRecordedCount,
    studyTasksCompletedCount: params.studyTasksCompletedCount,
    studyTasksTotalCount: params.studyTasksTotalCount,
    openInterventionsCount: params.openInterventionsCount,
    unavailableMetrics: unavailableMetrics.slice(0, 30),
    dataCoverageNote: dataCoverageNote.slice(0, 600),
    createdBy: params.createdBy,
  };

  if (params.formProvider) basePayload.formProvider = params.formProvider;
  const safeFormUrl = params.formUrl?.trim();
  if (safeFormUrl && isSafeHttpsFormUrl(safeFormUrl)) {
    basePayload.formUrl = safeFormUrl;
  }

  if (params.stressLevel !== undefined) basePayload.stressLevel = params.stressLevel;
  if (params.lecturesAttended !== undefined) basePayload.lecturesAttended = params.lecturesAttended;
  if (params.weekFruitfulness !== undefined) basePayload.weekFruitfulness = params.weekFruitfulness;
  if (params.curriculumCompleted) basePayload.curriculumCompleted = params.curriculumCompleted;

  const wins = params.winsHighlight?.trim();
  if (wins) basePayload.winsHighlight = wins.slice(0, 500);
  const challenges = params.challengesNote?.trim();
  if (challenges) basePayload.challengesNote = challenges.slice(0, 500);
  const nextFocus = params.nextWeekFocus?.trim();
  if (nextFocus) basePayload.nextWeekFocus = nextFocus.slice(0, 400);

  if (params.deliveryChannel) {
    basePayload.deliveryChannel = params.deliveryChannel;
    const computedStatus: WeeklyReportDeliveryStatus =
      params.deliveryStatus ??
      (params.deliveryChannel === 'in_app_only' ? 'in_app_only' : 'saved_pending_provider');
    basePayload.deliveryStatus = computedStatus;
  }
  const target = params.deliveryTarget?.trim();
  if (target) basePayload.deliveryTarget = target.slice(0, 160);

  return basePayload;
}

/**
 * Format a plain-text summary suitable for copying or handing off via email/WhatsApp.
 */
export function formatWeeklyReportShareText(
  report: Pick<
    WeeklyReport,
    | 'weekLabel'
    | 'formProvider'
    | 'formUrl'
    | 'stressLevel'
    | 'lecturesAttended'
    | 'weekFruitfulness'
    | 'curriculumCompleted'
    | 'winsHighlight'
    | 'challengesNote'
    | 'nextWeekFocus'
    | 'contentCompletedCount'
    | 'contentRequiredCount'
    | 'assignmentsSubmittedCount'
    | 'quizAttemptsCount'
    | 'deliveryChannel'
  >,
  studentName?: string,
): string {
  const lines: string[] = [
    `FIRST CLASS — Weekly Learning Baseline Report`,
    studentName ? `Student: ${studentName}` : '',
    `Week: ${report.weekLabel}`,
    '',
  ].filter((line, idx) => idx === 3 || line.length > 0);

  if (report.formProvider || report.formUrl) {
    const providerLabel = report.formProvider
      ? WEEKLY_REPORT_FORM_PROVIDER_LABELS[report.formProvider]
      : 'Weekly Form';
    if (report.formUrl && isSafeHttpsFormUrl(report.formUrl)) {
      lines.push(`${providerLabel} link: ${report.formUrl}`);
    } else {
      lines.push(`Form tool: ${providerLabel} (link to be added)`);
    }
    lines.push('');
  }

  const hasAnswers =
    report.stressLevel !== undefined ||
    report.lecturesAttended !== undefined ||
    report.weekFruitfulness !== undefined ||
    report.curriculumCompleted !== undefined;

  if (hasAnswers) {
    if (report.stressLevel !== undefined) {
      lines.push(
        `Stress level: ${report.stressLevel}/5 (${STRESS_LEVEL_LABELS[report.stressLevel] ?? ''})`.trim(),
      );
    }
    if (report.lecturesAttended !== undefined) {
      lines.push(`Lectures attended: ${report.lecturesAttended}`);
    }
    if (report.weekFruitfulness !== undefined) {
      lines.push(
        `How fruitful was the week: ${report.weekFruitfulness}/5 (${FRUITFULNESS_LABELS[report.weekFruitfulness] ?? ''})`.trim(),
      );
    }
    if (report.curriculumCompleted) {
      lines.push(`Curriculum finished: ${CURRICULUM_COMPLETED_LABELS[report.curriculumCompleted]}`);
    }
    lines.push('');
  } else {
    lines.push('Weekly report questions:');
    for (const q of WEEKLY_REPORT_QUESTIONS) {
      lines.push(`- ${q}`);
    }
    lines.push('');
  }

  lines.push(
    `Platform snapshot: ${report.contentCompletedCount}/${report.contentRequiredCount} lessons · ${report.assignmentsSubmittedCount} assignment(s) submitted · ${report.quizAttemptsCount} quiz attempt(s)`,
  );

  if (report.winsHighlight) {
    lines.push('', `Key win: ${report.winsHighlight}`);
  }
  if (report.challengesNote) {
    lines.push(`Challenge: ${report.challengesNote}`);
  }
  if (report.nextWeekFocus) {
    lines.push(`Next week focus: ${report.nextWeekFocus}`);
  }
  if (report.deliveryChannel) {
    lines.push('', `Delivery channel: ${WEEKLY_REPORT_DELIVERY_LABELS[report.deliveryChannel]}`);
  }

  return lines.join('\n');
}

export function buildWeeklyReportMailtoHref(
  report: Parameters<typeof formatWeeklyReportShareText>[0],
  recipientEmail?: string,
  studentName?: string,
): string {
  const email = (recipientEmail ?? '').trim();
  const safeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
  const subject = encodeURIComponent(`FIRST CLASS Weekly Report — ${report.weekLabel}`);
  const body = encodeURIComponent(formatWeeklyReportShareText(report, studentName));
  return `mailto:${safeEmail}?subject=${subject}&body=${body}`;
}

export function buildWeeklyReportWhatsAppHref(
  report: Parameters<typeof formatWeeklyReportShareText>[0],
  phoneNumber?: string,
  studentName?: string,
): string {
  const digits = (phoneNumber ?? '').replace(/\D+/g, '');
  const text = encodeURIComponent(formatWeeklyReportShareText(report, studentName));
  return digits.length >= 7 ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`;
}

