import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError } from '../lib/firebase.ts';
import {
  OperationType,
  type AssignedCoachSummary,
  type CohortMembership,
  type LiveSession,
  type SessionFollowUp,
  type UserEnrollment,
} from '../types/domain.ts';

export const MAX_AVATAR_CLIENT_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_AVATAR_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export interface PersonalIdentityInput {
  displayName: string;
  phoneNumber: string;
}

export async function updatePersonalIdentity(
  userId: string,
  input: PersonalIdentityInput,
): Promise<{ displayName: string; phoneNumber: string }> {
  const displayName = input.displayName.trim();
  const phoneNumber = input.phoneNumber.trim();
  if (displayName.length < 1 || displayName.length > 120) {
    throw new Error('Full name must be between 1 and 120 characters.');
  }
  if (phoneNumber.length > 40) {
    throw new Error('Phone number cannot exceed 40 characters.');
  }

  const path = `users/${userId}`;
  try {
    await updateDoc(doc(db, 'users', userId), {
      displayName,
      phoneNumber,
      updatedAt: serverTimestamp(),
    });
    return { displayName, phoneNumber };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function validateAvatarFileClient(file: File): string | null {
  if (!ALLOWED_AVATAR_MIME_TYPES.has(file.type)) {
    return 'Please upload a PNG, JPEG, or WebP image.';
  }
  if (file.size === 0) {
    return 'The selected image file is empty.';
  }
  if (file.size > MAX_AVATAR_CLIENT_BYTES) {
    return 'Profile photo must be 2 MB or smaller.';
  }
  return null;
}

export async function uploadProfilePhoto(userId: string, file: File): Promise<string> {
  const validationError = validateAvatarFileClient(file);
  if (validationError) {
    throw new Error(validationError);
  }
  const user = auth.currentUser;
  if (!user || user.uid !== userId) {
    throw new Error('You must be signed in to update your profile photo.');
  }

  const token = await user.getIdToken();
  const bytes = await file.arrayBuffer();
  const res = await fetch('/api/profile/avatar', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': file.type || 'application/octet-stream',
      Accept: 'application/json',
    },
    body: bytes,
  });

  const body = (await res.json().catch(() => ({}))) as { photoUrl?: string; error?: string };
  if (!res.ok || !body.photoUrl) {
    throw new Error(body.error || 'Could not upload your profile photo.');
  }

  const path = `users/${userId}`;
  try {
    await updateDoc(doc(db, 'users', userId), {
      photoUrl: body.photoUrl,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return body.photoUrl;
}

export async function removeProfilePhoto(userId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || user.uid !== userId) {
    throw new Error('You must be signed in to remove your profile photo.');
  }

  const token = await user.getIdToken();
  const res = await fetch('/api/profile/avatar', {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || 'Could not remove your profile photo from storage.');
  }

  const path = `users/${userId}`;
  try {
    await updateDoc(doc(db, 'users', userId), {
      photoUrl: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Loads officially assigned Academic Coach(es) for the student's enrolled cohort(s).
 * Queries strictly `roleInCohort == 'coach'` and `status == 'active'` so student roster PII is never exposed.
 */
export async function listAssignedCoachesForStudent(
  userId: string,
  enrollments: UserEnrollment[],
): Promise<AssignedCoachSummary[]> {
  const activeEnrollments = enrollments.filter((e) => e.status === 'active');
  if (activeEnrollments.length === 0) return [];

  const summaries: AssignedCoachSummary[] = [];

  for (const enr of activeEnrollments) {
    const memberPath = `cohorts/${enr.cohortId}/memberships`;
    let coachDocs: CohortMembership[] = [];
    try {
      const q = query(
        collection(db, memberPath),
        where('roleInCohort', '==', 'coach'),
        where('status', '==', 'active'),
        limit(10),
      );
      const snap = await getDocs(q);
      coachDocs = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CohortMembership, 'id'>),
      }));
    } catch (err) {
      console.error(`Unable to query coaches for cohort ${enr.cohortId}:`, err);
      continue;
    }

    if (coachDocs.length === 0) continue;

    // Gather published live sessions + follow-ups + interventions count strictly scoped to this student/cohort
    let upcomingSessionsCount = 0;
    const recentFollowUps: AssignedCoachSummary['recentFollowUps'] = [];
    try {
      const sessSnap = await getDocs(
        query(
          collection(db, `cohorts/${enr.cohortId}/liveSessions`),
          where('isPublished', '==', true),
          limit(30),
        ),
      );
      const nowIso = new Date().toISOString();
      const sessions = sessSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<LiveSession, 'id'>),
      }));
      upcomingSessionsCount = sessions.filter(
        (s) => s.status === 'scheduled' && s.scheduledAt >= nowIso,
      ).length;

      for (const s of sessions.slice(0, 5)) {
        try {
          const fuSnap = await getDocs(
            query(
              collection(db, `cohorts/${enr.cohortId}/liveSessions/${s.id}/followUps`),
              limit(5),
            ),
          );
          for (const fu of fuSnap.docs) {
            const data = fu.data() as Omit<SessionFollowUp, 'id'>;
            recentFollowUps.push({
              id: fu.id,
              sessionId: s.id,
              sessionTitle: s.title,
              text: data.text,
              createdAt: data.createdAt,
            });
          }
        } catch {
          // Follow-up list may be unavailable on restricted sessions
        }
      }
    } catch {
      // Sessions optional for coach summary
    }

    let interventionsCount = 0;
    try {
      const intSnap = await getDocs(
        query(
          collection(db, 'interventions'),
          where('userId', '==', userId),
          where('cohortId', '==', enr.cohortId),
          limit(50),
        ),
      );
      interventionsCount = intSnap.size;
    } catch {
      interventionsCount = 0;
    }

    for (const coach of coachDocs) {
      summaries.push({
        cohortId: enr.cohortId,
        cohortName: enr.cohortName,
        coachUserId: coach.userId,
        displayName: coach.displayName,
        photoUrl: `/api/profile/avatar/${encodeURIComponent(coach.userId)}`,
        assignedAt: coach.createdAt,
        status: coach.status,
        upcomingSessionsCount,
        recentFollowUps: recentFollowUps.slice(0, 5),
        interventionsCount,
      });
    }
  }

  return summaries;
}
