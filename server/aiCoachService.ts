import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

export const AI_COACH_PROMPT_VERSION = 'fc-coach-v1.0';
export const AI_COACH_MODEL = 'gemini-helium';

const ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;

export const serverAiCoachRequestSchema = z.object({
  cohortId: z.string().min(1).max(128).regex(ID_PATTERN),
  focusQuestion: z.string().trim().max(500).optional(),
  context: z.object({
    weekLabel: z.string().trim().max(120),
    contentCompletedCount: z.number().int().min(0).max(500),
    contentRequiredCount: z.number().int().min(0).max(500),
    assignmentsSubmittedCount: z.number().int().min(0).max(500),
    quizAttemptsCount: z.number().int().min(0).max(500),
    masteryRecords: z
      .array(
        z.object({
          id: z.string().trim().max(128),
          competencyCode: z.string().trim().max(64),
          status: z.string().trim().max(40),
        }),
      )
      .max(25),
    attendanceSummary: z.string().trim().max(240),
    studyTasksCompletedCount: z.number().int().min(0).max(500),
    studyTasksTotalCount: z.number().int().min(0).max(500),
    openInterventionsCount: z.number().int().min(0).max(100),
    unavailableMetrics: z.array(z.string().trim().max(120)).max(25),
    citedRecordIds: z.array(z.string().trim().max(128)).max(40),
  }),
});

export type ServerAiCoachRequest = z.infer<typeof serverAiCoachRequestSchema>;

export interface ServerAiCoachBriefing {
  headline: string;
  observations: string[];
  recommendations: string[];
  uncertaintyNote: string;
  citedRecordIds: string[];
  requiresHumanReview: boolean;
  promptVersion: string;
  model: string;
  generatedAt: string;
}

const SYSTEM_INSTRUCTION = [
  'You are the FIRST CLASS AI Academic Coach — an evidence-grounded Academic Performance Consultant, NOT a generic chatbot.',
  'Follow these mandatory rules without exception:',
  '1. Rely ONLY on the structured platform records supplied in the user context. Never claim to have monitored uncollected activity, sleep, exams, or external grades.',
  '2. Never invent scores, GPAs, CGPAs, probabilities, projections, or risk ratings. Any metric listed in unavailableMetrics must remain acknowledged as unavailable.',
  '3. Content completion, attendance, study tasks, and submitting work NEVER prove competency mastery. Only assessor-verified masteryRecords count as mastery evidence.',
  '4. Strictly separate Observations (factual summaries of the provided records) from Recommendations (actionable next steps).',
  '5. Cite relevant record IDs from citedRecordIds where available.',
  '6. Explain uncertainty explicitly when evidence is sparse or metrics are not yet configured.',
  '7. Set requiresHumanReview to true whenever you mention an open intervention, persistent mastery gap, or high-impact academic recovery action.',
  '8. Keep tone calm, respectful, structured, and free of gimmicks or shaming.',
].join('\n');

let sharedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable the AI Academic Coach.',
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

export async function generateAiCoachBriefing(
  uid: string,
  request: ServerAiCoachRequest,
): Promise<ServerAiCoachBriefing> {
  const ai = getGeminiClient();

  const promptPayload = {
    authenticatedScope: 'student_self',
    cohortId: request.cohortId,
    studentFocusQuestion: request.focusQuestion || 'Provide a concise academic briefing and realistic next actions for this week.',
    evidence: {
      provenance: {
        contentAndAttendance: 'system_observed',
        studyTasks: 'student_reported',
        masteryRecords: 'assessor_verified',
        unavailableMetrics: 'not_yet_configured',
      },
      weekLabel: request.context.weekLabel,
      contentCompletion: `${request.context.contentCompletedCount} of ${request.context.contentRequiredCount} required items completed`,
      assignmentsSubmittedCount: request.context.assignmentsSubmittedCount,
      quizAttemptsCount: request.context.quizAttemptsCount,
      masteryRecords: request.context.masteryRecords,
      attendanceSummary: request.context.attendanceSummary,
      studyTasks: `${request.context.studyTasksCompletedCount} of ${request.context.studyTasksTotalCount} completed`,
      openInterventionsCount: request.context.openInterventionsCount,
      unavailableMetrics: request.context.unavailableMetrics,
      availableRecordIds: request.context.citedRecordIds,
    },
  };

  // NOTE: uid is verified server-side from Firebase JWT and intentionally omitted from the model prompt for data minimization.
  void uid;

  const interaction = await ai.interactions.create({
    model: AI_COACH_MODEL,
    system_instruction: SYSTEM_INSTRUCTION,
    input: JSON.stringify(promptPayload),
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          headline: {
            type: 'string',
            description: 'Short calm summary headline (max 140 characters).',
          },
          observations: {
            type: 'array',
            items: { type: 'string' },
            description: 'Factual observations grounded strictly in supplied evidence.',
          },
          recommendations: {
            type: 'array',
            items: { type: 'string' },
            description: 'Concrete, actionable study or follow-up steps.',
          },
          uncertaintyNote: {
            type: 'string',
            description: 'Explicit disclosure of missing records or unconfigured metrics.',
          },
          citedRecordIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'Subset of availableRecordIds cited by this briefing.',
          },
          requiresHumanReview: {
            type: 'boolean',
            description: 'True if an open intervention or high-impact academic concern warrants human coach/assessor review.',
          },
        },
        required: [
          'headline',
          'observations',
          'recommendations',
          'uncertaintyNote',
          'citedRecordIds',
          'requiresHumanReview',
        ],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('The AI Academic Coach returned an empty response. Please try again.');
  }

  const parsed = JSON.parse(rawText) as Partial<ServerAiCoachBriefing>;
  const allowedIds = new Set(request.context.citedRecordIds);
  const filteredCitations = Array.isArray(parsed.citedRecordIds)
    ? parsed.citedRecordIds.filter((id) => typeof id === 'string' && allowedIds.has(id)).slice(0, 40)
    : [];

  return {
    headline: String(parsed.headline || 'Weekly Academic Briefing').slice(0, 240),
    observations: Array.isArray(parsed.observations)
      ? parsed.observations.map((s) => String(s).slice(0, 500)).slice(0, 10)
      : [],
    recommendations: Array.isArray(parsed.recommendations)
      ? parsed.recommendations.map((s) => String(s).slice(0, 500)).slice(0, 10)
      : [],
    uncertaintyNote: String(
      parsed.uncertaintyNote || 'Unconfigured metrics remain unavailable until approved definitions are provided.',
    ).slice(0, 1000),
    citedRecordIds: filteredCitations,
    requiresHumanReview:
      Boolean(parsed.requiresHumanReview) || request.context.openInterventionsCount > 0,
    promptVersion: AI_COACH_PROMPT_VERSION,
    model: AI_COACH_MODEL,
    generatedAt: new Date().toISOString(),
  };
}
