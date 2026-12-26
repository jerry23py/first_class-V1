import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  buildPlaybackProgressId,
  isPlaybackCompleted,
  playbackProgressInputSchema,
} from '../domain/phaseDEngine.ts';
import { db, handleFirestoreError } from '../lib/firebase.ts';
import { OperationType, type PlaybackProgress } from '../types/domain.ts';

function mapPlaybackDoc(id: string, data: Record<string, unknown>): PlaybackProgress {
  return {
    id,
    ...(data as Omit<PlaybackProgress, 'id'>),
  };
}

/**
 * Loads enrolment-scoped video playback progress records for a student in one cohort.
 * Strictly separated from mastery or rubric evaluation records.
 */
export async function listCohortPlaybackProgress(
  userId: string,
  cohortId: string,
): Promise<PlaybackProgress[]> {
  try {
    const q = query(
      collection(db, 'users', userId, 'playbackProgress'),
      where('cohortId', '==', cohortId),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapPlaybackDoc(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${userId}/playbackProgress`);
  }
}

/**
 * Saves or updates a student's playback position scoped to (userId, cohortId, weekId, blockId).
 * Caller must throttle periodic saves (e.g., >= 10s interval) to stay quota-efficient.
 */
export async function savePlaybackProgress(params: {
  userId: string;
  cohortId: string;
  weekId: string;
  blockId: string;
  positionSeconds: number;
  durationSeconds: number;
  completed?: boolean;
}): Promise<PlaybackProgress> {
  const safePosition = Math.max(0, Math.min(86400, Math.round(params.positionSeconds)));
  const safeDuration = Math.max(0, Math.min(86400, Math.round(params.durationSeconds)));
  const completed = isPlaybackCompleted({
    positionSeconds: safePosition,
    durationSeconds: safeDuration,
    completed: params.completed,
  });

  const parsed = playbackProgressInputSchema.safeParse({
    userId: params.userId,
    cohortId: params.cohortId,
    weekId: params.weekId,
    blockId: params.blockId,
    positionSeconds: safePosition,
    durationSeconds: safeDuration,
    completed,
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || 'Invalid playback progress values.');
  }

  const progressId = buildPlaybackProgressId({
    cohortId: parsed.data.cohortId,
    weekId: parsed.data.weekId,
    blockId: parsed.data.blockId,
  });

  const path = `users/${parsed.data.userId}/playbackProgress/${progressId}`;
  const ref = doc(db, 'users', parsed.data.userId, 'playbackProgress', progressId);
  const nowIso = new Date().toISOString();

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const prev = existing.data() as Partial<PlaybackProgress>;
      const stayCompleted = Boolean(prev.completed) || parsed.data.completed;
      const updatePayload: Record<string, unknown> = {
        userId: parsed.data.userId,
        cohortId: parsed.data.cohortId,
        weekId: parsed.data.weekId,
        blockId: parsed.data.blockId,
        positionSeconds: parsed.data.positionSeconds,
        durationSeconds: Math.max(parsed.data.durationSeconds, prev.durationSeconds ?? 0),
        completed: stayCompleted,
        updatedByClientIso: nowIso,
        updatedAt: serverTimestamp(),
      };
      if (stayCompleted) {
        updatePayload.completedAtIso = prev.completedAtIso ?? nowIso;
      }
      await updateDoc(ref, updatePayload);
      return {
        id: progressId,
        userId: parsed.data.userId,
        cohortId: parsed.data.cohortId,
        weekId: parsed.data.weekId,
        blockId: parsed.data.blockId,
        positionSeconds: parsed.data.positionSeconds,
        durationSeconds: Math.max(parsed.data.durationSeconds, prev.durationSeconds ?? 0),
        completed: stayCompleted,
        completedAtIso: stayCompleted ? (prev.completedAtIso ?? nowIso) : undefined,
        updatedByClientIso: nowIso,
        updatedAt: new Date(),
      };
    }

    const createPayload: Record<string, unknown> = {
      userId: parsed.data.userId,
      cohortId: parsed.data.cohortId,
      weekId: parsed.data.weekId,
      blockId: parsed.data.blockId,
      positionSeconds: parsed.data.positionSeconds,
      durationSeconds: parsed.data.durationSeconds,
      completed: parsed.data.completed,
      updatedByClientIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (parsed.data.completed) {
      createPayload.completedAtIso = nowIso;
    }
    await setDoc(ref, createPayload);
    return {
      id: progressId,
      userId: parsed.data.userId,
      cohortId: parsed.data.cohortId,
      weekId: parsed.data.weekId,
      blockId: parsed.data.blockId,
      positionSeconds: parsed.data.positionSeconds,
      durationSeconds: parsed.data.durationSeconds,
      completed: parsed.data.completed,
      completedAtIso: parsed.data.completed ? nowIso : undefined,
      updatedByClientIso: nowIso,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
