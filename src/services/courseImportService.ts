import { auth } from '../lib/firebase.ts';
import type { ParsedCourseDraft } from '../types/domain.ts';

export interface ParseCourseOutlineResult {
  courses: ParsedCourseDraft[];
  warnings: string[];
  unparsedExcerpt: string;
  model: string;
  parsedAt: string;
}

export async function parseCourseOutlineText(params: {
  rawText: string;
  institution?: string;
  department?: string;
  semesterLabel?: string;
}): Promise<ParseCourseOutlineResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to extract courses from your outline.');
  }
  const token = await user.getIdToken();
  const res = await fetch('/api/courses/parse-outline', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(params),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<ParseCourseOutlineResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error || 'Could not extract courses from the pasted outline.');
  }
  return {
    courses: Array.isArray(body.courses) ? body.courses : [],
    warnings: Array.isArray(body.warnings) ? body.warnings : [],
    unparsedExcerpt: typeof body.unparsedExcerpt === 'string' ? body.unparsedExcerpt : '',
    model: typeof body.model === 'string' ? body.model : 'gemini-helium',
    parsedAt: typeof body.parsedAt === 'string' ? body.parsedAt : new Date().toISOString(),
  };
}

export { fetchGatedWeekContent, type GatedWeekGatePayload } from './curriculumService.ts';
