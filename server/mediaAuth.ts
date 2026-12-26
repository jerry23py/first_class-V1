import {
  fetchFirestoreDocAsUser,
  readFirestoreBool as readBool,
  readFirestoreStr as readStr,
  verifyAdminAccess,
} from './authMiddleware.ts';
import type { VerifiedFirebaseToken } from './firebaseTokenVerifier.ts';
import { verifyStudentWeekAccess } from './progressionAuth.ts';

const SAFE_DOC_SEGMENT = /^[a-zA-Z0-9_-]{1,128}$/;

export function extractVideoIdFromResourceUrl(resourceUrl: string): string | null {
  const trimmed = resourceUrl.trim();
  const match = trimmed.match(/^(?:https?:\/\/[^/]+)?\/api\/media\/videos\/(vid_[a-zA-Z0-9_-]{6,64})(?:\/stream)?(?:\?.*|#.*)?$/);
  return match ? match[1] : null;
}

/**
 * Checks whether the verified caller is an active Administrator or Super Admin
 * using the authoritative shared server/authMiddleware.ts check.
 */
export async function verifyAdminForMedia(params: {
  verified: VerifiedFirebaseToken;
  bearerToken: string;
  projectId: string;
  databaseId: string;
  superAdminEmails: Set<string>;
}): Promise<{ allowed: boolean; isSuperAdmin: boolean; reason?: string }> {
  return verifyAdminAccess({
    ...params,
    deniedMessage: 'Active administrator access is required to manage curriculum videos.',
  });
}

/**
 * Enforces cohort membership, published week status, releaseAt timestamp, published block status,
 * and exact block->videoId binding via live Firestore REST API forwarding the student's Bearer token.
 * Unpublished drafts and unreleased cohort weeks are strictly rejected.
 */
export async function verifyStudentVideoAccess(params: {
  videoId: string;
  userId?: string;
  cohortId: string;
  weekId: string;
  blockId: string;
  bearerToken: string;
  projectId: string;
  databaseId: string;
  nowMs?: number;
}): Promise<{ allowed: true } | { allowed: false; status: number; reason: string }> {
  if (
    !SAFE_DOC_SEGMENT.test(params.cohortId) ||
    !SAFE_DOC_SEGMENT.test(params.weekId) ||
    !SAFE_DOC_SEGMENT.test(params.blockId)
  ) {
    return { allowed: false, status: 400, reason: 'Invalid cohort, week, or block identifier.' };
  }

  // 1. Verify delivered week (Firestore rules enforce active cohort membership + isReleased == true)
  const weekDoc = await fetchFirestoreDocAsUser({
    projectId: params.projectId,
    databaseId: params.databaseId,
    docPath: `cohorts/${params.cohortId}/deliveredWeeks/${params.weekId}`,
    bearerToken: params.bearerToken,
  });
  if (!weekDoc.ok) {
    return {
      allowed: false,
      status: weekDoc.status === 404 ? 404 : 403,
      reason: 'This lesson is not released or you are not enrolled in this cohort.',
    };
  }

  if (!readBool(weekDoc.fields, 'isReleased')) {
    return { allowed: false, status: 403, reason: 'This week has not been released to your cohort yet.' };
  }

  const releaseAtStr = readStr(weekDoc.fields, 'releaseAt');
  const releaseTime = Date.parse(releaseAtStr);
  const now = params.nowMs ?? Date.now();
  if (!releaseAtStr || Number.isNaN(releaseTime) || releaseTime > now) {
    return {
      allowed: false,
      status: 403,
      reason: 'This lesson is scheduled for future release and is not yet available.',
    };
  }

  // 2. Verify delivered block (Firestore rules enforce isReleased == true + parent week released)
  const blockDoc = await fetchFirestoreDocAsUser({
    projectId: params.projectId,
    databaseId: params.databaseId,
    docPath: `cohorts/${params.cohortId}/deliveredWeeks/${params.weekId}/blocks/${params.blockId}`,
    bearerToken: params.bearerToken,
  });
  if (!blockDoc.ok) {
    return {
      allowed: false,
      status: blockDoc.status === 404 ? 404 : 403,
      reason: 'This content block is unavailable or unreleased.',
    };
  }

  if (!readBool(blockDoc.fields, 'isReleased')) {
    return { allowed: false, status: 403, reason: 'This video block is not currently released.' };
  }

  const resourceUrl = readStr(blockDoc.fields, 'resourceUrl');
  const boundVideoId = extractVideoIdFromResourceUrl(resourceUrl);
  if (!boundVideoId || boundVideoId !== params.videoId) {
    return {
      allowed: false,
      status: 403,
      reason: 'This video is not linked to the authorized lesson block.',
    };
  }

  // 3. Enforce sequential prior-week progression unlock when caller userId is provided
  if (params.userId) {
    const progressionCheck = await verifyStudentWeekAccess({
      userId: params.userId,
      cohortId: params.cohortId,
      weekId: params.weekId,
      bearerToken: params.bearerToken,
      projectId: params.projectId,
      databaseId: params.databaseId,
      nowMs: params.nowMs,
    });
    if (!progressionCheck.ok) {
      return {
        allowed: false,
        status: progressionCheck.status,
        reason: progressionCheck.reason,
      };
    }
  }

  return { allowed: true };
}
