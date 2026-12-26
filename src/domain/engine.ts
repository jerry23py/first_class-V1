import { z } from 'zod';
import {
  BlockType,
  CompletionKind,
  MasteryStatus,
  PublishStatus,
  SECTION_LABELS,
  SectionKey,
  type ContentBlock,
  type CurriculumWeek,
  type DeliveredBlock,
  type DeliveredWeek,
} from '../types/domain.ts';

export const ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;

export const safeIdSchema = z
  .string()
  .min(1, 'Identifier is required')
  .max(128, 'Identifier exceeds 128 characters')
  .regex(ID_PATTERN, 'Use only letters, numbers, hyphens, or underscores');

export const PLATFORM_VIDEO_PATH_PATTERN = /^\/api\/media\/videos\/(vid_[a-zA-Z0-9_-]{6,64})$/;

export function isPlatformVideoPath(raw?: string): boolean {
  if (!raw) return false;
  return PLATFORM_VIDEO_PATH_PATTERN.test(raw.trim());
}

export const safeUrlSchema = z
  .string()
  .max(1000, 'URL must be 1000 characters or fewer')
  .refine(
    (val) => {
      if (val === '') return true;
      if (isPlatformVideoPath(val)) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
      } catch {
        return false;
      }
    },
    'URL must start with https://, http://, or be an uploaded FIRST CLASS video path',
  );

export const programmeInputSchema = z.object({
  code: z.string().min(2).max(40).regex(ID_PATTERN, 'Code may use letters, numbers, hyphens, or underscores'),
  title: z.string().min(3).max(160),
  description: z.string().min(1).max(2000),
  durationWeeks: z.number().int().min(1).max(104),
  objectives: z.string().max(2000).optional(),
  targetAudience: z.string().max(500).optional(),
});

export const cohortInputSchema = z.object({
  code: z.string().min(2).max(40).regex(ID_PATTERN, 'Code may use letters, numbers, hyphens, or underscores'),
  name: z.string().min(3).max(140),
  programmeId: safeIdSchema,
  versionId: safeIdSchema,
  startDate: z.string().min(8).max(30),
  endDate: z.string().min(8).max(30),
  capacity: z.number().int().min(1).max(10000).optional(),
});

export const weekInputSchema = z.object({
  weekNumber: z.number().int().min(1).max(104),
  title: z.string().min(3).max(160),
  theme: z.string().max(200).optional(),
  centralQuestion: z.string().max(500).optional(),
  programmeStage: z.string().max(120).optional(),
  primaryOutcome: z.string().max(500).optional(),
  description: z.string().max(2000).optional(),
  whyItMatters: z.string().max(1000).optional(),
  estimatedMinutes: z.number().int().min(0).max(10000).optional(),
  visibleSectionKeys: z.array(z.nativeEnum(SectionKey)).min(1).max(12),
  learningObjectives: z.array(z.string().min(1).max(300)).max(20),
  competencies: z.array(z.string().min(1).max(64)).max(20),
  previousWeekHint: z.string().max(400).optional(),
  nextWeekHint: z.string().max(400).optional(),
});

export const contentBlockInputSchema = z.object({
  sectionKey: z.nativeEnum(SectionKey),
  moduleId: z.string().max(64).optional(),
  blockType: z.nativeEnum(BlockType),
  title: z.string().min(2).max(180),
  subtitle: z.string().max(240).optional(),
  summary: z.string().max(1000).optional(),
  body: z.string().max(20000).optional(),
  resourceUrl: safeUrlSchema.optional(),
  promptText: z.string().max(1500).optional(),
  keyTakeaways: z.array(z.string().min(1).max(300)).max(15).optional(),
  estimatedMinutes: z.number().int().min(0).max(1000).optional(),
  videoCompletionPercent: z.number().int().min(10).max(100).optional(),
  required: z.boolean(),
  downloadAllowed: z.boolean(),
});

export function sanitizeId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

export function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  if (isPlatformVideoPath(raw)) return true;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export interface PublishGateResult {
  allowed: boolean;
  reasons: string[];
}

/**
 * Spec §4.7: Prevent publication when mandatory sections or required fields are incomplete.
 */
export function checkWeekPublishGate(
  week: Pick<CurriculumWeek, 'title' | 'visibleSectionKeys' | 'learningObjectives'>,
  blocks: Array<Pick<ContentBlock, 'sectionKey' | 'blockType' | 'title' | 'body' | 'resourceUrl' | 'promptText'>>,
  mandatorySectionKeys: string[] = [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
): PublishGateResult {
  const reasons: string[] = [];

  if (!week.title || week.title.trim().length < 3) {
    reasons.push('Week title must be at least 3 characters.');
  }

  if (!week.learningObjectives || week.learningObjectives.length === 0) {
    reasons.push('Add at least one learning objective before publishing.');
  }

  for (const requiredSection of mandatorySectionKeys) {
    if (!week.visibleSectionKeys.includes(requiredSection as SectionKey)) {
      const label = SECTION_LABELS[requiredSection as SectionKey] ?? requiredSection;
      reasons.push(`Mandatory section "${label}" must be visible before publishing.`);
    }
  }

  if (blocks.length === 0) {
    reasons.push('Add at least one content block before publishing.');
  }

  for (const block of blocks) {
    if (block.blockType === BlockType.TEXT_LESSON && (!block.body || block.body.trim().length < 10)) {
      reasons.push(`Text lesson "${block.title}" needs lesson body content.`);
    }
    if (
      (block.blockType === BlockType.VIDEO ||
        block.blockType === BlockType.DOCUMENT_RESOURCE ||
        block.blockType === BlockType.LINK_EMBED) &&
      block.resourceUrl &&
      !isSafeHttpUrl(block.resourceUrl)
    ) {
      reasons.push(`Block "${block.title}" has an invalid URL (must use https:// or http://).`);
    }
    if (block.blockType === BlockType.REFLECTION && (!block.promptText || block.promptText.trim().length < 5)) {
      reasons.push(`Reflection "${block.title}" needs a prompt question.`);
    }
  }

  return { allowed: reasons.length === 0, reasons };
}

/**
 * Spec §4.7 & AT-05: Student may see a cohort week ONLY when explicitly released AND past its releaseAt time.
 */
export function isWeekReleasedForCohort(
  week: Pick<DeliveredWeek, 'isReleased' | 'releaseAt'>,
  now: Date = new Date(),
): boolean {
  if (!week.isReleased) return false;
  if (!week.releaseAt) return false;
  const releaseTime = Date.parse(week.releaseAt);
  if (Number.isNaN(releaseTime)) return false;
  return releaseTime <= now.getTime();
}

/**
 * Spec §4.1 & AT-15: Build an immutable revision snapshot before modifying a content block.
 */
export function buildRevisionSnapshot(
  block: ContentBlock,
  archivedBy: string,
): {
  blockId: string;
  contentVersion: number;
  title: string;
  sectionKey: string;
  blockType: string;
  summary: string;
  body: string;
  resourceUrl: string;
  promptText: string;
  status: string;
  archivedBy: string;
} {
  return {
    blockId: block.id,
    contentVersion: block.contentVersion,
    title: block.title,
    sectionKey: block.sectionKey,
    blockType: block.blockType,
    summary: block.summary ?? '',
    body: block.body ?? '',
    resourceUrl: block.resourceUrl ?? '',
    promptText: block.promptText ?? '',
    status: block.status,
    archivedBy,
  };
}

/**
 * Spec §4.5 & AT-04: Reorder items deterministically and reassign sequential orderIndex values.
 */
export function reorderByDirection<T extends { id: string; orderIndex: number }>(
  items: T[],
  targetId: string,
  direction: 'up' | 'down',
): T[] {
  const sorted = [...items].sort((a, b) => a.orderIndex - b.orderIndex);
  const idx = sorted.findIndex((item) => item.id === targetId);
  if (idx < 0) return sorted;
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= sorted.length) return sorted;
  const next = [...sorted];
  const temp = next[idx];
  next[idx] = next[swapIdx];
  next[swapIdx] = temp;
  return next.map((item, i) => ({ ...item, orderIndex: i }));
}

export interface ContentCompletionSummary {
  requiredTotal: number;
  requiredCompleted: number;
  optionalTotal: number;
  optionalCompleted: number;
  label: string;
  disclosure: string;
}

/**
 * Spec §5.5 & AT-09: Aggregate progress explicitly discloses it measures CONTENT completion only — never mastery.
 */
export function computeContentCompletionSummary(
  blocks: Array<Pick<DeliveredBlock, 'blockId' | 'required'>>,
  completedBlockIds: Set<string>,
): ContentCompletionSummary {
  const required = blocks.filter((b) => b.required);
  const optional = blocks.filter((b) => !b.required);
  const requiredCompleted = required.filter((b) => completedBlockIds.has(b.blockId)).length;
  const optionalCompleted = optional.filter((b) => completedBlockIds.has(b.blockId)).length;

  return {
    requiredTotal: required.length,
    requiredCompleted,
    optionalTotal: optional.length,
    optionalCompleted,
    label: `${requiredCompleted} of ${required.length} required items completed`,
    disclosure: 'Measures content viewing and completion only. Competency mastery requires separate rubric-based assessment.',
  };
}

/**
 * Spec §4.6 & AT-09: Content completion or reflection submission must never produce Demonstrated mastery.
 */
export function resolveMasteryFromCompletion(_kind: CompletionKind): MasteryStatus {
  return MasteryStatus.NOT_ASSESSED;
}

export function canTransitionPublishStatus(from: PublishStatus, to: PublishStatus): boolean {
  if (from === to) return true;
  const allowed: Record<PublishStatus, PublishStatus[]> = {
    [PublishStatus.DRAFT]: [PublishStatus.IN_PREPARATION, PublishStatus.READY_FOR_REVIEW, PublishStatus.PUBLISHED, PublishStatus.ARCHIVED],
    [PublishStatus.IN_PREPARATION]: [PublishStatus.DRAFT, PublishStatus.READY_FOR_REVIEW, PublishStatus.APPROVED, PublishStatus.ARCHIVED],
    [PublishStatus.READY_FOR_REVIEW]: [PublishStatus.IN_PREPARATION, PublishStatus.APPROVED, PublishStatus.ARCHIVED],
    [PublishStatus.APPROVED]: [PublishStatus.SCHEDULED, PublishStatus.PUBLISHED, PublishStatus.DRAFT, PublishStatus.ARCHIVED],
    [PublishStatus.SCHEDULED]: [PublishStatus.PUBLISHED, PublishStatus.APPROVED, PublishStatus.DRAFT, PublishStatus.ARCHIVED],
    [PublishStatus.PUBLISHED]: [PublishStatus.IN_PREPARATION, PublishStatus.ARCHIVED],
    [PublishStatus.ARCHIVED]: [PublishStatus.DRAFT],
  };
  return allowed[from]?.includes(to) ?? false;
}
