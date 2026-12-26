import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRevisionSnapshot,
  canTransitionPublishStatus,
  checkWeekPublishGate,
  cohortInputSchema,
  computeContentCompletionSummary,
  contentBlockInputSchema,
  isSafeHttpUrl,
  isWeekReleasedForCohort,
  programmeInputSchema,
  reorderByDirection,
  resolveMasteryFromCompletion,
  safeIdSchema,
  safeUrlSchema,
  weekInputSchema,
} from '../src/domain/engine.ts';
import { resolveMediaAsset } from '../src/lib/storageAdapter.ts';
import {
  BlockType,
  CANDIDATE_METRICS,
  CompletionKind,
  MasteryStatus,
  MetricStatus,
  PublishStatus,
  SectionKey,
  type ContentBlock,
} from '../src/types/domain.ts';

test('AT-01: programme and cohort schemas allow configurable duration and reject invalid IDs', () => {
  const prog = programmeInputSchema.safeParse({
    code: 'FC-ATJ-12',
    title: 'Academic Transformation Journey',
    description: 'Configurable 12-week transformation programme.',
    durationWeeks: 16,
  });
  assert.equal(prog.success, true);

  const badProg = programmeInputSchema.safeParse({
    code: 'bad code!',
    title: 'A',
    description: '',
    durationWeeks: 0,
  });
  assert.equal(badProg.success, false);

  const cohort = cohortInputSchema.safeParse({
    code: '2027-ALPHA',
    name: 'Cohort Alpha',
    programmeId: 'prog_fc_transformation',
    versionId: 'prog_fc_transformation_v1',
    startDate: '2027-01-11',
    endDate: '2027-04-04',
  });
  assert.equal(cohort.success, true);

  const badId = safeIdSchema.safeParse('a'.repeat(200));
  assert.equal(badId.success, false);
});

test('AT-02 & AT-03: reusable week and content block schemas enforce blueprint constraints', () => {
  const week = weekInputSchema.safeParse({
    weekNumber: 13,
    title: 'Synthesis & Exam Readiness',
    visibleSectionKeys: [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN, SectionKey.REVIEW],
    learningObjectives: ['Consolidate retrieval systems'],
    competencies: ['comp_synthesis'],
  });
  assert.equal(week.success, true);

  const block = contentBlockInputSchema.safeParse({
    sectionKey: SectionKey.LEARN,
    blockType: BlockType.VIDEO,
    title: 'Weekly Focus Walkthrough',
    resourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    required: true,
    downloadAllowed: false,
  });
  assert.equal(block.success, true);
});

test('AT-04: reordering blocks reassigns deterministic sequential orderIndex values', () => {
  const items = [
    { id: 'b1', orderIndex: 0 },
    { id: 'b2', orderIndex: 1 },
    { id: 'b3', orderIndex: 2 },
  ];
  const movedUp = reorderByDirection(items, 'b3', 'up');
  assert.deepEqual(
    movedUp.map((i) => ({ id: i.id, orderIndex: i.orderIndex })),
    [
      { id: 'b1', orderIndex: 0 },
      { id: 'b3', orderIndex: 1 },
      { id: 'b2', orderIndex: 2 },
    ],
  );
  const unchanged = reorderByDirection(items, 'b1', 'up');
  assert.equal(unchanged[0].id, 'b1');
});

test('AT-05: publishing gate blocks incomplete mandatory sections, empty blocks, or missing text body', () => {
  const incomplete = checkWeekPublishGate(
    {
      title: 'Week 1',
      visibleSectionKeys: [SectionKey.REVIEW],
      learningObjectives: [],
    },
    [],
    [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
  );
  assert.equal(incomplete.allowed, false);
  assert.ok(incomplete.reasons.length >= 3);

  const incompleteText = checkWeekPublishGate(
    {
      title: 'Week 1: Clarity',
      visibleSectionKeys: [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
      learningObjectives: ['Map baseline'],
    },
    [
      {
        sectionKey: SectionKey.LEARN,
        blockType: BlockType.TEXT_LESSON,
        title: 'Lesson 1',
        body: 'short',
      },
    ],
    [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
  );
  assert.equal(incompleteText.allowed, false);

  const valid = checkWeekPublishGate(
    {
      title: 'Week 1: Clarity',
      visibleSectionKeys: [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
      learningObjectives: ['Map baseline'],
    },
    [
      {
        sectionKey: SectionKey.LEARN,
        blockType: BlockType.TEXT_LESSON,
        title: 'Lesson 1',
        body: 'Complete lesson content describing the structured weekly academic operating system.',
      },
    ],
    [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
  );
  assert.equal(valid.allowed, true);
  assert.equal(valid.reasons.length, 0);
});

test('AT-05 & AT-11: cohort week visibility requires both isReleased=true and past releaseAt timestamp', () => {
  const now = new Date('2027-01-15T12:00:00.000Z');
  assert.equal(isWeekReleasedForCohort({ isReleased: false, releaseAt: '2027-01-10T00:00:00.000Z' }, now), false);
  assert.equal(isWeekReleasedForCohort({ isReleased: true, releaseAt: '2027-02-01T00:00:00.000Z' }, now), false);
  assert.equal(isWeekReleasedForCohort({ isReleased: true, releaseAt: '2027-01-10T00:00:00.000Z' }, now), true);
  assert.equal(isWeekReleasedForCohort({ isReleased: true, releaseAt: 'invalid-date' }, now), false);
});

test('AT-09: content completion and reflections never produce Demonstrated mastery', () => {
  assert.equal(resolveMasteryFromCompletion(CompletionKind.CONTENT_VIEWED), MasteryStatus.NOT_ASSESSED);
  assert.equal(resolveMasteryFromCompletion(CompletionKind.CONTENT_COMPLETED), MasteryStatus.NOT_ASSESSED);
  assert.equal(resolveMasteryFromCompletion(CompletionKind.REFLECTION_SUBMITTED), MasteryStatus.NOT_ASSESSED);

  const summary = computeContentCompletionSummary(
    [
      { blockId: 'b1', required: true },
      { blockId: 'b2', required: true },
      { blockId: 'b3', required: false },
    ],
    new Set(['b1', 'b3']),
  );
  assert.equal(summary.requiredCompleted, 1);
  assert.equal(summary.requiredTotal, 2);
  assert.match(summary.disclosure, /mastery/i);
});

test('AT-13: candidate metrics ship unconfigured with honest missing-data labels', () => {
  assert.ok(CANDIDATE_METRICS.length >= 6);
  for (const metric of CANDIDATE_METRICS) {
    assert.equal(metric.status, MetricStatus.NOT_CONFIGURED);
    assert.ok(metric.missingDataLabel.length > 0);
  }
});

test('AT-15: content revision snapshot preserves prior contentVersion and body fields', () => {
  const block: ContentBlock = {
    id: 'blk_1',
    programmeId: 'prog_1',
    versionId: 'ver_1',
    weekId: 'wk_1',
    sectionKey: SectionKey.LEARN,
    orderIndex: 0,
    blockType: BlockType.TEXT_LESSON,
    title: 'Original Lesson Title',
    summary: 'Original summary',
    body: 'Original body content before revision.',
    providerAdapter: 'inline_content',
    required: true,
    downloadAllowed: false,
    status: PublishStatus.PUBLISHED,
    contentVersion: 1,
    updatedBy: 'admin_uid',
  };
  const snapshot = buildRevisionSnapshot(block, 'admin_uid');
  assert.equal(snapshot.blockId, 'blk_1');
  assert.equal(snapshot.contentVersion, 1);
  assert.equal(snapshot.title, 'Original Lesson Title');
  assert.equal(snapshot.body, 'Original body content before revision.');
});

test('Security: URL validator and media adapter block javascript/data schemes', () => {
  assert.equal(isSafeHttpUrl('https://example.com/resource.pdf'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);

  assert.equal(safeUrlSchema.safeParse('javascript:alert(1)').success, false);
  const resolved = resolveMediaAsset('javascript:alert(1)', BlockType.LINK_EMBED);
  assert.equal(resolved.safeUrl, null);
  assert.equal(resolved.embedUrl, null);

  const yt = resolveMediaAsset('https://www.youtube.com/watch?v=abc12345', BlockType.VIDEO);
  assert.equal(yt.embedUrl, 'https://www.youtube-nocookie.com/embed/abc12345');
});

test('Publish state transition matrix prevents invalid jumps', () => {
  assert.equal(canTransitionPublishStatus(PublishStatus.DRAFT, PublishStatus.PUBLISHED), true);
  assert.equal(canTransitionPublishStatus(PublishStatus.ARCHIVED, PublishStatus.PUBLISHED), false);
  assert.equal(canTransitionPublishStatus(PublishStatus.ARCHIVED, PublishStatus.DRAFT), true);
});
