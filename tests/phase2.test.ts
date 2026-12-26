import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activityInputSchema,
  canStudentTransitionSubmission,
  computeRubricMaxScore,
  computeRubricTotals,
  resolveMasteryFromActivitySubmission,
  rubricInputSchema,
  scoreQuizAttempt,
  submissionInputSchema,
  validateWorksheetSubmission,
} from '../src/domain/assessmentEngine.ts';
import {
  ActivityType,
  MasteryStatus,
  SubmissionStatus,
  type RubricCriterion,
} from '../src/types/domain.ts';

test('AT-07: student submission lifecycle strictly blocks self-grading and invalid jumps', () => {
  assert.equal(canStudentTransitionSubmission(SubmissionStatus.NOT_SUBMITTED, SubmissionStatus.DRAFT, true), true);
  assert.equal(canStudentTransitionSubmission(SubmissionStatus.NOT_SUBMITTED, SubmissionStatus.SUBMITTED, true), true);
  assert.equal(canStudentTransitionSubmission(SubmissionStatus.NOT_SUBMITTED, SubmissionStatus.ACCEPTED, true), false);
  assert.equal(canStudentTransitionSubmission(SubmissionStatus.DRAFT, SubmissionStatus.ACCEPTED, true), false);
  assert.equal(canStudentTransitionSubmission(SubmissionStatus.REVISION_REQUESTED, SubmissionStatus.RESUBMITTED, true), true);
  assert.equal(canStudentTransitionSubmission(SubmissionStatus.REVISION_REQUESTED, SubmissionStatus.RESUBMITTED, false), false);
  assert.equal(canStudentTransitionSubmission(SubmissionStatus.ACCEPTED, SubmissionStatus.RESUBMITTED, true), false);

  assert.equal(submissionInputSchema.safeParse({ textResponse: 'Valid response', artifactUrl: 'https://example.com/work' }).success, true);
  assert.equal(submissionInputSchema.safeParse({ textResponse: 'Bad URL', artifactUrl: 'javascript:alert(1)' }).success, false);
});

test('AT-08: rubric schema and totals clamp scores safely and compute maxScore accurately', () => {
  const criteria: RubricCriterion[] = [
    { id: 'c1', title: 'Clarity', description: 'Clear evidence', maxPoints: 5, levels: [{ label: 'Full', points: 5, descriptor: 'All present' }] },
    { id: 'c2', title: 'Depth', description: 'Deep reasoning', maxPoints: 10, levels: [{ label: 'Full', points: 10, descriptor: 'Rigorous' }] },
  ];

  assert.equal(computeRubricMaxScore(criteria), 15);
  assert.equal(
    rubricInputSchema.safeParse({
      title: 'Evidence Rubric',
      competencyCode: 'comp_baseline_clarity',
      passScore: 10,
      criteria,
    }).success,
    true,
  );

  const totals = computeRubricTotals(criteria, {
    c1: { score: 99, note: 'Over max clamped' },
    c2: { score: -4, note: 'Below zero clamped' },
  });
  assert.equal(totals.totalScore, 5);
  assert.equal(totals.maxScore, 15);
  assert.equal(totals.criteriaScores[0].score, 5);
  assert.equal(totals.criteriaScores[1].score, 0);
});

test('AT-09: submitting assignments, worksheets, or quizzes never marks competency as Demonstrated', () => {
  assert.equal(resolveMasteryFromActivitySubmission(), MasteryStatus.NOT_ASSESSED);
});

test('Quiz scorer computes objective marks and flags short_answer as pending manual review', () => {
  const objective = scoreQuizAttempt(
    [
      { id: 'q1', prompt: 'Q1', questionType: 'true_false', options: ['True', 'False'], correctAnswer: 'False', points: 2 },
      { id: 'q2', prompt: 'Q2', questionType: 'single_choice', options: ['A', 'B'], correctAnswer: 'A', points: 3 },
    ],
    { q1: 'False', q2: 'B' },
    2,
  );
  assert.equal(objective.autoScore, 2);
  assert.equal(objective.maxScore, 5);
  assert.equal(objective.passed, true);
  assert.equal(objective.requiresManualReview, false);

  const mixed = scoreQuizAttempt(
    [
      { id: 'q1', prompt: 'Q1', questionType: 'true_false', options: ['True', 'False'], correctAnswer: 'True', points: 1 },
      { id: 'q2', prompt: 'Explain why', questionType: 'short_answer', points: 4 },
    ],
    { q1: 'True', q2: 'My reasoning' },
    3,
  );
  assert.equal(mixed.requiresManualReview, true);
  assert.equal(mixed.passed, false);
  assert.equal(mixed.perQuestion[1].correct, null);
});

test('Worksheet validation catches missing required fields including checkboxes and ratings', () => {
  const fields = [
    { id: 'f1', label: 'Goal', fieldType: 'short_text' as const, required: true },
    { id: 'f2', label: 'Readiness', fieldType: 'rating' as const, required: true },
    { id: 'f3', label: 'Acknowledge', fieldType: 'checkbox' as const, required: true },
    { id: 'f4', label: 'Notes', fieldType: 'long_text' as const, required: false },
  ];

  const bad = validateWorksheetSubmission(fields, { f1: '   ', f2: 0, f3: false });
  assert.equal(bad.valid, false);
  assert.deepEqual(bad.missingLabels, ['Goal', 'Readiness', 'Acknowledge']);

  const ok = validateWorksheetSubmission(fields, { f1: 'Finish Week 1 plan', f2: 4, f3: true });
  assert.equal(ok.valid, true);
});

test('Activity schema validates assignment, worksheet, and quiz definitions', () => {
  const parsed = activityInputSchema.safeParse({
    cohortId: 'coh_2027_alpha',
    weekId: 'wk_1_foundation',
    activityType: ActivityType.ASSIGNMENT,
    title: 'Baseline System Audit',
    instructions: 'Document your current study rhythm.',
    maxAttempts: 3,
    allowResubmission: true,
  });
  assert.equal(parsed.success, true);
});
