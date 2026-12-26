import {
  evaluateProgrammeProgression,
  type ProgrammeProgressionOverview,
  type WeekGateSummary,
} from '../src/domain/progressionEngine.ts';
import type {
  AssignmentSubmission,
  CompletionRecord,
  DeliveredBlock,
  DeliveredWeek,
  LearningActivity,
  MasteryRecord,
  QuizAttempt,
  WeekProgressionPolicy,
} from '../src/types/domain.ts';

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  nullValue?: null;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

interface FirestoreRestDoc {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

const SAFE_DOC_SEGMENT = /^[a-zA-Z0-9_-]{1,128}$/;

function docBaseUrl(projectId: string, databaseId: string): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
}

function docIdFromName(name?: string): string {
  if (!name) return '';
  const idx = name.lastIndexOf('/');
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function fromRestValue(val?: FirestoreRestValue): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('nullValue' in val) return null;
  if (val.arrayValue) {
    return (val.arrayValue.values ?? []).map((v) => fromRestValue(v));
  }
  if (val.mapValue) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
      out[k] = fromRestValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeDocFields(doc?: FirestoreRestDoc): Record<string, unknown> {
  const out: Record<string, unknown> = { id: docIdFromName(doc?.name) };
  for (const [k, v] of Object.entries(doc?.fields ?? {})) {
    out[k] = fromRestValue(v);
  }
  return out;
}

export interface QueryFilterSpec {
  field: string;
  value: string | boolean;
}

export function buildStructuredQueryBody(params: {
  collectionId: string;
  filters: QueryFilterSpec[];
  limit?: number;
}): {
  structuredQuery: {
    from: Array<{ collectionId: string; allDescendants: boolean }>;
    where?: Record<string, unknown>;
    limit: number;
  };
} {
  const toRestValue = (val: string | boolean): FirestoreRestValue =>
    typeof val === 'boolean' ? { booleanValue: val } : { stringValue: val };

  const where =
    params.filters.length === 0
      ? undefined
      : params.filters.length === 1
        ? {
            fieldFilter: {
              field: { fieldPath: params.filters[0].field },
              op: 'EQUAL',
              value: toRestValue(params.filters[0].value),
            },
          }
        : {
            compositeFilter: {
              op: 'AND',
              filters: params.filters.map((f) => ({
                fieldFilter: {
                  field: { fieldPath: f.field },
                  op: 'EQUAL',
                  value: toRestValue(f.value),
                },
              })),
            },
          };

  return {
    structuredQuery: {
      from: [{ collectionId: params.collectionId, allDescendants: false }],
      ...(where ? { where } : {}),
      limit: params.limit ?? 200,
    },
  };
}

function encodeDocPath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function queryCollectionAsUser(params: {
  projectId: string;
  databaseId: string;
  parentPath?: string;
  collectionId: string;
  filters: QueryFilterSpec[];
  bearerToken: string;
  limit?: number;
}): Promise<
  | { ok: true; docs: Array<Record<string, unknown>> }
  | { ok: false; status: number; detail: string }
> {
  const base = docBaseUrl(params.projectId, params.databaseId);
  const url = params.parentPath
    ? `${base}/${encodeDocPath(params.parentPath)}:runQuery`
    : `${base}:runQuery`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.bearerToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(
      buildStructuredQueryBody({
        collectionId: params.collectionId,
        filters: params.filters,
        limit: params.limit,
      }),
    ),
    signal: AbortSignal.timeout(6000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const target = params.parentPath ? `${params.parentPath}/${params.collectionId}` : params.collectionId;
    console.error(`[progressionAuth] Firestore query failed for ${target}: HTTP ${res.status}`, errText.slice(0, 400));
    return { ok: false, status: res.status, detail: errText.slice(0, 200) };
  }

  const rows = (await res.json()) as Array<{ document?: FirestoreRestDoc }>;
  return {
    ok: true,
    docs: rows.filter((r) => r.document).map((r) => decodeDocFields(r.document)),
  };
}

async function runQueryAsUser(params: {
  projectId: string;
  databaseId: string;
  collectionId: string;
  filters: QueryFilterSpec[];
  bearerToken: string;
}): Promise<Array<Record<string, unknown>>> {
  const result = await queryCollectionAsUser(params);
  return result.ok ? result.docs : [];
}

function toDeliveredWeek(raw: Record<string, unknown>): DeliveredWeek {
  return {
    id: String(raw.id ?? ''),
    cohortId: String(raw.cohortId ?? ''),
    programmeId: String(raw.programmeId ?? ''),
    versionId: String(raw.versionId ?? ''),
    weekId: String(raw.weekId ?? raw.id ?? ''),
    weekNumber: Number(raw.weekNumber ?? 1),
    title: String(raw.title ?? ''),
    theme: typeof raw.theme === 'string' ? raw.theme : undefined,
    centralQuestion: typeof raw.centralQuestion === 'string' ? raw.centralQuestion : undefined,
    programmeStage: typeof raw.programmeStage === 'string' ? raw.programmeStage : undefined,
    primaryOutcome: typeof raw.primaryOutcome === 'string' ? raw.primaryOutcome : undefined,
    description: typeof raw.description === 'string' ? raw.description : undefined,
    whyItMatters: typeof raw.whyItMatters === 'string' ? raw.whyItMatters : undefined,
    estimatedMinutes: typeof raw.estimatedMinutes === 'number' ? raw.estimatedMinutes : undefined,
    visibleSectionKeys: Array.isArray(raw.visibleSectionKeys) ? (raw.visibleSectionKeys as DeliveredWeek['visibleSectionKeys']) : [],
    learningObjectives: Array.isArray(raw.learningObjectives) ? (raw.learningObjectives as string[]) : [],
    competencies: Array.isArray(raw.competencies) ? (raw.competencies as string[]) : [],
    modules: Array.isArray(raw.modules) ? (raw.modules as DeliveredWeek['modules']) : undefined,
    progressionPolicy: raw.progressionPolicy && typeof raw.progressionPolicy === 'object'
      ? (raw.progressionPolicy as WeekProgressionPolicy)
      : undefined,
    isReleased: raw.isReleased === true,
    releaseAt: typeof raw.releaseAt === 'string' ? raw.releaseAt : '',
    dueAt: typeof raw.dueAt === 'string' ? raw.dueAt : undefined,
    releaseVersion: Number(raw.releaseVersion ?? 1),
    releasedBy: String(raw.releasedBy ?? ''),
  };
}

export async function loadCohortProgressionForUser(params: {
  userId: string;
  cohortId: string;
  bearerToken: string;
  projectId: string;
  databaseId: string;
  nowMs?: number;
}): Promise<
  | {
      ok: true;
      weeks: DeliveredWeek[];
      overview: ProgrammeProgressionOverview;
    }
  | { ok: false; status: number; reason: string }
> {
  if (!SAFE_DOC_SEGMENT.test(params.cohortId)) {
    return { ok: false, status: 400, reason: 'Invalid cohort identifier.' };
  }

  // Fetching deliveredWeeks with student's Bearer token enforces cohort membership + isReleased == true via firestore.rules
  const [weeksRes, activitiesRes, completionsDocs, quizDocs, submissionDocs, masteryDocs] =
    await Promise.all([
      queryCollectionAsUser({
        projectId: params.projectId,
        databaseId: params.databaseId,
        parentPath: `cohorts/${params.cohortId}`,
        collectionId: 'deliveredWeeks',
        filters: [{ field: 'isReleased', value: true }],
        bearerToken: params.bearerToken,
      }),
      queryCollectionAsUser({
        projectId: params.projectId,
        databaseId: params.databaseId,
        parentPath: `cohorts/${params.cohortId}`,
        collectionId: 'activities',
        filters: [{ field: 'isPublished', value: true }],
        bearerToken: params.bearerToken,
      }),
      runQueryAsUser({
        projectId: params.projectId,
        databaseId: params.databaseId,
        collectionId: 'completionRecords',
        filters: [
          { field: 'userId', value: params.userId },
          { field: 'cohortId', value: params.cohortId },
        ],
        bearerToken: params.bearerToken,
      }),
      runQueryAsUser({
        projectId: params.projectId,
        databaseId: params.databaseId,
        collectionId: 'quizAttempts',
        filters: [
          { field: 'userId', value: params.userId },
          { field: 'cohortId', value: params.cohortId },
        ],
        bearerToken: params.bearerToken,
      }),
      runQueryAsUser({
        projectId: params.projectId,
        databaseId: params.databaseId,
        collectionId: 'submissions',
        filters: [
          { field: 'userId', value: params.userId },
          { field: 'cohortId', value: params.cohortId },
        ],
        bearerToken: params.bearerToken,
      }),
      runQueryAsUser({
        projectId: params.projectId,
        databaseId: params.databaseId,
        collectionId: 'masteryRecords',
        filters: [
          { field: 'userId', value: params.userId },
          { field: 'cohortId', value: params.cohortId },
        ],
        bearerToken: params.bearerToken,
      }),
    ]);

  if (!weeksRes.ok) {
    if (weeksRes.status === 401) {
      return {
        ok: false,
        status: 401,
        reason: 'Your session could not be verified. Please sign in again.',
      };
    }
    if (weeksRes.status === 404) {
      return {
        ok: false,
        status: 404,
        reason: 'No published curriculum weeks were found for this cohort.',
      };
    }
    if (weeksRes.status === 403) {
      return {
        ok: false,
        status: 403,
        reason: 'You do not have permission to view published weeks for this cohort.',
      };
    }
    return {
      ok: false,
      status: weeksRes.status >= 400 && weeksRes.status < 600 ? weeksRes.status : 502,
      reason: 'Unable to verify cohort progression right now. Please try again.',
    };
  }

  const weeks = weeksRes.docs
    .map((d) => toDeliveredWeek(d))
    .filter((w) => w.isReleased)
    .sort((a, b) => a.weekNumber - b.weekNumber);

  const activities = (activitiesRes.ok ? activitiesRes.docs : []) as unknown as LearningActivity[];
  const completions = completionsDocs as unknown as CompletionRecord[];
  const quizAttempts = quizDocs as unknown as QuizAttempt[];
  const submissions = submissionDocs as unknown as AssignmentSubmission[];
  const masteryRecords = masteryDocs as unknown as MasteryRecord[];

  // Fetch released blocks for weeks that need block presence/requirement checks so server and client agree
  const blocksByWeek: Record<string, DeliveredBlock[]> = {};
  const blockEligibleWeeks = weeks.filter((wk) => {
    const weekActs = activities.filter((a) => a.weekId === wk.weekId && a.isPublished);
    const hasQuiz = weekActs.some((a) => a.activityType === 'quiz');
    const hasModActs = weekActs.some((a) => typeof a.moduleId === 'string' && a.moduleId.trim().length > 0);
    return !hasQuiz || !hasModActs || wk.progressionPolicy?.requireAllBlocks === true;
  });
  if (blockEligibleWeeks.length > 0) {
    const blockResults = await Promise.all(
      blockEligibleWeeks.slice(0, 12).map(async (wk) => {
        const res = await queryCollectionAsUser({
          projectId: params.projectId,
          databaseId: params.databaseId,
          parentPath: `cohorts/${params.cohortId}/deliveredWeeks/${wk.weekId}`,
          collectionId: 'blocks',
          filters: [{ field: 'isReleased', value: true }],
          bearerToken: params.bearerToken,
          limit: 200,
        });
        return {
          weekId: wk.weekId,
          blocks: res.ok
            ? (res.docs.filter((b) => b.isReleased === true) as unknown as DeliveredBlock[])
            : [],
        };
      }),
    );
    for (const entry of blockResults) {
      if (entry.blocks.length > 0) {
        blocksByWeek[entry.weekId] = entry.blocks;
      }
    }
  }

  const overview = evaluateProgrammeProgression({
    weeks,
    blocksByWeek,
    activities,
    completions,
    quizAttempts,
    submissions,
    masteryRecords,
    nowMs: params.nowMs,
  });

  return { ok: true, weeks, overview };
}

export async function verifyStudentWeekAccess(params: {
  userId: string;
  cohortId: string;
  weekId: string;
  bearerToken: string;
  projectId: string;
  databaseId: string;
  nowMs?: number;
}): Promise<
  | { ok: true; week: DeliveredWeek; gate: WeekGateSummary; blocks: DeliveredBlock[] }
  | { ok: false; status: number; reason: string; gate?: WeekGateSummary }
> {
  if (!SAFE_DOC_SEGMENT.test(params.cohortId) || !SAFE_DOC_SEGMENT.test(params.weekId)) {
    return { ok: false, status: 400, reason: 'Invalid cohort or week identifier.' };
  }

  const loaded = await loadCohortProgressionForUser({
    userId: params.userId,
    cohortId: params.cohortId,
    bearerToken: params.bearerToken,
    projectId: params.projectId,
    databaseId: params.databaseId,
    nowMs: params.nowMs,
  });

  if (!loaded.ok) {
    return { ok: false, status: loaded.status, reason: loaded.reason };
  }

  const week = loaded.weeks.find((w) => w.weekId === params.weekId);
  const gate = loaded.overview.weeks.find((g) => g.weekId === params.weekId);
  if (!week || !gate) {
    return { ok: false, status: 404, reason: 'Requested week was not found in this cohort.' };
  }

  if (!gate.isUnlocked) {
    return {
      ok: false,
      status: 403,
      reason: gate.lockReason || 'This week is locked until prerequisite requirements are completed.',
      gate,
    };
  }

  const blocksRes = await queryCollectionAsUser({
    projectId: params.projectId,
    databaseId: params.databaseId,
    parentPath: `cohorts/${params.cohortId}/deliveredWeeks/${params.weekId}`,
    collectionId: 'blocks',
    filters: [{ field: 'isReleased', value: true }],
    bearerToken: params.bearerToken,
  });

  if (!blocksRes.ok) {
    const status =
      blocksRes.status === 401 || blocksRes.status === 403 || blocksRes.status === 404
        ? blocksRes.status
        : blocksRes.status >= 400 && blocksRes.status < 600
          ? blocksRes.status
          : 502;
    return {
      ok: false,
      status,
      reason:
        status === 403
          ? 'You do not have permission to load lesson blocks for this week.'
          : 'Unable to load released lesson content for this week right now.',
    };
  }

  const blocks = blocksRes.docs
    .filter((b) => b.isReleased === true)
    .sort((a, b) => Number(a.orderIndex ?? 0) - Number(b.orderIndex ?? 0)) as unknown as DeliveredBlock[];

  return { ok: true, week, gate, blocks };
}
