import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { computeAssessmentTrend } from '../domain/academicEngine.ts';
import {
  DEFAULT_COMMUNITY_CONFIG,
  buildAnonymousAlias,
  buildPodGroupKey,
  canStudentJoinPod,
  communityConfigInputSchema,
  communityPodInputSchema,
  communityProfileInputSchema,
  computeLeaderboardBreakdown,
  computePodMatchScore,
  partitionStudentsIntoPods,
  podActivityInputSchema,
  podReportInputSchema,
  toIsoWeekKey,
  toUtcDayKey,
} from '../domain/communityEngine.ts';
import { db, handleFirestoreError } from '../lib/firebase.ts';
import {
  MasteryStatus,
  OperationType,
  type CommunityConfig,
  type CommunityPod,
  type CommunityPodIndex,
  type CommunityPodMembership,
  type CommunityProfile,
  type CourseAssessment,
  type LeaderboardEntry,
  type MasteryRecord,
  type PodActivity,
  type PodChallengeCompletion,
  type PodModerationReport,
  type PodReportStatus,
  type StudySession,
} from '../types/domain.ts';

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function getTsSeconds(ts: unknown): number {
  if (!ts) return 0;
  if (ts instanceof Date) return Math.floor(ts.getTime() / 1000);
  const obj = ts as { seconds?: number };
  return typeof obj.seconds === 'number' ? obj.seconds : 0;
}

// --- Configuration ---

export async function getCommunityConfig(): Promise<CommunityConfig> {
  const path = 'communityConfig/global';
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) {
      return { ...DEFAULT_COMMUNITY_CONFIG };
    }
    return {
      ...DEFAULT_COMMUNITY_CONFIG,
      ...(snap.data() as Partial<CommunityConfig>),
      id: 'global',
    };
  } catch {
    return { ...DEFAULT_COMMUNITY_CONFIG };
  }
}

export async function saveCommunityConfig(
  input: unknown,
  actorUid: string,
): Promise<CommunityConfig> {
  const parsed = communityConfigInputSchema.parse(input);
  const path = 'communityConfig/global';
  const payload = {
    id: 'global',
    ...parsed,
    formulaVersion: DEFAULT_COMMUNITY_CONFIG.formulaVersion,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, path), payload);
    return { ...DEFAULT_COMMUNITY_CONFIG, ...parsed, updatedBy: actorUid };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Opt-in Community Profile (Non-PII) ---

export async function getCommunityProfile(userId: string): Promise<CommunityProfile | null> {
  const path = `communityProfiles/${userId}`;
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) return null;
    return snap.data() as CommunityProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCommunityProfile(
  userId: string,
  input: unknown,
): Promise<void> {
  const parsed = communityProfileInputSchema.parse(input);
  const path = `communityProfiles/${userId}`;
  const payload: Record<string, unknown> = {
    userId,
    displayName: parsed.displayName,
    institution: parsed.institution,
    faculty: parsed.faculty,
    department: parsed.department,
    courseOfStudy: parsed.courseOfStudy,
    academicLevel: parsed.academicLevel,
    academicInterests: parsed.academicInterests,
    studyPodOptIn: parsed.studyPodOptIn,
    leaderboardOptIn: parsed.leaderboardOptIn,
    leaderboardDisplayMode: parsed.leaderboardDisplayMode,
    podNotificationsEnabled: parsed.podNotificationsEnabled,
    challengeNotificationsEnabled: parsed.challengeNotificationsEnabled,
    leaderboardNotificationsEnabled: parsed.leaderboardNotificationsEnabled,
    updatedAt: serverTimestamp(),
  };
  if (parsed.originCohortId) {
    payload.originCohortId = parsed.originCohortId;
  }
  try {
    await setDoc(doc(db, path), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listAllCommunityProfiles(): Promise<CommunityProfile[]> {
  const path = 'communityProfiles';
  try {
    const snap = await getDocs(query(collection(db, path), limit(250)));
    return snap.docs.map((d) => d.data() as CommunityProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// --- Cross-Cohort Community Pods ---

export async function listDiscoverableCommunityPods(): Promise<CommunityPod[]> {
  const path = 'communityPods';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('visibility', '==', 'discoverable'), limit(100)),
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CommunityPod, 'id'>) }))
      .filter((p) => p.status !== 'archived')
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listAllCommunityPods(): Promise<CommunityPod[]> {
  const path = 'communityPods';
  try {
    const snap = await getDocs(query(collection(db, path), limit(150)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CommunityPod, 'id'>) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listMyCommunityPodIndices(userId: string): Promise<CommunityPodIndex[]> {
  const path = `users/${userId}/communityPodMemberships`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs
      .map((d) => d.data() as CommunityPodIndex)
      .sort((a, b) => getTsSeconds(b.updatedAt) - getTsSeconds(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getCommunityPodById(podId: string): Promise<CommunityPod | null> {
  const path = `communityPods/${podId}`;
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<CommunityPod, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listCommunityPodMembers(podId: string): Promise<CommunityPodMembership[]> {
  const path = `communityPods/${podId}/memberships`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs
      .map((d) => d.data() as CommunityPodMembership)
      .sort((a, b) => {
        if (a.roleInPod === 'leader' && b.roleInPod !== 'leader') return -1;
        if (b.roleInPod === 'leader' && a.roleInPod !== 'leader') return 1;
        return a.displayName.localeCompare(b.displayName);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCommunityPod(params: {
  input: unknown;
  leaderUserId: string;
  leaderDisplayName: string;
  actorUid: string;
  formationSource: CommunityPod['formationSource'];
  addLeaderAsActiveMember?: boolean;
  leaderCohortId?: string;
}): Promise<string> {
  const parsed = communityPodInputSchema.parse(params.input);
  const podId = generateId('cpod');
  const podPath = `communityPods/${podId}`;
  const groupKey = buildPodGroupKey({
    institution: parsed.institution,
    faculty: parsed.faculty,
    department: parsed.department,
    courseOfStudy: parsed.courseOfStudy,
  });

  const addLeader = params.addLeaderAsActiveMember ?? false;

  try {
    const batch = writeBatch(db);
    const podData: Record<string, unknown> = {
      name: parsed.name,
      description: parsed.description,
      status: addLeader && parsed.maxCapacity <= 1 ? 'full' : 'active',
      visibility: parsed.visibility,
      institution: parsed.institution,
      faculty: parsed.faculty,
      department: parsed.department,
      courseOfStudy: parsed.courseOfStudy,
      academicLevel: parsed.academicLevel,
      academicInterests: parsed.academicInterests,
      groupKey,
      minSize: parsed.minSize,
      maxCapacity: parsed.maxCapacity,
      activeMemberCount: addLeader ? 1 : 0,
      leaderUserId: params.leaderUserId,
      leaderDisplayName: params.leaderDisplayName,
      formationSource: params.formationSource,
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (parsed.meetingSchedule) {
      podData.meetingSchedule = parsed.meetingSchedule;
    }
    batch.set(doc(db, podPath), podData);

    if (addLeader) {
      const memData: Record<string, unknown> = {
        podId,
        userId: params.leaderUserId,
        displayName: params.leaderDisplayName,
        roleInPod: 'leader',
        status: 'active',
        matchScore: 100,
        matchReasons: ['Pod creator & peer anchor'],
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (params.leaderCohortId) {
        memData.originCohortId = params.leaderCohortId;
      }
      batch.set(doc(db, `${podPath}/memberships/${params.leaderUserId}`), memData);
      batch.set(doc(db, `users/${params.leaderUserId}/communityPodMemberships/${podId}`), {
        podId,
        podName: parsed.name,
        roleInPod: 'leader',
        status: 'active',
        matchScore: 100,
        matchReasons: ['Pod creator & peer anchor'],
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return podId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, podPath);
  }
}

/**
 * Finds the best existing eligible cross-cohort pod for a student and creates a
 * `suggested` membership (never forcing participation), OR creates a new right-sized
 * pod when no eligible pod with capacity exists.
 */
export async function suggestOrCreatePodForStudent(params: {
  profile: CommunityProfile;
  existingIndices: CommunityPodIndex[];
  config: CommunityConfig;
}): Promise<{ podId: string; podName: string; createdNew: boolean; matchScore: number; reasons: string[] }> {
  const { profile, existingIndices, config } = params;
  if (!profile.studyPodOptIn) {
    throw new Error('Study Pod participation is currently turned off in your community preferences.');
  }

  const excludedPodIds = new Set(
    existingIndices
      .filter((i) => i.status === 'active' || i.status === 'suggested' || i.status === 'declined')
      .map((i) => i.podId),
  );

  const discoverable = await listDiscoverableCommunityPods();
  const candidates = discoverable
    .filter((pod) => !excludedPodIds.has(pod.id))
    .map((pod) => ({
      pod,
      eval: computePodMatchScore(profile, pod, config),
    }))
    .filter((c) => c.eval.eligible)
    .sort((a, b) => b.eval.score - a.eval.score || a.pod.activeMemberCount - b.pod.activeMemberCount);

  if (candidates.length > 0 && candidates[0].eval.score >= 25) {
    const best = candidates[0];
    const batch = writeBatch(db);
    const memPayload: Record<string, unknown> = {
      podId: best.pod.id,
      userId: profile.userId,
      displayName: profile.displayName,
      roleInPod: 'member',
      status: 'suggested',
      matchScore: best.eval.score,
      matchReasons: best.eval.reasons,
      updatedAt: serverTimestamp(),
    };
    if (profile.originCohortId) {
      memPayload.originCohortId = profile.originCohortId;
    }
    try {
      batch.set(doc(db, `communityPods/${best.pod.id}/memberships/${profile.userId}`), memPayload);
      batch.set(doc(db, `users/${profile.userId}/communityPodMemberships/${best.pod.id}`), {
        podId: best.pod.id,
        podName: best.pod.name,
        roleInPod: 'member',
        status: 'suggested',
        matchScore: best.eval.score,
        matchReasons: best.eval.reasons,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return {
        podId: best.pod.id,
        podName: best.pod.name,
        createdNew: false,
        matchScore: best.eval.score,
        reasons: best.eval.reasons,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `communityPods/${best.pod.id}/memberships/${profile.userId}`);
    }
  }

  // No suitable pod with capacity -> create a new right-sized pod for this academic group
  const sameGroupCount = discoverable.filter(
    (p) => p.groupKey === buildPodGroupKey(profile),
  ).length;
  const labelBase = profile.department || profile.courseOfStudy || 'Peer Learning';
  const podName = `${labelBase} · Pod ${sameGroupCount + 1}`.slice(0, 120);

  const podId = await createCommunityPod({
    input: {
      name: podName,
      description: `Auto-matched cross-cohort Study Pod for ${labelBase}${profile.institution ? ` at ${profile.institution}` : ''}.`,
      visibility: 'discoverable',
      institution: profile.institution,
      faculty: profile.faculty,
      department: profile.department,
      courseOfStudy: profile.courseOfStudy,
      academicLevel: profile.academicLevel,
      academicInterests: profile.academicInterests,
      minSize: config.defaultPodMinSize,
      maxCapacity: config.defaultPodMaxCapacity,
    },
    leaderUserId: profile.userId,
    leaderDisplayName: profile.displayName,
    actorUid: profile.userId,
    formationSource: 'auto_matched',
    addLeaderAsActiveMember: true,
    leaderCohortId: profile.originCohortId,
  });

  return {
    podId,
    podName,
    createdNew: true,
    matchScore: 100,
    reasons: ['New right-sized Study Pod created for your academic profile'],
  };
}

/**
 * Admin-triggered automatic Study Pod formation across all opted-in community profiles.
 * Splits oversized academic groups into multiple pods obeying configured min/max sizes.
 */
export async function runAdminAutoPodFormation(params: {
  actorUid: string;
  config: CommunityConfig;
}): Promise<{ podsCreated: number; suggestionsSent: number }> {
  const profiles = await listAllCommunityProfiles();
  const optedIn = profiles.filter((p) => p.studyPodOptIn);
  const existingPods = await listAllCommunityPods();
  const existingGroupKeys = new Set(existingPods.map((p) => p.groupKey));

  const planned = partitionStudentsIntoPods(optedIn, params.config);
  let podsCreated = 0;
  let suggestionsSent = 0;

  for (const plan of planned) {
    // Only skip if identical group key already has active non-full pods holding these members
    const matchingExisting = existingPods.find(
      (p) => p.groupKey === plan.groupKey && p.status === 'active' && p.activeMemberCount < p.maxCapacity,
    );
    if (matchingExisting && existingGroupKeys.has(plan.groupKey)) {
      const batch = writeBatch(db);
      for (const m of plan.members) {
        const memRef = doc(db, `communityPods/${matchingExisting.id}/memberships/${m.profile.userId}`);
        const existingMem = await getDoc(memRef);
        if (existingMem.exists()) continue;
        const payload: Record<string, unknown> = {
          podId: matchingExisting.id,
          userId: m.profile.userId,
          displayName: m.profile.displayName,
          roleInPod: 'member',
          status: 'suggested',
          matchScore: m.matchScore,
          matchReasons: m.matchReasons,
          updatedAt: serverTimestamp(),
        };
        if (m.profile.originCohortId) payload.originCohortId = m.profile.originCohortId;
        batch.set(memRef, payload);
        batch.set(doc(db, `users/${m.profile.userId}/communityPodMemberships/${matchingExisting.id}`), {
          podId: matchingExisting.id,
          podName: matchingExisting.name,
          roleInPod: 'member',
          status: 'suggested',
          matchScore: m.matchScore,
          matchReasons: m.matchReasons,
          updatedAt: serverTimestamp(),
        });
        suggestionsSent += 1;
      }
      await batch.commit();
      continue;
    }

    if (plan.members.length === 0) continue;
    const leader = plan.members[0].profile;
    const podId = generateId('cpod');
    const podRef = doc(db, `communityPods/${podId}`);
    const batch = writeBatch(db);
    batch.set(podRef, {
      name: plan.name,
      description: `Auto-formed Study Pod for ${plan.department || plan.courseOfStudy || 'compatible learners'}.`,
      status: 'active',
      visibility: 'discoverable',
      institution: plan.institution,
      faculty: plan.faculty,
      department: plan.department,
      courseOfStudy: plan.courseOfStudy,
      academicLevel: plan.academicLevel,
      academicInterests: plan.academicInterests,
      groupKey: plan.groupKey,
      minSize: plan.minSize,
      maxCapacity: plan.maxCapacity,
      activeMemberCount: 0,
      leaderUserId: leader.userId,
      leaderDisplayName: leader.displayName,
      formationSource: 'auto_matched',
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const m of plan.members) {
      const roleInPod = m.profile.userId === leader.userId ? 'leader' : 'member';
      const memPayload: Record<string, unknown> = {
        podId,
        userId: m.profile.userId,
        displayName: m.profile.displayName,
        roleInPod,
        status: 'suggested',
        matchScore: m.matchScore,
        matchReasons: m.matchReasons,
        updatedAt: serverTimestamp(),
      };
      if (m.profile.originCohortId) memPayload.originCohortId = m.profile.originCohortId;
      batch.set(doc(db, `communityPods/${podId}/memberships/${m.profile.userId}`), memPayload);
      batch.set(doc(db, `users/${m.profile.userId}/communityPodMemberships/${podId}`), {
        podId,
        podName: plan.name,
        roleInPod,
        status: 'suggested',
        matchScore: m.matchScore,
        matchReasons: m.matchReasons,
        updatedAt: serverTimestamp(),
      });
      suggestionsSent += 1;
    }

    await batch.commit();
    podsCreated += 1;
  }

  return { podsCreated, suggestionsSent };
}

// --- Student Pod Controls (Accept, Decline, Join, Leave, Reassignment) ---

export async function joinOrAcceptCommunityPod(params: {
  pod: CommunityPod;
  profile: CommunityProfile;
  existingStatus: CommunityPodMembership['status'] | null;
  roleInPod?: CommunityPodMembership['roleInPod'];
  matchScore: number;
  matchReasons: string[];
}): Promise<void> {
  const { pod, profile, existingStatus, matchScore, matchReasons } = params;
  const check = canStudentJoinPod(
    existingStatus,
    pod.status,
    pod.activeMemberCount,
    pod.maxCapacity,
    profile.studyPodOptIn,
  );
  if (!check.allowed) {
    throw new Error(check.reason ?? 'Unable to join this Study Pod.');
  }

  const nextCount = Math.min(pod.maxCapacity, pod.activeMemberCount + 1);
  const nextPodStatus: CommunityPod['status'] = nextCount >= pod.maxCapacity ? 'full' : 'active';
  const roleInPod = params.roleInPod ?? 'member';
  const memPath = `communityPods/${pod.id}/memberships/${profile.userId}`;

  try {
    const batch = writeBatch(db);
    const memPayload: Record<string, unknown> = {
      podId: pod.id,
      userId: profile.userId,
      displayName: profile.displayName,
      roleInPod,
      status: 'active',
      matchScore,
      matchReasons,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (profile.originCohortId) {
      memPayload.originCohortId = profile.originCohortId;
    }
    batch.set(doc(db, memPath), memPayload);
    batch.set(doc(db, `users/${profile.userId}/communityPodMemberships/${pod.id}`), {
      podId: pod.id,
      podName: pod.name,
      roleInPod,
      status: 'active',
      matchScore,
      matchReasons,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, `communityPods/${pod.id}`), {
      activeMemberCount: nextCount,
      status: nextPodStatus,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, memPath);
  }
}

export async function declineCommunityPodSuggestion(params: {
  podId: string;
  podName: string;
  userId: string;
  displayName: string;
  roleInPod: CommunityPodMembership['roleInPod'];
  matchScore: number;
  matchReasons: string[];
}): Promise<void> {
  const memPath = `communityPods/${params.podId}/memberships/${params.userId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, memPath), {
      status: 'declined',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, `users/${params.userId}/communityPodMemberships/${params.podId}`), {
      podId: params.podId,
      podName: params.podName,
      roleInPod: params.roleInPod,
      status: 'declined',
      matchScore: params.matchScore,
      matchReasons: params.matchReasons,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, memPath);
  }
}

export async function leaveCommunityPod(params: {
  pod: CommunityPod;
  userId: string;
  roleInPod: CommunityPodMembership['roleInPod'];
  matchScore: number;
  matchReasons: string[];
  reason?: 'left' | 'reassignment_requested';
  reassignmentNote?: string;
}): Promise<void> {
  const status = params.reason ?? 'left';
  const nextCount = Math.max(0, params.pod.activeMemberCount - 1);
  const memPath = `communityPods/${params.pod.id}/memberships/${params.userId}`;

  try {
    const batch = writeBatch(db);
    const updateData: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (params.reassignmentNote?.trim()) {
      updateData.reassignmentNote = params.reassignmentNote.trim().slice(0, 400);
    }
    batch.update(doc(db, memPath), updateData);
    batch.set(doc(db, `users/${params.userId}/communityPodMemberships/${params.pod.id}`), {
      podId: params.pod.id,
      podName: params.pod.name,
      roleInPod: params.roleInPod,
      status,
      matchScore: params.matchScore,
      matchReasons: params.matchReasons,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, `communityPods/${params.pod.id}`), {
      activeMemberCount: nextCount,
      status: params.pod.status === 'archived' ? 'archived' : 'active',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, memPath);
  }
}

// --- Pod Activities (Discussions, Goals, Challenges, Sessions, Resources, Announcements, Progress Check-ins) ---

export async function listPodActivities(podId: string): Promise<PodActivity[]> {
  const path = `communityPods/${podId}/activities`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PodActivity, 'id'>) }))
      .sort((a, b) => {
        if (a.isPinned && !b.isPinned) return -1;
        if (b.isPinned && !a.isPinned) return 1;
        return getTsSeconds(b.createdAt) - getTsSeconds(a.createdAt);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createPodActivity(params: {
  input: unknown;
  userId: string;
  authorName: string;
}): Promise<string> {
  const parsed = podActivityInputSchema.parse(params.input);
  const activityId = generateId('pact');
  const path = `communityPods/${parsed.podId}/activities/${activityId}`;
  const payload: Record<string, unknown> = {
    podId: parsed.podId,
    kind: parsed.kind,
    userId: params.userId,
    authorName: params.authorName,
    title: parsed.title,
    body: parsed.body,
    isPinned: false,
    isModeratedHidden: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (parsed.resourceUrl) payload.resourceUrl = parsed.resourceUrl;
  if (parsed.scheduledAt) payload.scheduledAt = parsed.scheduledAt;
  if (parsed.durationMinutes != null) payload.durationMinutes = parsed.durationMinutes;
  if (parsed.targetCount != null) payload.targetCount = parsed.targetCount;

  try {
    await setDoc(doc(db, path), payload);
    return activityId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updatePodActivityModeration(params: {
  podId: string;
  activityId: string;
  isPinned?: boolean;
  isModeratedHidden?: boolean;
}): Promise<void> {
  const path = `communityPods/${params.podId}/activities/${params.activityId}`;
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof params.isPinned === 'boolean') patch.isPinned = params.isPinned;
  if (typeof params.isModeratedHidden === 'boolean') patch.isModeratedHidden = params.isModeratedHidden;
  try {
    await updateDoc(doc(db, path), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Shared Challenge Completions (deduplicated per user & challenge) ---

export async function listChallengeCompletions(podId: string): Promise<PodChallengeCompletion[]> {
  const path = `communityPods/${podId}/challengeCompletions`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(200)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PodChallengeCompletion, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function toggleChallengeCompletion(params: {
  podId: string;
  activityId: string;
  userId: string;
  displayName: string;
  completed: boolean;
  note?: string;
}): Promise<void> {
  const completionId = `${params.activityId}_${params.userId}`;
  const path = `communityPods/${params.podId}/challengeCompletions/${completionId}`;
  try {
    if (params.completed) {
      const payload: Record<string, unknown> = {
        podId: params.podId,
        activityId: params.activityId,
        userId: params.userId,
        displayName: params.displayName,
        createdAt: serverTimestamp(),
      };
      if (params.note?.trim()) {
        payload.note = params.note.trim().slice(0, 300);
      }
      await setDoc(doc(db, path), payload);
    } else {
      await deleteDoc(doc(db, path));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Moderation & Safety Reports ---

export async function submitPodReport(params: {
  input: unknown;
  reportedBy: string;
  reporterName: string;
}): Promise<string> {
  const parsed = podReportInputSchema.parse(params.input);
  const reportId = generateId('prep');
  const path = `communityPods/${parsed.podId}/reports/${reportId}`;
  const payload: Record<string, unknown> = {
    podId: parsed.podId,
    targetActivityId: parsed.targetActivityId,
    reportedBy: params.reportedBy,
    reporterName: params.reporterName,
    reason: parsed.reason,
    details: parsed.details,
    status: 'open',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (parsed.targetUserId) {
    payload.targetUserId = parsed.targetUserId;
  }
  try {
    await setDoc(doc(db, path), payload);
    return reportId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listPodReports(podId: string): Promise<PodModerationReport[]> {
  const path = `communityPods/${podId}/reports`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PodModerationReport, 'id'>) }))
      .sort((a, b) => getTsSeconds(b.createdAt) - getTsSeconds(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function resolvePodReport(params: {
  podId: string;
  reportId: string;
  status: PodReportStatus;
  resolvedBy: string;
  resolutionNote?: string;
}): Promise<void> {
  const path = `communityPods/${params.podId}/reports/${params.reportId}`;
  try {
    await updateDoc(doc(db, path), {
      status: params.status,
      resolvedBy: params.resolvedBy,
      resolutionNote: params.resolutionNote?.trim().slice(0, 500) ?? '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Academic Leaderboard Sync & Querying (Non-PII, Opt-In Only) ---

export async function syncMyLeaderboardEntry(params: {
  userId: string;
  profile: CommunityProfile;
  activePodIds: string[];
  cohortId: string;
  config: CommunityConfig;
}): Promise<LeaderboardEntry> {
  const { userId, profile, activePodIds, cohortId, config } = params;
  const entryPath = `leaderboardEntries/${userId}`;

  // Fetch strictly the student's own non-sensitive inputs
  const [masterySnap, completionsSnap, sessionsSnap, assessmentsSnap] = await Promise.all([
    getDocs(query(collection(db, 'masteryRecords'), where('userId', '==', userId), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'completionRecords'), where('userId', '==', userId), limit(300))).catch(() => null),
    getDocs(query(collection(db, `users/${userId}/studySessions`), limit(200))).catch(() => null),
    getDocs(query(collection(db, `users/${userId}/courseAssessments`), limit(200))).catch(() => null),
  ]);

  const masteryRecords: MasteryRecord[] = masterySnap
    ? masterySnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MasteryRecord, 'id'>) }))
    : [];
  const demonstratedIds = masteryRecords
    .filter((m) =>
      m.status === MasteryStatus.DEMONSTRATED ||
      m.status === MasteryStatus.RETAINED ||
      m.status === MasteryStatus.TRANSFERRED,
    )
    .map((m) => m.competencyCode || m.id);
  const progressingIds = masteryRecords
    .filter((m) => m.status === MasteryStatus.DEVELOPING)
    .map((m) => m.competencyCode || m.id);

  const studyDays = sessionsSnap
    ? sessionsSnap.docs
        .map((d) => d.data() as StudySession)
        .filter((s) => s.status === 'completed' && s.durationMinutes > 0)
        .map((s) => s.startedAtIso)
    : [];

  const completedActivities = completionsSnap
    ? completionsSnap.docs.map((d) => {
        const data = d.data() as { blockId?: string; createdAt?: unknown; updatedAt?: unknown };
        return {
          uniqueId: data.blockId || d.id,
          dayKey: toUtcDayKey((data.createdAt ?? data.updatedAt) as string | Date | { seconds?: number }),
        };
      })
    : [];

  // Course improvement trends (never reading or exposing raw assessment scores!)
  let improvingCoursesCount = 0;
  if (assessmentsSnap) {
    const byCourse = new Map<string, CourseAssessment[]>();
    for (const d of assessmentsSnap.docs) {
      const a = { id: d.id, ...(d.data() as Omit<CourseAssessment, 'id'>) };
      const list = byCourse.get(a.courseId) ?? [];
      list.push(a);
      byCourse.set(a.courseId, list);
    }
    for (const list of byCourse.values()) {
      if (computeAssessmentTrend(list).trend === 'Improving') {
        improvingCoursesCount += 1;
      }
    }
  }

  // Collaborative pod contributions (capped per ISO week inside engine)
  const collaborativeContributions: Array<{ uniqueId: string; weekKey: string }> = [];
  for (const podId of activePodIds.slice(0, 5)) {
    const [acts, comps] = await Promise.all([
      getDocs(query(collection(db, `communityPods/${podId}/activities`), where('userId', '==', userId), limit(50))).catch(() => null),
      getDocs(query(collection(db, `communityPods/${podId}/challengeCompletions`), where('userId', '==', userId), limit(50))).catch(() => null),
    ]);
    if (acts) {
      for (const d of acts.docs) {
        const data = d.data() as PodActivity;
        if (data.isModeratedHidden) continue;
        collaborativeContributions.push({
          uniqueId: `act_${d.id}`,
          weekKey: toIsoWeekKey(toUtcDayKey(data.createdAt as string | Date | { seconds?: number })),
        });
      }
    }
    if (comps) {
      for (const d of comps.docs) {
        const data = d.data() as PodChallengeCompletion;
        collaborativeContributions.push({
          uniqueId: `cmp_${d.id}`,
          weekKey: toIsoWeekKey(toUtcDayKey(data.createdAt as string | Date | { seconds?: number })),
        });
      }
    }
  }

  const calc = computeLeaderboardBreakdown(
    {
      demonstratedCompetencyIds: demonstratedIds,
      progressingCompetencyIds: progressingIds,
      completedStudyDayKeys: studyDays,
      completedActivities,
      improvingCoursesCount,
      collaborativeContributions,
    },
    config,
  );

  const displayLabel =
    profile.leaderboardDisplayMode === 'anonymous'
      ? buildAnonymousAlias(userId)
      : profile.displayName;

  const entry: LeaderboardEntry = {
    userId,
    displayLabel,
    displayMode: profile.leaderboardDisplayMode,
    optedIn: profile.leaderboardOptIn,
    podIds: activePodIds.slice(0, 20),
    cohortId: cohortId || profile.originCohortId || '',
    institution: profile.institution,
    faculty: profile.faculty,
    department: profile.department,
    courseOfStudy: profile.courseOfStudy,
    scoreBreakdown: calc.scoreBreakdown,
    totalPoints: Math.min(50000, calc.totalPoints),
    formulaVersion: calc.formulaVersion,
  };

  try {
    await setDoc(doc(db, entryPath), {
      ...entry,
      updatedAt: serverTimestamp(),
    });
    return entry;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, entryPath);
  }
}

export async function listOptedInLeaderboardEntries(): Promise<LeaderboardEntry[]> {
  const path = 'leaderboardEntries';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('optedIn', '==', true), limit(200)),
    );
    return snap.docs.map((d) => d.data() as LeaderboardEntry);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getMyLeaderboardEntry(userId: string): Promise<LeaderboardEntry | null> {
  const path = `leaderboardEntries/${userId}`;
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) return null;
    return snap.data() as LeaderboardEntry;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}
