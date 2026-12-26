import crypto from 'node:crypto';
import { z } from 'zod';
import { classifyLegacyWeeklyReportRisk } from '../src/domain/academicEngine.ts';
import type {
  TallyFormCategory,
  TallySubmissionSummary,
  TallyWeeklyCheckInData,
} from '../src/types/domain.ts';

/**
 * Legacy Tally weekly self-report risk classifier (0-3 Safe, 4-7 Warning, 8+ Danger).
 * Delegates directly to the authoritative classifier in src/domain/academicEngine.ts
 * and remains strictly separate from the points-based Academic Risk Engine (0-100).
 */
export type LegacyWeeklyRiskBand = 'SAFE' | 'WARNING' | 'DANGER' | 'NOT_MEASURED';

export function classifyLegacyWeeklySelfReportRisk(
  rawScore: number | null | undefined,
): LegacyWeeklyRiskBand {
  if (rawScore === null || rawScore === undefined || !Number.isFinite(rawScore) || rawScore < 0) {
    return 'NOT_MEASURED';
  }
  return classifyLegacyWeeklyReportRisk(rawScore).band;
}

export function verifyTallySignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!secret || !signatureHeader) return false;
  const trimmed = signatureHeader.trim();
  if (!trimmed) return false;

  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedB64 = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');

  const candidateBuf = Buffer.from(trimmed, 'utf8');
  const hexBuf = Buffer.from(expectedHex, 'utf8');
  const b64Buf = Buffer.from(expectedB64, 'utf8');

  if (candidateBuf.length === hexBuf.length && crypto.timingSafeEqual(candidateBuf, hexBuf)) {
    return true;
  }
  if (candidateBuf.length === b64Buf.length && crypto.timingSafeEqual(candidateBuf, b64Buf)) {
    return true;
  }
  return false;
}

const tallyOptionSchema = z.object({
  id: z.string().min(1).max(128),
  text: z.string().max(300),
});

const tallyFieldSchema = z.object({
  key: z.string().min(1).max(120).optional(),
  label: z.string().min(1).max(200).optional(),
  type: z.string().max(60).optional(),
  value: z
    .union([
      z.string().max(2000),
      z.number(),
      z.boolean(),
      z.array(z.string().max(200)).max(20),
      z.null(),
    ])
    .optional(),
  options: z.array(tallyOptionSchema).max(50).optional(),
});

export type TallyFieldPayload = z.infer<typeof tallyFieldSchema>;

export const tallyWebhookPayloadSchema = z.object({
  eventId: z.string().min(1).max(128).optional(),
  eventType: z.string().min(1).max(80).default('FORM_RESPONSE'),
  createdAt: z.string().max(60).optional(),
  data: z.object({
    responseId: z.string().min(1).max(128).optional(),
    submissionId: z.string().min(1).max(128).optional(),
    formId: z.string().max(128).optional(),
    formName: z.string().max(160).optional(),
    fields: z.array(tallyFieldSchema).max(100).optional(),
  }),
});

export interface ProcessedTallyEvent {
  id: string;
  eventType: string;
  formName: string;
  legacySelfReportScore: number | null;
  legacyRiskBand: LegacyWeeklyRiskBand;
  riskModel: 'LEGACY_WEEKLY_SELF_REPORT_0_3_4_7_8_PLUS';
  receivedAt: string;
}

export interface ParsedTallySubmissionResult {
  dedupKey: string;
  summary: TallySubmissionSummary;
  intake?: {
    submissionId: string;
    category: 'registration_student' | 'registration_coach' | 'onboarding';
    cohortId?: string;
    rawEmail?: string;
    rawPhone?: string;
    displayName?: string;
    institution?: string;
    department?: string;
    programme?: string;
    level?: string;
    academicGoal?: string;
    preservesExistingBaseline: boolean;
    requiresVerificationOrApproval: boolean;
    status: 'pending_verification' | 'pending_approval' | 'recorded_onboarding';
    receivedAt: string;
  };
  alertSeverity?: 'info' | 'warning' | 'urgent';
  studentEmail?: string;
  studentPhone?: string;
}

/**
 * Resolve Tally dropdown/multiple-choice/radio UUID values to their human option label.
 */
export function resolveTallyFieldValue(field: TallyFieldPayload): string | number | boolean | null {
  const { value, options } = field;
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'boolean') return value;

  const optionMap = new Map<string, string>();
  if (Array.isArray(options)) {
    for (const opt of options) {
      optionMap.set(opt.id, opt.text);
    }
  }

  if (Array.isArray(value)) {
    const resolved = value.map((item) => optionMap.get(item) ?? item).filter(Boolean);
    return resolved.length > 0 ? resolved.join(', ') : null;
  }

  return optionMap.get(value) ?? value;
}

function getFieldMatchText(field: TallyFieldPayload): string {
  return `${field.key || ''} ${field.label || ''}`.toLowerCase();
}

function findStringField(fields: TallyFieldPayload[], patterns: RegExp[]): string | undefined {
  for (const field of fields) {
    const hay = getFieldMatchText(field);
    if (patterns.some((p) => p.test(hay))) {
      const resolved = resolveTallyFieldValue(field);
      if (resolved !== null && String(resolved).trim() !== '') {
        return String(resolved).trim();
      }
    }
  }
  return undefined;
}

function findNumberField(
  fields: TallyFieldPayload[],
  patterns: RegExp[],
  min: number,
  max: number,
): number | undefined {
  for (const field of fields) {
    const hay = getFieldMatchText(field);
    if (patterns.some((p) => p.test(hay))) {
      const resolved = resolveTallyFieldValue(field);
      if (resolved === null || resolved === '') continue;
      const num = typeof resolved === 'number' ? resolved : Number(resolved);
      if (Number.isFinite(num) && num >= min && num <= max) {
        return num;
      }
    }
  }
  return undefined;
}

function findBooleanField(fields: TallyFieldPayload[], patterns: RegExp[]): boolean | undefined {
  for (const field of fields) {
    const hay = getFieldMatchText(field);
    if (patterns.some((p) => p.test(hay))) {
      const resolved = resolveTallyFieldValue(field);
      if (typeof resolved === 'boolean') return resolved;
      if (typeof resolved === 'string') {
        const norm = resolved.trim().toLowerCase();
        if (['yes', 'true', '1', 'on track', 'need help'].includes(norm)) return true;
        if (['no', 'false', '0', 'off track', 'no help needed'].includes(norm)) return false;
      }
    }
  }
  return undefined;
}

/**
 * Determine the Tally form category using stable form IDs from env first,
 * then explicit `form_purpose` hidden field, then safe form name patterns.
 * Never treats unknown submissions as weekly reports.
 */
export function resolveTallyFormCategory(
  payload: z.infer<typeof tallyWebhookPayloadSchema>,
): TallyFormCategory {
  const fields = payload.data.fields ?? [];
  const purpose = findStringField(fields, [/\bform_purpose\b/, /\bform_category\b/])?.toLowerCase();
  const purposeMap: Record<string, TallyFormCategory> = {
    weekly_checkin: 'weekly_checkin',
    weekly_report: 'weekly_checkin',
    registration_student: 'registration_student',
    student_registration: 'registration_student',
    registration_coach: 'registration_coach',
    coach_registration: 'registration_coach',
    onboarding: 'onboarding',
    student_feedback: 'student_feedback',
    coach_feedback: 'coach_feedback',
    programme_evaluation: 'programme_evaluation',
    intervention_followup: 'intervention_followup',
    custom_approved: 'custom_approved',
  };
  if (purpose && purposeMap[purpose]) {
    return purposeMap[purpose];
  }

  const formName = (payload.data.formName || '').toLowerCase();
  if (formName.includes('weekly') && (formName.includes('check') || formName.includes('report'))) {
    return 'weekly_checkin';
  }
  if (formName.includes('coach') && (formName.includes('application') || formName.includes('registration'))) {
    return 'registration_coach';
  }
  if (formName.includes('registration') || formName.includes('sign up') || formName.includes('signup')) {
    return 'registration_student';
  }
  if (formName.includes('onboarding') || formName.includes('academic profile')) {
    return 'onboarding';
  }
  if (formName.includes('coach') && formName.includes('feedback')) {
    return 'coach_feedback';
  }
  if (formName.includes('evaluation')) {
    return 'programme_evaluation';
  }
  if (formName.includes('intervention') && formName.includes('follow')) {
    return 'intervention_followup';
  }
  if (formName.includes('feedback')) {
    return 'student_feedback';
  }
  return 'unknown';
}

export function extractLegacyWeeklyScore(
  fields: Array<{ label?: string; key?: string; value?: unknown }> | undefined,
): number | null {
  if (!fields || fields.length === 0) return null;
  for (const field of fields) {
    const label = `${field.label || ''} ${field.key || ''}`.toLowerCase();
    if (label.includes('risk') || label.includes('stress') || label.includes('weekly_score')) {
      const numeric =
        typeof field.value === 'number'
          ? field.value
          : typeof field.value === 'string' && field.value.trim() !== ''
            ? Number(field.value)
            : NaN;
      if (Number.isFinite(numeric) && numeric >= 0 && numeric <= 50) {
        return numeric;
      }
    }
  }
  return null;
}

export function extractWeeklyCheckInFields(fields: TallyFieldPayload[]): TallyWeeklyCheckInData {
  const data: TallyWeeklyCheckInData = {};
  const studyHours = findNumberField(fields, [/study_hours/, /study hours/, /hours studied/], 0, 168);
  if (studyHours !== undefined) data.studyHours = studyHours;

  const lecturesAttended = findNumberField(fields, [/lectures_attended/, /lectures attended/], 0, 100);
  if (lecturesAttended !== undefined) data.lecturesAttended = Math.trunc(lecturesAttended);

  const totalLectures = findNumberField(fields, [/total_lectures/, /total lectures/], 0, 100);
  if (totalLectures !== undefined) data.totalLectures = Math.trunc(totalLectures);

  const assignmentsOnTime = findStringField(fields, [/assignments_on_time/, /assignments.*on time/]);
  if (assignmentsOnTime) data.assignmentsOnTime = assignmentsOnTime.slice(0, 120);

  const revisionFrequency = findStringField(fields, [/revision_frequency/, /revision frequency/]);
  if (revisionFrequency) data.revisionFrequency = revisionFrequency.slice(0, 120);

  const sleepHours = findNumberField(fields, [/sleep_hours/, /sleep hours/, /hours of sleep/], 0, 24);
  if (sleepHours !== undefined) data.sleepHours = sleepHours;

  const stressLevel = findNumberField(fields, [/stress_level/, /stress level/, /\bstress\b/], 1, 10);
  if (stressLevel !== undefined) data.stressLevel = Math.round(stressLevel);

  const energyLevel = findNumberField(fields, [/energy_level/, /energy level/, /\benergy\b/], 1, 10);
  if (energyLevel !== undefined) data.energyLevel = Math.round(energyLevel);

  const biggestChallenges = findStringField(fields, [/biggest_challenge/, /challenges/, /blocker/]);
  if (biggestChallenges) data.biggestChallenges = biggestChallenges.slice(0, 500);

  const mood = findStringField(fields, [/\bmood\b/]);
  if (mood) data.mood = mood.slice(0, 100);

  const productivity = findNumberField(fields, [/productivity/, /fruitful/], 1, 10);
  if (productivity !== undefined) data.productivity = Math.round(productivity);

  const onTrackWithGoals = findBooleanField(fields, [/on_track/, /on track.*goal/]);
  if (onTrackWithGoals !== undefined) data.onTrackWithGoals = onTrackWithGoals;

  const needsHelp = findBooleanField(fields, [/needs_help/, /need.*help/, /require.*support/]);
  if (needsHelp !== undefined) data.needsHelp = needsHelp;

  return data;
}

function evaluateWeeklyAttentionSignals(
  weeklyData: TallyWeeklyCheckInData,
  legacyRiskBand: LegacyWeeklyRiskBand,
): { requiresAttention: boolean; reasons: string[]; severity: 'info' | 'warning' | 'urgent' } {
  const reasons: string[] = [];
  let severity: 'info' | 'warning' | 'urgent' = 'info';

  if (weeklyData.needsHelp === true) {
    reasons.push('Student requested support');
    severity = 'urgent';
  }
  if (legacyRiskBand === 'DANGER') {
    reasons.push('Legacy weekly self-report band: Danger');
    severity = 'urgent';
  } else if (legacyRiskBand === 'WARNING') {
    reasons.push('Legacy weekly self-report band: Warning');
    if (severity === 'info') severity = 'warning';
  }
  if (weeklyData.stressLevel !== undefined && weeklyData.stressLevel >= 4) {
    reasons.push(`High reported stress (${weeklyData.stressLevel})`);
    if (severity === 'info') severity = 'warning';
  }
  if (weeklyData.onTrackWithGoals === false) {
    reasons.push('Reported off track with goals');
    if (severity === 'info') severity = 'warning';
  }
  if (
    weeklyData.lecturesAttended !== undefined &&
    weeklyData.totalLectures !== undefined &&
    weeklyData.totalLectures > 0 &&
    weeklyData.lecturesAttended / weeklyData.totalLectures < 0.6
  ) {
    reasons.push(`Low lecture attendance (${weeklyData.lecturesAttended}/${weeklyData.totalLectures})`);
    if (severity === 'info') severity = 'warning';
  }

  return { requiresAttention: reasons.length > 0, reasons, severity };
}

export function parseTallySubmission(
  payload: z.infer<typeof tallyWebhookPayloadSchema>,
): ParsedTallySubmissionResult {
  const fields = payload.data.fields ?? [];
  const submissionId =
    payload.data.submissionId ||
    payload.data.responseId ||
    payload.eventId ||
    crypto.randomUUID();
  const eventId = payload.eventId || submissionId;
  const dedupKey = `tally:${eventId}:${submissionId}`;
  const receivedAt = new Date().toISOString();
  const formName = (payload.data.formName || 'Tally Form').slice(0, 120);
  const category = resolveTallyFormCategory(payload);

  const cohortId = findStringField(fields, [/\bcohort_id\b/, /\bcohortid\b/]);
  const weekId = findStringField(fields, [/\bweek_id\b/, /\bweekid\b/]);
  const studentId = findStringField(fields, [/\buser_id\b/, /\bstudent_id\b/, /\buid\b/]);
  const displayName = findStringField(fields, [/\bfull_name\b/, /\bfull name\b/, /\bstudent_name\b/, /\bdisplay_name\b/]);
  const rawEmail = findStringField(fields, [/\bemail\b/]);
  const validEmail = rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : undefined;
  const rawPhone = findStringField(fields, [/\bwhatsapp\b/, /\bphone\b/]);
  const validPhone = rawPhone && rawPhone.replace(/\D+/g, '').length >= 7 ? rawPhone : undefined;

  const studentLabel = (displayName || (studentId ? `Student ${studentId.slice(0, 8)}` : 'Unknown respondent')).slice(0, 120);

  if (category === 'unknown') {
    return {
      dedupKey,
      summary: {
        submissionId,
        eventId,
        eventType: payload.eventType,
        formId: payload.data.formId,
        formName,
        category,
        cohortId,
        weekId,
        studentId,
        studentLabel,
        processingStatus: 'ignored_unknown_form',
        statusNote: 'Form ID or purpose is not mapped; submission stored without treating it as a weekly report.',
        legacySelfReportScore: null,
        legacyRiskBand: 'NOT_MEASURED',
        requiresAttention: false,
        attentionReasons: [],
        receivedAt,
      },
    };
  }

  if (category === 'registration_student' || category === 'registration_coach' || category === 'onboarding') {
    const institution = findStringField(fields, [/institution/, /university/, /school/]);
    const department = findStringField(fields, [/department/]);
    const programme = findStringField(fields, [/programme/, /program/, /course of study/]);
    const level = findStringField(fields, [/\blevel\b/, /year of study/]);
    const academicGoal = findStringField(fields, [/academic_goal/, /academic goal/, /\bgoal\b/]);

    const missingEmailForReg =
      (category === 'registration_student' || category === 'registration_coach') && !validEmail;

    return {
      dedupKey,
      studentEmail: validEmail,
      studentPhone: validPhone,
      summary: {
        submissionId,
        eventId,
        eventType: payload.eventType,
        formId: payload.data.formId,
        formName,
        category,
        cohortId,
        weekId,
        studentId,
        studentLabel,
        processingStatus: missingEmailForReg ? 'validation_failed' : 'processed',
        statusNote: missingEmailForReg
          ? 'Registration submission is missing a valid email address.'
          : category === 'registration_coach'
            ? 'Academic Coach application queued for approval. Account verification required before activation.'
            : category === 'registration_student'
              ? 'Student registration intake recorded. Account verification and activation remain enforced in FIRST CLASS.'
              : 'Onboarding update recorded without overwriting existing diagnostic baselines or historical records.',
        legacySelfReportScore: null,
        legacyRiskBand: 'NOT_MEASURED',
        requiresAttention: category === 'registration_coach',
        attentionReasons: category === 'registration_coach' ? ['Academic Coach application pending approval'] : [],
        preservesExistingBaseline: category === 'onboarding',
        requiresVerificationOrApproval:
          category === 'registration_student' || category === 'registration_coach',
        receivedAt,
      },
      intake: missingEmailForReg
        ? undefined
        : {
            submissionId,
            category,
            cohortId,
            rawEmail: validEmail,
            rawPhone: validPhone,
            displayName: displayName?.slice(0, 120),
            institution: institution?.slice(0, 140),
            department: department?.slice(0, 120),
            programme: programme?.slice(0, 140),
            level: level?.slice(0, 40),
            academicGoal: academicGoal?.slice(0, 300),
            preservesExistingBaseline: category === 'onboarding',
            requiresVerificationOrApproval:
              category === 'registration_student' || category === 'registration_coach',
            status:
              category === 'registration_coach'
                ? 'pending_approval'
                : category === 'registration_student'
                  ? 'pending_verification'
                  : 'recorded_onboarding',
            receivedAt,
          },
    };
  }

  if (category === 'weekly_checkin') {
    const legacySelfReportScore = extractLegacyWeeklyScore(fields);
    const legacyRiskBand = classifyLegacyWeeklySelfReportRisk(legacySelfReportScore);
    const weeklyData = extractWeeklyCheckInFields(fields);
    const attention = evaluateWeeklyAttentionSignals(weeklyData, legacyRiskBand);

    return {
      dedupKey,
      studentEmail: validEmail,
      studentPhone: validPhone,
      alertSeverity: attention.severity,
      summary: {
        submissionId,
        eventId,
        eventType: payload.eventType,
        formId: payload.data.formId,
        formName,
        category,
        cohortId,
        weekId,
        studentId,
        studentLabel,
        processingStatus: 'processed',
        statusNote: 'Weekly check-in processed and kept separate from the points-based Academic Risk Engine.',
        legacySelfReportScore,
        legacyRiskBand,
        requiresAttention: attention.requiresAttention,
        attentionReasons: attention.reasons,
        weeklyData,
        receivedAt,
      },
    };
  }

  // Feedback / programme evaluation / intervention follow-up / custom approved forms
  return {
    dedupKey,
    studentEmail: validEmail,
    studentPhone: validPhone,
    summary: {
      submissionId,
      eventId,
      eventType: payload.eventType,
      formId: payload.data.formId,
      formName,
      category,
      cohortId,
      weekId,
      studentId,
      studentLabel,
      processingStatus: 'processed',
      statusNote: 'Approved feedback/evaluation form recorded separately from weekly reports.',
      legacySelfReportScore: null,
      legacyRiskBand: 'NOT_MEASURED',
      requiresAttention: category === 'intervention_followup',
      attentionReasons:
        category === 'intervention_followup' ? ['Intervention follow-up submitted'] : [],
      receivedAt,
    },
  };
}

export function processTallyWebhookPayload(
  payload: z.infer<typeof tallyWebhookPayloadSchema>,
): ProcessedTallyEvent {
  const parsed = parseTallySubmission(payload);
  return {
    id: parsed.summary.eventId,
    eventType: parsed.summary.eventType,
    formName: parsed.summary.formName,
    legacySelfReportScore: parsed.summary.legacySelfReportScore,
    legacyRiskBand: parsed.summary.legacyRiskBand,
    riskModel: 'LEGACY_WEEKLY_SELF_REPORT_0_3_4_7_8_PLUS',
    receivedAt: parsed.summary.receivedAt,
  };
}
