import type {
  AcademicCourse,
  CourseTopic,
  ParsedCourseDraft,
  ParsedTopicDraft,
} from '../types/domain.ts';

function normalizeCourseCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleOverlapScore(a: string, b: string): number {
  const tokensA = new Set(normalizeTitle(a).split(' ').filter((t) => t.length > 2));
  const tokensB = new Set(normalizeTitle(b).split(' ').filter((t) => t.length > 2));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let shared = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) shared += 1;
  }
  return shared / Math.min(tokensA.size, tokensB.size);
}

/**
 * Attaches duplicate detection metadata against existing registered courses in the target semester
 * (and flags duplicates within the same pasted batch).
 * Never auto-deletes or silently overwrites existing records — leaves resolution to the student.
 */
export function annotateCourseDuplicates(
  drafts: ParsedCourseDraft[],
  existingCourses: AcademicCourse[],
  semesterId: string,
): ParsedCourseDraft[] {
  const semesterCourses = existingCourses.filter((c) => c.semesterId === semesterId);
  const seenCodes = new Map<string, string>();

  return drafts.map((draft) => {
    const normCode = normalizeCourseCode(draft.code);
    const normTitle = normalizeTitle(draft.title);

    // Check against existing courses in this semester
    const exactCodeMatch = normCode
      ? semesterCourses.find((c) => normalizeCourseCode(c.code) === normCode)
      : undefined;
    const fuzzyTitleMatch = !exactCodeMatch && normTitle.length >= 4
      ? semesterCourses.find((c) => titleOverlapScore(c.title, draft.title) >= 0.8)
      : undefined;
    const match = exactCodeMatch ?? fuzzyTitleMatch;

    if (match) {
      return {
        ...draft,
        duplicateMatchCourseId: match.id,
        duplicateMatchReason: exactCodeMatch
          ? `Matches existing course code ${match.code} (${match.title}).`
          : `Similar title to existing course ${match.code} (${match.title}).`,
        duplicateAction: draft.duplicateAction ?? 'update_existing',
      };
    }

    // Check duplicate inside same pasted batch
    if (normCode && seenCodes.has(normCode)) {
      return {
        ...draft,
        reviewRequired: true,
        reviewNotes: [
          ...draft.reviewNotes,
          `Duplicate course code ${draft.code} also appears earlier in this paste (${seenCodes.get(normCode)}).`,
        ],
        duplicateMatchCourseId: null,
        duplicateMatchReason: `Appears more than once in this pasted outline.`,
        duplicateAction: draft.duplicateAction ?? 'create_new',
      };
    }

    if (normCode) {
      seenCodes.set(normCode, draft.title || draft.code);
    }

    return {
      ...draft,
      duplicateMatchCourseId: null,
      duplicateMatchReason: undefined,
      duplicateAction: draft.duplicateAction ?? 'create_new',
    };
  });
}

export function detectDuplicateTopics(
  topics: ParsedTopicDraft[],
  existingTopics: CourseTopic[],
): Set<string> {
  const existingTitles = new Set(existingTopics.map((t) => normalizeTitle(t.title)));
  const seenBatch = new Set<string>();
  const duplicates = new Set<string>();

  for (const topic of topics) {
    const key = normalizeTitle(topic.title);
    if (!key) continue;
    if (existingTitles.has(key) || seenBatch.has(key)) {
      duplicates.add(topic.id);
    } else {
      seenBatch.add(key);
    }
  }
  return duplicates;
}

/**
 * Splits a merged course draft into two separate courses at the specified topic index,
 * preserving all topics without losing data.
 */
export function splitCourseDraftAtTopic(
  draft: ParsedCourseDraft,
  splitTopicIndex: number,
): [ParsedCourseDraft, ParsedCourseDraft] {
  const safeIndex = Math.max(1, Math.min(draft.topics.length - 1, splitTopicIndex));
  const firstTopics = draft.topics.slice(0, safeIndex);
  const secondTopics = draft.topics.slice(safeIndex);

  const first: ParsedCourseDraft = {
    ...draft,
    topics: firstTopics,
    reviewNotes: [...draft.reviewNotes, 'Split from merged draft — verify course code and credit units.'],
    reviewRequired: true,
  };
  const second: ParsedCourseDraft = {
    id: `${draft.id}_split_${Date.now().toString(36)}`,
    code: `${draft.code}-B`.slice(0, 24),
    title: `${draft.title} (Part 2)`.slice(0, 160),
    creditUnits: null, // Never invent credit units for a split course
    description: '',
    lecturerOrClass: draft.lecturerOrClass,
    topics: secondTopics,
    confidence: 'low',
    reviewRequired: true,
    reviewNotes: ['Created by splitting a merged course — please enter the correct code, title, and credit units.'],
    duplicateMatchCourseId: null,
    duplicateAction: 'create_new',
  };

  return [first, second];
}

export function reorderTopicDrafts(
  topics: ParsedTopicDraft[],
  fromIndex: number,
  toIndex: number,
): ParsedTopicDraft[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= topics.length ||
    toIndex >= topics.length ||
    fromIndex === toIndex
  ) {
    return topics;
  }
  const next = [...topics];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function validateCourseDraftsForImport(drafts: ParsedCourseDraft[]): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (drafts.length === 0) {
    errors.push('Add or import at least one course before confirming.');
    return { valid: false, errors };
  }
  drafts.forEach((draft, idx) => {
    if (draft.duplicateAction === 'skip_existing') return;
    if (draft.code.trim().length < 2) {
      errors.push(`Course #${idx + 1} needs a valid course code (at least 2 characters).`);
    }
    if (draft.title.trim().length < 2) {
      errors.push(`Course #${idx + 1} needs a valid course title.`);
    }
    if (
      draft.creditUnits !== null &&
      (!Number.isFinite(draft.creditUnits) || draft.creditUnits < 0 || draft.creditUnits > 20)
    ) {
      errors.push(`Course ${draft.code || `#${idx + 1}`} credit units must be between 0 and 20, or left blank.`);
    }
  });
  return { valid: errors.length === 0, errors };
}
