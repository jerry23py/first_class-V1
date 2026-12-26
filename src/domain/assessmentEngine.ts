import { z } from 'zod';
import { safeIdSchema, safeUrlSchema } from './engine.ts';
import {
  ActivityType,
  MasteryStatus,
  SubmissionStatus,
  type CriterionScoreEntry,
  type QuizQuestion,
  type RubricCriterion,
  type WorksheetField,
} from '../types/domain.ts';

export const rubricInputSchema = z.object({
  title: z.string().min(3).max(160),
  description: z.string().max(1500).optional(),
  competencyCode: safeIdSchema,
  passScore: z.number().int().min(0).max(1000),
  criteria: z
    .array(
      z.object({
        id: safeIdSchema,
        title: z.string().min(2).max(120),
        description: z.string().max(500),
        maxPoints: z.number().int().min(1).max(200),
        levels: z
          .array(
            z.object({
              label: z.string().min(1).max(60),
              points: z.number().int().min(0).max(200),
              descriptor: z.string().max(300),
            }),
          )
          .min(1)
          .max(6),
      }),
    )
    .min(1)
    .max(15),
});

export const activityInputSchema = z.object({
  cohortId: safeIdSchema,
  weekId: safeIdSchema,
  activityType: z.nativeEnum(ActivityType),
  title: z.string().min(3).max(180),
  instructions: z.string().max(4000),
  purpose: z.string().max(1000).optional(),
  competencyCode: z.string().max(64).optional(),
  rubricId: z.string().max(128).optional(),
  dueAt: z.string().max(40).optional(),
  maxAttempts: z.number().int().min(1).max(20),
  passScore: z.number().int().min(0).max(1000).optional(),
  allowResubmission: z.boolean(),
});

export const submissionInputSchema = z.object({
  textResponse: z.string().max(12000),
  artifactUrl: safeUrlSchema,
});

/**
 * Spec §4.6 & AT-07: Strict assignment lifecycle rules for student actions.
 */
export function canStudentTransitionSubmission(
  current: SubmissionStatus,
  next: SubmissionStatus,
  allowResubmission: boolean,
): boolean {
  if (current === SubmissionStatus.NOT_SUBMITTED) {
    return next === SubmissionStatus.DRAFT || next === SubmissionStatus.SUBMITTED;
  }
  if (current === SubmissionStatus.DRAFT) {
    return next === SubmissionStatus.DRAFT || next === SubmissionStatus.SUBMITTED;
  }
  if (
    allowResubmission &&
    (current === SubmissionStatus.REVISION_REQUESTED || current === SubmissionStatus.FEEDBACK_AVAILABLE)
  ) {
    return next === SubmissionStatus.RESUBMITTED;
  }
  return false;
}

/**
 * Spec §4.6 & AT-09: Assignment submission, worksheet completion, or quiz attempt NEVER proves Demonstrated mastery.
 */
export function resolveMasteryFromActivitySubmission(): MasteryStatus {
  return MasteryStatus.NOT_ASSESSED;
}

export interface QuizScoreResult {
  autoScore: number;
  maxScore: number;
  passed: boolean;
  requiresManualReview: boolean;
  perQuestion: Array<{
    questionId: string;
    correct: boolean | null;
    earnedPoints: number;
    maxPoints: number;
    explanation: string;
  }>;
}

/**
 * Normalizes multi-select answer tokens (JSON array or comma/pipe-separated string) into a sorted unique lowercase set.
 */
export function normalizeMultiSelectAnswer(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  let items: string[] = [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        items = parsed.map((v) => String(v));
      }
    } catch {
      items = trimmed.split(/[,|]/);
    }
  } else {
    items = trimmed.split(/[,|]/);
  }
  return Array.from(
    new Set(
      items
        .map((item) => item.trim().toLowerCase().replace(/\s+/g, ' '))
        .filter(Boolean),
    ),
  ).sort();
}

export function normalizeTextAnswer(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Pure objective quiz scorer shared between UI preview and server-side progression/grading verification.
 * Supports: single_choice, multiple_select, true_false, and short_answer (with configured acceptableAnswers).
 * Short-answer questions without configured acceptableAnswers remain ungraded (`correct: null`) and flag `requiresManualReview: true`.
 */
export function scoreQuizAttempt(
  questions: QuizQuestion[],
  answers: Record<string, string>,
  passScore: number,
): QuizScoreResult {
  let autoScore = 0;
  let maxScore = 0;
  let requiresManualReview = false;

  const perQuestion = questions.map((q) => {
    const pts = Math.max(0, Math.round(q.points));
    maxScore += pts;
    const givenRaw = (answers[q.id] ?? '').trim();

    if (q.questionType === 'short_answer') {
      const configuredAcceptable = Array.isArray(q.acceptableAnswers)
        ? q.acceptableAnswers.map(normalizeTextAnswer).filter(Boolean)
        : [];
      const fallbackSingle = q.correctAnswer ? normalizeTextAnswer(q.correctAnswer) : '';
      const acceptedSet = new Set(
        configuredAcceptable.length > 0
          ? configuredAcceptable
          : fallbackSingle
            ? [fallbackSingle]
            : [],
      );

      if (acceptedSet.size === 0) {
        requiresManualReview = true;
        return {
          questionId: q.id,
          correct: null,
          earnedPoints: 0,
          maxPoints: pts,
          explanation: q.explanation ?? 'Pending manual assessor review.',
        };
      }

      const normalizedGiven = normalizeTextAnswer(givenRaw);
      const isCorrect = normalizedGiven.length > 0 && acceptedSet.has(normalizedGiven);
      if (isCorrect) {
        autoScore += pts;
      }
      return {
        questionId: q.id,
        correct: isCorrect,
        earnedPoints: isCorrect ? pts : 0,
        maxPoints: pts,
        explanation: q.explanation ?? '',
      };
    }

    if (q.questionType === 'multiple_select') {
      const expectedTokens = normalizeMultiSelectAnswer(q.correctAnswer ?? '');
      const givenTokens = normalizeMultiSelectAnswer(givenRaw);
      const isCorrect =
        expectedTokens.length > 0 &&
        expectedTokens.length === givenTokens.length &&
        expectedTokens.every((val, idx) => val === givenTokens[idx]);
      if (isCorrect) {
        autoScore += pts;
      }
      return {
        questionId: q.id,
        correct: isCorrect,
        earnedPoints: isCorrect ? pts : 0,
        maxPoints: pts,
        explanation: q.explanation ?? '',
      };
    }

    const expected = normalizeTextAnswer(q.correctAnswer ?? '');
    const isCorrect = expected.length > 0 && normalizeTextAnswer(givenRaw) === expected;
    if (isCorrect) {
      autoScore += pts;
    }

    return {
      questionId: q.id,
      correct: isCorrect,
      earnedPoints: isCorrect ? pts : 0,
      maxPoints: pts,
      explanation: q.explanation ?? '',
    };
  });

  const passed = !requiresManualReview && maxScore > 0 && autoScore >= passScore;

  return { autoScore, maxScore, passed, requiresManualReview, perQuestion };
}

export function computeRubricMaxScore(criteria: RubricCriterion[]): number {
  return criteria.reduce((sum, c) => sum + Math.max(0, Math.round(c.maxPoints)), 0);
}

export function computeRubricTotals(
  criteria: RubricCriterion[],
  scores: Record<string, { score: number; note?: string }>,
): { totalScore: number; maxScore: number; criteriaScores: CriterionScoreEntry[] } {
  const criteriaScores: CriterionScoreEntry[] = criteria.map((c) => {
    const raw = scores[c.id]?.score ?? 0;
    const clamped = Math.max(0, Math.min(c.maxPoints, Math.round(raw)));
    return {
      criterionId: c.id,
      title: c.title,
      score: clamped,
      maxPoints: c.maxPoints,
      note: (scores[c.id]?.note ?? '').slice(0, 400),
    };
  });
  const totalScore = criteriaScores.reduce((sum, c) => sum + c.score, 0);
  const maxScore = criteriaScores.reduce((sum, c) => sum + c.maxPoints, 0);
  return { totalScore, maxScore, criteriaScores };
}

export function validateWorksheetSubmission(
  fields: WorksheetField[],
  answers: Record<string, string | boolean | number>,
): { valid: boolean; missingLabels: string[] } {
  const missingLabels: string[] = [];
  for (const field of fields) {
    if (!field.required) continue;
    const value = answers[field.id];
    if (field.fieldType === 'checkbox') {
      if (value !== true) missingLabels.push(field.label);
    } else if (field.fieldType === 'rating') {
      if (typeof value !== 'number' || value < 1) missingLabels.push(field.label);
    } else if (typeof value !== 'string' || value.trim().length === 0) {
      missingLabels.push(field.label);
    }
  }
  return { valid: missingLabels.length === 0, missingLabels };
}
