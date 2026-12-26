import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import type { ParsedCourseDraft, ParsedTopicDraft } from '../src/types/domain.ts';

export const COURSE_IMPORT_MODEL = 'gemini-helium';

export const courseOutlineParseRequestSchema = z.object({
  rawText: z
    .string()
    .trim()
    .min(10, 'Paste at least a short course outline before parsing.')
    .max(35000, 'Pasted outline exceeds the 35,000 character limit. Split it into smaller batches.'),
  institution: z.string().trim().max(140).optional(),
  department: z.string().trim().max(120).optional(),
  semesterLabel: z.string().trim().max(100).optional(),
});

export type CourseOutlineParseRequest = z.infer<typeof courseOutlineParseRequestSchema>;

export interface CourseOutlineParseResponse {
  courses: ParsedCourseDraft[];
  warnings: string[];
  unparsedExcerpt: string;
  model: string;
  parsedAt: string;
}

const SYSTEM_INSTRUCTION = [
  'You are an academic curriculum parser for FIRST CLASS.',
  'Extract structured courses and their exact topic hierarchies from raw student-pasted course outlines, syllabi, PDF text, Word text, or spreadsheet text.',
  'MANDATORY RULES:',
  '1. Multiple courses may appear in a single paste. Separate every distinct course cleanly and NEVER merge topics from different courses.',
  '2. Extract course code, course title, credit units (number or null), description, lecturerOrClass, and ordered topics with optional numbering and subtopics.',
  '3. NEVER invent, guess, or default missing credit units. If credit units are not explicitly stated in the text, return creditUnits as null and note it in reviewNotes.',
  '4. NEVER invent course codes, titles, lecturers, or topics not present in the source text.',
  '5. Preserve topic numbering (e.g., "Week 1", "Unit 2", "1.1") in the numbering field and keep topic order faithful to the input.',
  '6. For any uncertain, ambiguous, malformed, or incomplete field, set reviewRequired = true, lower confidence to "medium" or "low", and explain what needs student verification in reviewNotes/reviewNote.',
  '7. Put any unrecognizable or unassignable text fragments in unparsedExcerpt and explain parsing limitations in warnings.',
].join('\n');

let sharedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable AI course outline extraction.',
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  if (!sharedClient) {
    sharedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedClient;
}

function genDraftId(prefix: string, idx: number): string {
  return `${prefix}_${Date.now().toString(36)}_${idx}`;
}

export async function parseCourseOutlineWithGemini(
  request: CourseOutlineParseRequest,
): Promise<CourseOutlineParseResponse> {
  const ai = getGeminiClient();

  const userPrompt = [
    request.institution ? `Institution context: ${request.institution}` : '',
    request.department ? `Department context: ${request.department}` : '',
    request.semesterLabel ? `Semester context: ${request.semesterLabel}` : '',
    'Raw pasted course outline text (parse strictly from this text without inventing missing data):',
    request.rawText,
  ]
    .filter(Boolean)
    .join('\n\n');

  const interaction = await ai.interactions.create({
    model: COURSE_IMPORT_MODEL,
    system_instruction: SYSTEM_INSTRUCTION,
    input: userPrompt,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          courses: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                title: { type: 'string' },
                creditUnits: { type: ['number', 'null'] },
                description: { type: 'string' },
                lecturerOrClass: { type: 'string' },
                confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
                reviewRequired: { type: 'boolean' },
                reviewNotes: { type: 'array', items: { type: 'string' } },
                topics: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      numbering: { type: 'string' },
                      title: { type: 'string' },
                      subtopics: { type: 'array', items: { type: 'string' } },
                      confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
                      reviewRequired: { type: 'boolean' },
                      reviewNote: { type: 'string' },
                    },
                    required: ['title', 'subtopics', 'confidence', 'reviewRequired'],
                  },
                },
              },
              required: ['code', 'title', 'creditUnits', 'description', 'lecturerOrClass', 'topics', 'confidence', 'reviewRequired', 'reviewNotes'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
          unparsedExcerpt: { type: 'string' },
        },
        required: ['courses', 'warnings', 'unparsedExcerpt'],
      },
    },
  });

  const rawOutput = interaction.output_text?.trim();
  if (!rawOutput) {
    throw new Error('AI extraction returned an empty response. Please try again.');
  }

  let parsed: {
    courses?: Array<Record<string, unknown>>;
    warnings?: unknown[];
    unparsedExcerpt?: unknown;
  };
  try {
    parsed = JSON.parse(rawOutput);
  } catch {
    throw new Error('AI extraction returned malformed JSON. Please retry with cleaner text.');
  }

  const rawCourses = Array.isArray(parsed.courses) ? parsed.courses : [];
  const courses: ParsedCourseDraft[] = rawCourses.slice(0, 40).map((c, cIdx) => {
    const rawCredit = c.creditUnits;
    const creditUnits =
      typeof rawCredit === 'number' && Number.isFinite(rawCredit) && rawCredit >= 0 && rawCredit <= 20
        ? rawCredit
        : null;
    const reviewNotes = Array.isArray(c.reviewNotes)
      ? c.reviewNotes.map((n) => String(n).slice(0, 240)).slice(0, 8)
      : [];
    if (creditUnits === null && !reviewNotes.some((n) => n.toLowerCase().includes('credit'))) {
      reviewNotes.push('Credit units not found in pasted text — left blank for your review.');
    }

    const rawTopics = Array.isArray(c.topics) ? (c.topics as Array<Record<string, unknown>>) : [];
    const topics: ParsedTopicDraft[] = rawTopics
      .slice(0, 80)
      .map((t, tIdx): ParsedTopicDraft => {
        const topicConfidence: ParsedTopicDraft['confidence'] =
          t.confidence === 'high' || t.confidence === 'medium' || t.confidence === 'low'
            ? t.confidence
            : 'medium';
        return {
          id: genDraftId(`top_${cIdx}`, tIdx),
          numbering: typeof t.numbering === 'string' ? t.numbering.trim().slice(0, 40) : '',
          title: String(t.title ?? '').trim().slice(0, 240),
          subtopics: Array.isArray(t.subtopics)
            ? t.subtopics.map((s) => String(s).trim().slice(0, 200)).filter(Boolean).slice(0, 25)
            : [],
          confidence: topicConfidence,
          reviewRequired: Boolean(t.reviewRequired),
          reviewNote: typeof t.reviewNote === 'string' ? t.reviewNote.trim().slice(0, 200) : undefined,
        };
      })
      .filter((t) => t.title.length > 0);

    const code = String(c.code ?? '').trim().toUpperCase().slice(0, 24);
    const title = String(c.title ?? '').trim().slice(0, 160);
    const confidence =
      c.confidence === 'high' || c.confidence === 'medium' || c.confidence === 'low'
        ? c.confidence
        : 'medium';

    return {
      id: genDraftId('crs', cIdx),
      code,
      title,
      creditUnits,
      description: String(c.description ?? '').trim().slice(0, 1000),
      lecturerOrClass: String(c.lecturerOrClass ?? '').trim().slice(0, 160),
      topics,
      confidence,
      reviewRequired: Boolean(c.reviewRequired) || !code || !title || creditUnits === null,
      reviewNotes,
      duplicateMatchCourseId: null,
      duplicateAction: 'create_new',
    };
  });

  const warnings = Array.isArray(parsed.warnings)
    ? parsed.warnings.map((w) => String(w).slice(0, 300)).slice(0, 12)
    : [];

  return {
    courses,
    warnings,
    unparsedExcerpt: String(parsed.unparsedExcerpt ?? '').trim().slice(0, 2000),
    model: COURSE_IMPORT_MODEL,
    parsedAt: new Date().toISOString(),
  };
}
