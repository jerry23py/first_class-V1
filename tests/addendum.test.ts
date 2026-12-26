import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAcademicState,
} from '../src/domain/academicEngine.ts';
import {
  scoreQuizAttempt,
} from '../src/domain/assessmentEngine.ts';
import {
  annotateCourseDuplicates,
  reorderTopicDrafts,
  splitCourseDraftAtTopic,
  validateCourseDraftsForImport,
} from '../src/domain/courseImportEngine.ts';
import {
  evaluateProgrammeProgression,
} from '../src/domain/progressionEngine.ts';
import {
  buildStructuredQueryBody,
} from '../server/progressionAuth.ts';
import {
  ActivityType,
  CompletionKind,
  MasteryStatus,
  SectionKey,
  SubmissionStatus,
  type AcademicCourse,
  type DeliveredWeek,
  type LearningActivity,
  type ParsedCourseDraft,
  type QuizAttempt,
  type QuizQuestion,
  type StudentAcademicProfile,
} from '../src/types/domain.ts';

function makeWeeks(count: number, releaseAt = '2026-01-01T00:00:00.000Z'): DeliveredWeek[] {
  return Array.from({ length: count }, (_, idx) => {
    const n = idx + 1;
    return {
      id: `wk_${n}`,
      cohortId: 'coh_1',
      programmeId: 'prg_1',
      versionId: 'ver_1',
      weekId: `wk_${n}`,
      weekNumber: n,
      title: `Week ${n} Mastery`,
      visibleSectionKeys: [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
      learningObjectives: [`Objective ${n}`],
      competencies: [`COMP_${n}`],
      progressionPolicy: {
        enabled: true,
        sequentialUnlock: true,
        requireAllBlocks: false,
        requireQuizPass: true,
        minQuizPassPct: 70,
        requireApprovedAssignment: false,
      },
      isReleased: true,
      releaseAt,
      releaseVersion: 1,
      releasedBy: 'admin_1',
    };
  });
}

function makeQuizzes(count: number): LearningActivity[] {
  return Array.from({ length: count }, (_, idx) => {
    const n = idx + 1;
    return {
      id: `quiz_${n}`,
      cohortId: 'coh_1',
      weekId: `wk_${n}`,
      activityType: ActivityType.QUIZ,
      title: `Week ${n} Quiz`,
      instructions: 'Complete the quiz to unlock the next week.',
      maxAttempts: 3,
      passScore: 7,
      allowResubmission: true,
      isPublished: true,
      contentVersion: 1,
      createdBy: 'admin_1',
    };
  });
}

test('Addendum Test #1: 12-week programme exposes ALL 12 weeks with progress metrics', () => {
  const weeks = makeWeeks(12);
  const quizzes = makeQuizzes(12);
  const overview = evaluateProgrammeProgression({
    weeks,
    activities: quizzes,
    completions: [],
    quizAttempts: [],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
  });

  assert.equal(overview.totalWeeks, 12);
  assert.equal(overview.weeks.length, 12);
  assert.equal(overview.unlockedWeeks, 1);
  assert.equal(overview.lockedWeeks, 11);
  assert.equal(overview.overallProgressPct, 0);
  assert.equal(overview.weeks[0].isUnlocked, true);
  assert.equal(overview.weeks[1].isUnlocked, false);
  assert.equal(overview.weeks[1].state, 'locked');
  assert.match(overview.weeks[1].lockReason ?? '', /Complete Week 1/i);
  assert.equal(overview.weeks[11].isUnlocked, false);
});

test('Addendum Test #2 & #3: Failed quiz keeps Week 2 locked; retry & pass unlocks Week 2 while preserving both attempts', () => {
  const weeks = makeWeeks(3);
  const quizzes = makeQuizzes(3);

  const failedAttempt: QuizAttempt = {
    id: 'qa_1',
    cohortId: 'coh_1',
    activityId: 'quiz_1',
    weekId: 'wk_1',
    userId: 'u_1',
    attemptNumber: 1,
    answers: {},
    autoScore: 5,
    maxScore: 10,
    passed: false,
    requiresManualReview: false,
    contentVersion: 1,
  };

  const afterFail = evaluateProgrammeProgression({
    weeks,
    activities: quizzes,
    completions: [],
    quizAttempts: [failedAttempt],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
  });

  assert.equal(afterFail.weeks[0].state, 'assessment_failed');
  assert.equal(afterFail.weeks[0].isCompleted, false);
  assert.equal(afterFail.weeks[1].isUnlocked, false);
  assert.equal(afterFail.weeks[1].state, 'locked');

  const passedAttempt: QuizAttempt = {
    id: 'qa_2',
    cohortId: 'coh_1',
    activityId: 'quiz_1',
    weekId: 'wk_1',
    userId: 'u_1',
    attemptNumber: 2,
    answers: {},
    autoScore: 8,
    maxScore: 10,
    passed: true,
    requiresManualReview: false,
    contentVersion: 1,
  };

  const afterPass = evaluateProgrammeProgression({
    weeks,
    activities: quizzes,
    completions: [],
    quizAttempts: [failedAttempt, passedAttempt],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
  });

  assert.equal(afterPass.weeks[0].isCompleted, true);
  assert.equal(afterPass.weeks[0].quizSummary.attemptsCount, 2);
  assert.equal(afterPass.weeks[1].isUnlocked, true);
  assert.equal(afterPass.weeks[2].isUnlocked, false);
  assert.equal(afterPass.completedWeeks, 1);
  assert.equal(afterPass.overallProgressPct, 33);
});

test('Addendum Test #4: Objective quiz grader handles single_choice, multiple_select, true_false, and short_answer acceptableAnswers', () => {
  const questions: QuizQuestion[] = [
    {
      id: 'q1',
      prompt: 'Capital of France?',
      questionType: 'single_choice',
      options: ['Paris', 'Berlin'],
      correctAnswer: 'Paris',
      points: 2,
    },
    {
      id: 'q2',
      prompt: 'Select all prime numbers.',
      questionType: 'multiple_select',
      options: ['2', '3', '4', '5'],
      correctAnswer: '5, 2, 3',
      points: 3,
    },
    {
      id: 'q3',
      prompt: 'Water boils at 100C at sea level.',
      questionType: 'true_false',
      options: ['True', 'False'],
      correctAnswer: 'True',
      points: 1,
    },
    {
      id: 'q4',
      prompt: 'Name the powerhouse of the cell.',
      questionType: 'short_answer',
      acceptableAnswers: ['mitochondria', 'mitochondrion'],
      points: 4,
    },
  ];

  const passRes = scoreQuizAttempt(
    questions,
    {
      q1: 'paris',
      q2: JSON.stringify(['3', '5', '2']),
      q3: 'True',
      q4: '  Mitochondria  ',
    },
    7,
  );

  assert.equal(passRes.autoScore, 10);
  assert.equal(passRes.maxScore, 10);
  assert.equal(passRes.passed, true);
  assert.equal(passRes.requiresManualReview, false);

  // Short answer WITHOUT configured acceptableAnswers MUST stay manual review and NOT auto-pass
  const manualRes = scoreQuizAttempt(
    [
      {
        id: 'q_open',
        prompt: 'Explain systems thinking.',
        questionType: 'short_answer',
        points: 10,
      },
    ],
    { q_open: 'Some student essay.' },
    5,
  );
  assert.equal(manualRes.requiresManualReview, true);
  assert.equal(manualRes.passed, false);
});

test('Addendum Test #5: Cohort scheduled releaseAt AND sequential assessment gate are BOTH enforced', () => {
  const weeks = makeWeeks(2);
  weeks[1].releaseAt = '2027-01-01T00:00:00.000Z';
  const quizzes = makeQuizzes(2);

  const overview = evaluateProgrammeProgression({
    weeks,
    activities: quizzes,
    completions: [],
    quizAttempts: [
      {
        id: 'qa_pass_1',
        cohortId: 'coh_1',
        activityId: 'quiz_1',
        weekId: 'wk_1',
        userId: 'u_1',
        attemptNumber: 1,
        answers: {},
        autoScore: 9,
        maxScore: 10,
        passed: true,
        requiresManualReview: false,
        contentVersion: 1,
      },
    ],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
  });

  // Week 1 passed, yet Week 2 MUST remain locked because its scheduled releaseAt is in the future!
  assert.equal(overview.weeks[0].isCompleted, true);
  assert.equal(overview.weeks[1].isScheduleReleased, false);
  assert.equal(overview.weeks[1].isUnlocked, false);
  assert.equal(overview.weeks[1].state, 'awaiting_scheduled_release');
});

test('Addendum Test #6: Video engagement & assignment submission never auto-pass mastery or skip human approval', () => {
  const weeks = makeWeeks(2);
  weeks[0].progressionPolicy = {
    enabled: true,
    sequentialUnlock: true,
    requireAllBlocks: false,
    requireQuizPass: false,
    minQuizPassPct: 60,
    requireApprovedAssignment: true,
  };
  const assignment: LearningActivity = {
    id: 'asmt_1',
    cohortId: 'coh_1',
    weekId: 'wk_1',
    activityType: ActivityType.ASSIGNMENT,
    title: 'Week 1 Reflection Essay',
    instructions: 'Submit for review.',
    maxAttempts: 2,
    allowResubmission: true,
    isPublished: true,
    contentVersion: 1,
    createdBy: 'admin_1',
  };

  const submittedOnly = evaluateProgrammeProgression({
    weeks,
    activities: [assignment],
    completions: [
      {
        id: 'c_1',
        userId: 'u_1',
        cohortId: 'coh_1',
        programmeId: 'prg_1',
        versionId: 'ver_1',
        weekId: 'wk_1',
        blockId: 'vid_1',
        blockType: 'video' as never,
        contentVersion: 1,
        recordKind: CompletionKind.CONTENT_COMPLETED,
      },
    ],
    quizAttempts: [],
    submissions: [
      {
        id: 'sub_1',
        cohortId: 'coh_1',
        activityId: 'asmt_1',
        weekId: 'wk_1',
        userId: 'u_1',
        studentName: 'Ada',
        status: SubmissionStatus.SUBMITTED,
        textResponse: 'My response.',
        artifactUrl: '',
        attemptNumber: 1,
        contentVersion: 1,
      },
    ],
    masteryRecords: [{ id: 'm1', userId: 'u_1', cohortId: 'coh_1', competencyCode: 'COMP_1', status: MasteryStatus.NOT_ASSESSED, assessedBy: 'admin_1' }],
    nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
  });

  // Submitted assignment awaiting human approval MUST NOT auto-unlock Week 2!
  assert.equal(submittedOnly.weeks[0].isCompleted, false);
  assert.equal(submittedOnly.weeks[0].evidenceSummary.videoEngagementCount, 1);
  assert.equal(submittedOnly.weeks[0].evidenceSummary.masteryDemonstratedCount, 0);
  assert.equal(submittedOnly.weeks[1].isUnlocked, false);
});

test('Addendum Test #7: Bulk course import duplicate detection, topic reordering, course splitting & nullable credit units', () => {
  const existing: AcademicCourse[] = [
    {
      id: 'crs_existing',
      userId: 'u_1',
      semesterId: 'sem_1',
      code: 'CSC 201',
      title: 'Data Structures & Algorithms',
      creditUnits: 3,
    },
  ];
  const drafts: ParsedCourseDraft[] = [
    {
      id: 'd1',
      code: 'CSC201',
      title: 'Data Structures and Algorithms',
      creditUnits: null,
      description: '',
      lecturerOrClass: '',
      topics: [
        { id: 't1', title: 'Arrays', subtopics: [], confidence: 'high', reviewRequired: false },
        { id: 't2', title: 'Trees', subtopics: [], confidence: 'high', reviewRequired: false },
      ],
      confidence: 'medium',
      reviewRequired: true,
      reviewNotes: ['Credit units unspecified'],
    },
    {
      id: 'd2',
      code: 'MTH 202',
      title: 'Linear Algebra',
      creditUnits: null,
      description: '',
      lecturerOrClass: '',
      topics: [
        { id: 't3', title: 'Vectors', subtopics: [], confidence: 'high', reviewRequired: false },
        { id: 't4', title: 'SQL Joins', subtopics: [], confidence: 'low', reviewRequired: true },
      ],
      confidence: 'medium',
      reviewRequired: true,
      reviewNotes: [],
    },
  ];

  const annotated = annotateCourseDuplicates(drafts, existing, 'sem_1');
  assert.equal(annotated[0].duplicateMatchCourseId, 'crs_existing');
  assert.equal(annotated[1].duplicateMatchCourseId, null);

  // Split merged course without inventing credit units
  const [partA, partB] = splitCourseDraftAtTopic(annotated[1], 1);
  assert.equal(partA.topics.length, 1);
  assert.equal(partB.topics.length, 1);
  assert.equal(partB.creditUnits, null);

  // Reorder topics cleanly
  const reordered = reorderTopicDrafts(annotated[0].topics, 1, 0);
  assert.equal(reordered[0].title, 'Trees');
  assert.equal(reordered[1].title, 'Arrays');

  // Validation allows null credit units (never forces invented values!)
  const check = validateCourseDraftsForImport(annotated);
  assert.equal(check.valid, true);
});

test('Addendum Test #8: Course registration context initializes Academic State honestly without granting mastery or inventing scores', () => {
  const profile: StudentAcademicProfile = {
    userId: 'u_1',
    institution: 'University of Lagos',
    department: 'Computer Science',
    level: '200 Level',
    programmeName: 'B.Sc. Computer Science',
    cgpaScale: 5,
    cgpaSource: 'self_reported',
    onboardingCompleted: true,
    onboardingCompletedAt: '2026-06-01T10:00:00.000Z',
  };
  const courses: AcademicCourse[] = [
    { id: 'c1', userId: 'u_1', semesterId: 'sem_1', code: 'CSC201', title: 'DSA', creditUnits: null },
  ];

  const state = buildAcademicState({
    profile,
    courses,
    assessments: [],
    sessions: [],
  });

  assert.equal(state.semester.scorePct, null);
  assert.equal(state.semester.status, 'NOT_MEASURED');
  assert.equal(state.courses[0].measurement.verifiedMasteryPct, null);
  assert.equal(state.courses[0].measurement.scorePct, null);
});

test('Addendum Test #9: Server progression queries include boolean release/publish filters required by Firestore rules', () => {
  const weeksQuery = buildStructuredQueryBody({
    collectionId: 'deliveredWeeks',
    filters: [{ field: 'isReleased', value: true }],
  });
  assert.deepEqual(weeksQuery.structuredQuery.from, [{ collectionId: 'deliveredWeeks', allDescendants: false }]);
  assert.deepEqual(weeksQuery.structuredQuery.where, {
    fieldFilter: {
      field: { fieldPath: 'isReleased' },
      op: 'EQUAL',
      value: { booleanValue: true },
    },
  });

  const activitiesQuery = buildStructuredQueryBody({
    collectionId: 'activities',
    filters: [{ field: 'isPublished', value: true }],
  });
  assert.deepEqual(activitiesQuery.structuredQuery.where, {
    fieldFilter: {
      field: { fieldPath: 'isPublished' },
      op: 'EQUAL',
      value: { booleanValue: true },
    },
  });

  const scopedQuery = buildStructuredQueryBody({
    collectionId: 'completionRecords',
    filters: [
      { field: 'userId', value: 'u_1' },
      { field: 'cohortId', value: 'coh_1' },
    ],
  });
  assert.deepEqual(scopedQuery.structuredQuery.where, {
    compositeFilter: {
      op: 'AND',
      filters: [
        { fieldFilter: { field: { fieldPath: 'userId' }, op: 'EQUAL', value: { stringValue: 'u_1' } } },
        { fieldFilter: { field: { fieldPath: 'cohortId' }, op: 'EQUAL', value: { stringValue: 'coh_1' } } },
      ],
    },
  });
});
