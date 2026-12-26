import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_WEEK_MODULES,
  evaluateProgrammeProgression,
  resolveWeekModules,
} from '../src/domain/progressionEngine.ts';
import {
  ActivityType,
  BlockType,
  CompletionKind,
  SectionKey,
  type CompletionRecord,
  type DeliveredBlock,
  type DeliveredWeek,
  type LearningActivity,
  type QuizAttempt,
} from '../src/types/domain.ts';

function makeWeek(weekNumber: number, overrides: Partial<DeliveredWeek> = {}): DeliveredWeek {
  return {
    id: `wk_${weekNumber}`,
    cohortId: 'coh_1',
    programmeId: 'prog_1',
    versionId: 'ver_1',
    weekId: `wk_${weekNumber}`,
    weekNumber,
    title: `Week ${weekNumber}`,
    visibleSectionKeys: [SectionKey.LEARN, SectionKey.PRACTISE],
    learningObjectives: [],
    competencies: [],
    isReleased: true,
    releaseAt: '2025-01-01T00:00:00.000Z',
    releaseVersion: 1,
    releasedBy: 'admin_1',
    ...overrides,
  };
}

function makeModuleQuiz(weekId: string, moduleId: string, passScore = 60): LearningActivity {
  return {
    id: `quiz_${weekId}_${moduleId}`,
    cohortId: 'coh_1',
    weekId,
    moduleId,
    activityType: ActivityType.QUIZ,
    title: `${moduleId} Assessment`,
    instructions: 'Answer all questions.',
    maxAttempts: 3,
    passScore,
    allowResubmission: true,
    quizQuestions: [
      {
        id: 'q1',
        prompt: 'Sample objective question',
        questionType: 'true_false',
        options: ['True', 'False'],
        correctAnswer: 'True',
        points: 100,
      },
    ],
    isPublished: true,
    contentVersion: 1,
    createdBy: 'admin_1',
  };
}

function makeAttempt(
  activity: LearningActivity,
  score: number,
  maxScore = 100,
  overrides: Partial<QuizAttempt> = {},
): QuizAttempt {
  return {
    id: `att_${activity.id}_${score}_${Date.now()}`,
    cohortId: activity.cohortId,
    activityId: activity.id,
    weekId: activity.weekId,
    userId: 'user_1',
    attemptNumber: 1,
    answers: { q1: 'True' },
    autoScore: score,
    maxScore,
    passed: score >= (activity.passScore || 60),
    requiresManualReview: false,
    contentVersion: 1,
    ...overrides,
  };
}

test('resolveWeekModules defaults cleanly to 4 neutral editable module slots', () => {
  const mods = resolveWeekModules(null);
  assert.equal(mods.length, 4);
  assert.deepEqual(
    mods.map((m) => m.id),
    DEFAULT_WEEK_MODULES.map((m) => m.id),
  );
  assert.deepEqual(
    mods.map((m) => m.title),
    ['Module 1', 'Module 2', 'Module 3', 'Module 4'],
  );
});

test('sequential module gating locks Module 2 until Module 1 quiz is passed', () => {
  const wk1 = makeWeek(1);
  const wk2 = makeWeek(2);
  const q1 = makeModuleQuiz('wk_1', 'mod_1');
  const q2 = makeModuleQuiz('wk_1', 'mod_2');
  const q3 = makeModuleQuiz('wk_1', 'mod_3');
  const q4 = makeModuleQuiz('wk_1', 'mod_4');

  const initial = evaluateProgrammeProgression({
    weeks: [wk1, wk2],
    activities: [q1, q2, q3, q4],
    completions: [],
    quizAttempts: [],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2025-02-01T00:00:00.000Z'),
  });

  const w1 = initial.weeks[0];
  assert.equal(w1.modules.length, 4);
  assert.equal(w1.modules[0].isUnlocked, true);
  assert.equal(w1.modules[1].isUnlocked, false);
  assert.equal(w1.modules[2].isUnlocked, false);
  assert.equal(w1.modules[3].isUnlocked, false);
  assert.equal(initial.weeks[1].isUnlocked, false);

  // Passing Module 1 unlocks Module 2, keeps Module 3 locked, and Week 2 locked
  const afterM1 = evaluateProgrammeProgression({
    weeks: [wk1, wk2],
    activities: [q1, q2, q3, q4],
    completions: [],
    quizAttempts: [makeAttempt(q1, 80)],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2025-02-01T00:00:00.000Z'),
  });

  assert.equal(afterM1.weeks[0].modules[0].isCompleted, true);
  assert.equal(afterM1.weeks[0].modules[1].isUnlocked, true);
  assert.equal(afterM1.weeks[0].modules[2].isUnlocked, false);
  assert.equal(afterM1.weeks[0].isCompleted, false);
  assert.equal(afterM1.weeks[1].isUnlocked, false);
});

test('failed module quiz blocks progression and marks assessment_failed', () => {
  const wk1 = makeWeek(1);
  const q1 = makeModuleQuiz('wk_1', 'mod_1');
  const q2 = makeModuleQuiz('wk_1', 'mod_2');

  const res = evaluateProgrammeProgression({
    weeks: [wk1],
    activities: [q1, q2],
    completions: [],
    quizAttempts: [makeAttempt(q1, 40, 100, { passed: false })],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2025-02-01T00:00:00.000Z'),
  });

  const m1 = res.weeks[0].modules[0];
  assert.equal(m1.state, 'assessment_failed');
  assert.equal(m1.isCompleted, false);
  assert.equal(res.weeks[0].modules[1].isUnlocked, false);
});

test('subjective quiz awaiting manual review never auto-passes or unlocks next module', () => {
  const wk1 = makeWeek(1);
  const q1 = makeModuleQuiz('wk_1', 'mod_1');
  const q2 = makeModuleQuiz('wk_1', 'mod_2');

  const res = evaluateProgrammeProgression({
    weeks: [wk1],
    activities: [q1, q2],
    completions: [],
    quizAttempts: [makeAttempt(q1, 0, 100, { passed: false, requiresManualReview: true })],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2025-02-01T00:00:00.000Z'),
  });

  const m1 = res.weeks[0].modules[0];
  assert.equal(m1.state, 'awaiting_review');
  assert.equal(m1.assessment.pendingManualReview, true);
  assert.equal(m1.isCompleted, false);
  assert.equal(res.weeks[0].modules[1].isUnlocked, false);
});

test('video/content completion alone never marks a module completed when assessment is required', () => {
  const wk1 = makeWeek(1);
  const q1 = makeModuleQuiz('wk_1', 'mod_1');
  const block: DeliveredBlock = {
    id: 'blk_1',
    cohortId: 'coh_1',
    weekId: 'wk_1',
    blockId: 'blk_1',
    sectionKey: SectionKey.LEARN,
    moduleId: 'mod_1',
    orderIndex: 0,
    blockType: BlockType.VIDEO,
    title: 'Intro Video',
    required: true,
    downloadAllowed: false,
    contentVersion: 1,
    isReleased: true,
    releasedBy: 'admin_1',
  };
  const completion: CompletionRecord = {
    id: 'cmp_1',
    userId: 'user_1',
    cohortId: 'coh_1',
    programmeId: 'prog_1',
    versionId: 'ver_1',
    weekId: 'wk_1',
    blockId: 'blk_1',
    blockType: BlockType.VIDEO,
    contentVersion: 1,
    recordKind: CompletionKind.CONTENT_COMPLETED,
  };

  const res = evaluateProgrammeProgression({
    weeks: [wk1],
    activities: [q1],
    completions: [completion],
    quizAttempts: [],
    submissions: [],
    masteryRecords: [],
    blocksByWeek: { wk_1: [block] },
    nowMs: Date.parse('2025-02-01T00:00:00.000Z'),
  });

  const m1 = res.weeks[0].modules[0];
  assert.equal(m1.completedBlocksCount, 1);
  assert.equal(m1.assessment.passed, false);
  assert.equal(m1.isCompleted, false);
  assert.equal(res.weeks[0].modules[1].isUnlocked, false);
});

test('passing all four required module assessments completes week and unlocks next week', () => {
  const wk1 = makeWeek(1);
  const wk2 = makeWeek(2);
  const q1 = makeModuleQuiz('wk_1', 'mod_1');
  const q2 = makeModuleQuiz('wk_1', 'mod_2');
  const q3 = makeModuleQuiz('wk_1', 'mod_3');
  const q4 = makeModuleQuiz('wk_1', 'mod_4');

  const res = evaluateProgrammeProgression({
    weeks: [wk1, wk2],
    activities: [q1, q2, q3, q4],
    completions: [],
    quizAttempts: [
      makeAttempt(q1, 80),
      makeAttempt(q2, 75),
      makeAttempt(q3, 90),
      makeAttempt(q4, 65),
    ],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2025-02-01T00:00:00.000Z'),
  });

  assert.equal(res.weeks[0].completedModulesCount, 4);
  assert.equal(res.weeks[0].isCompleted, true);
  assert.equal(res.weeks[1].isUnlocked, true);
});

test('Week 2 lock reason accurately reflects Week 1 having no assessment and exposes blockingWeekId', () => {
  const wk1 = makeWeek(1);
  const wk2 = makeWeek(2);
  const wk2Quiz = makeModuleQuiz('wk_2', '');
  wk2Quiz.moduleId = undefined;
  wk2Quiz.title = 'understanding';

  const res = evaluateProgrammeProgression({
    weeks: [wk1, wk2],
    activities: [wk2Quiz],
    completions: [],
    quizAttempts: [],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2025-02-01T00:00:00.000Z'),
  });

  const w2 = res.weeks[1];
  assert.equal(w2.isUnlocked, false);
  assert.equal(w2.blockingWeekId, 'wk_1');
  assert.equal(w2.blockingWeekNumber, 1);
  assert.equal(w2.lockReason?.includes('required assessment'), false);
  assert.equal(w2.lockReason, "Complete Week 1's activities to unlock Week 2.");
});

test('Week 1 without quiz keeps Week 2 unlocked when blocksByWeek retains Week 1 blocks', () => {
  const wk1 = makeWeek(1);
  const wk2 = makeWeek(2);
  const wk1Block: DeliveredBlock = {
    id: 'blk_w1',
    cohortId: 'coh_1',
    weekId: 'wk_1',
    blockId: 'blk_w1',
    sectionKey: SectionKey.LEARN,
    orderIndex: 0,
    blockType: BlockType.TEXT_LESSON,
    title: 'Orientation',
    required: false,
    downloadAllowed: false,
    contentVersion: 1,
    isReleased: true,
    releasedBy: 'admin_1',
  };

  const res = evaluateProgrammeProgression({
    weeks: [wk1, wk2],
    blocksByWeek: { wk_1: [wk1Block] },
    activities: [],
    completions: [],
    quizAttempts: [],
    submissions: [],
    masteryRecords: [],
    nowMs: Date.parse('2025-02-01T00:00:00.000Z'),
  });

  assert.equal(res.weeks[1].isUnlocked, true);
});

