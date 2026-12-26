import { z } from 'zod';
import {
  MasteryStatus,
  SessionType,
  type AttendanceRecord,
  type AttendanceStatus,
  type CommitmentStatus,
  type RecordingPolicy,
} from '../types/domain.ts';
import { isSafeHttpUrl, safeIdSchema, safeUrlSchema } from './engine.ts';

export const RECORDING_POLICIES: RecordingPolicy[] = [
  'not_recorded',
  'optional_with_consent',
  'recorded_with_notice',
];

export const ATTENDANCE_STATUSES: AttendanceStatus[] = [
  'present',
  'late',
  'absent',
  'excused',
];

export const COMMITMENT_STATUSES: CommitmentStatus[] = [
  'open',
  'in_progress',
  'completed',
  'blocked',
];

export const COMMITMENT_STATUS_LABELS: Record<CommitmentStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  completed: 'Completed',
  blocked: 'Blocked',
};

export const PRIVATE_SESSION_TYPES: SessionType[] = [
  SessionType.STUDY_POD,
  SessionType.INDIVIDUAL_COACHING,
];

export const liveSessionInputSchema = z.object({
  weekId: safeIdSchema,
  moduleId: z.string().trim().max(64).optional(),
  topic: z.string().trim().max(200).optional(),
  sessionType: z.nativeEnum(SessionType),
  title: z.string().trim().min(3, 'Session title must be at least 3 characters.').max(160),
  description: z.string().trim().max(2000).optional(),
  objectives: z.string().trim().max(1000).optional(),
  facilitatorId: safeIdSchema,
  facilitatorName: z.string().trim().min(1).max(120),
  scheduledAt: z.string().trim().min(8, 'Select a valid date and time.').max(40),
  durationMinutes: z.number().int().min(5, 'Duration must be at least 5 minutes.').max(600),
  materialsUrl: safeUrlSchema.optional(),
  meetingUrl: safeUrlSchema.optional(),
  recordingUrl: safeUrlSchema.optional(),
  venue: z.string().trim().max(200).optional(),
  prepNotes: z.string().trim().max(1500).optional(),
  allowParticipantMic: z.boolean().optional(),
  allowParticipantScreenShare: z.boolean().optional(),
  recordingPolicy: z.enum(['not_recorded', 'optional_with_consent', 'recorded_with_notice']),
  recordingConsentRequired: z.boolean(),
  isPublished: z.boolean(),
});

export const studyPodInputSchema = z.object({
  name: z.string().trim().min(2, 'Pod name must be at least 2 characters.').max(120),
  description: z.string().trim().max(1000).optional(),
  leaderUserId: safeIdSchema,
  leaderDisplayName: z.string().trim().min(1).max(120),
  meetingSchedule: z.string().trim().max(200).optional(),
});

export const commitmentInputSchema = z.object({
  weekId: safeIdSchema,
  goalText: z.string().trim().min(3, 'Commitment goal must be at least 3 characters.').max(500),
  obstacleNote: z.string().trim().max(500).optional(),
  status: z.enum(['open', 'in_progress', 'completed', 'blocked']),
});

export const followUpInputSchema = z.object({
  text: z.string().trim().min(2, 'Follow-up note must be at least 2 characters.').max(500),
});

/**
 * Spec §7.1: Study Pod and individual coaching sessions default to not recorded.
 */
export function getDefaultRecordingPolicy(sessionType: SessionType): RecordingPolicy {
  if (PRIVATE_SESSION_TYPES.includes(sessionType)) {
    return 'not_recorded';
  }
  return 'optional_with_consent';
}

/**
 * Spec §7.1: Recording is configurable by session type and consent; private sessions require explicit consent if recorded.
 */
export function validateRecordingPolicy(
  sessionType: SessionType,
  policy: RecordingPolicy,
  consentRequired: boolean,
): { valid: boolean; reason?: string } {
  if (PRIVATE_SESSION_TYPES.includes(sessionType) && policy !== 'not_recorded' && !consentRequired) {
    return {
      valid: false,
      reason: 'Study Pod and coaching sessions require explicit recording consent when recording is enabled.',
    };
  }
  return { valid: true };
}

/**
 * Ensure external meeting links always use https:// or http:// before rendering an anchor.
 */
export function isSafeMeetingLink(url?: string): boolean {
  return isSafeHttpUrl(url);
}

/**
 * Spec §2.3, §4.6, AT-09: Attending a live session or logging pod commitments never proves competency mastery.
 */
export function resolveMasteryFromAttendance(_status: AttendanceStatus): MasteryStatus {
  return MasteryStatus.NOT_ASSESSED;
}

export function resolveMasteryFromCommitment(_status: CommitmentStatus): MasteryStatus {
  return MasteryStatus.NOT_ASSESSED;
}

export interface AttendanceSummary {
  total: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  label: string;
  disclosure: string;
}

export function summarizeAttendance(
  records: Array<Pick<AttendanceRecord, 'status'>>,
): AttendanceSummary {
  let present = 0;
  let late = 0;
  let absent = 0;
  let excused = 0;
  for (const r of records) {
    if (r.status === 'present') present += 1;
    else if (r.status === 'late') late += 1;
    else if (r.status === 'absent') absent += 1;
    else if (r.status === 'excused') excused += 1;
  }
  return {
    total: records.length,
    present,
    late,
    absent,
    excused,
    label:
      records.length === 0
        ? 'No attendance recorded yet'
        : `${present} present · ${late} late · ${absent} absent · ${excused} excused`,
    disclosure:
      'Attendance tracks live participation only. Attending a session never marks a competency as Demonstrated.',
  };
}

export type ConfidentialAcademicRecordKind =
  | 'submission'
  | 'quiz_attempt'
  | 'rubric_evaluation'
  | 'mastery_record'
  | 'user_profile_pii';

/**
 * Spec §7.2, §9, AT-12: Study Pod membership and leadership grant zero access to confidential academic records.
 */
export function canPodLeaderAccessAcademicRecord(
  _recordKind: ConfidentialAcademicRecordKind,
): boolean {
  return false;
}

/**
 * Deterministic, safe LiveKit room name scoped strictly to a cohort + session.
 */
export function buildLiveRoomName(cohortId: string, sessionId: string): string {
  const safeCohort = cohortId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return `fc_${safeCohort}__${safeSession}`;
}

export function isLiveSessionJoinable(session: { status: string; isLocked?: boolean }, isHost: boolean): boolean {
  if (session.status === 'cancelled' || session.status === 'completed') return false;
  if (session.isLocked && !isHost) return false;
  return true;
}

/**
 * Server-side attendance classification from verified participation duration.
 * Never affects competency mastery (resolveMasteryFromAttendance returns NOT_ASSESSED).
 */
export function computeAttendanceStatusFromDuration(
  totalDurationSeconds: number,
  expectedDurationMinutes: number,
  lateMinutesFromStart = 0,
): AttendanceStatus {
  const durationSec = Math.max(0, totalDurationSeconds);
  const expectedSec = Math.max(60, expectedDurationMinutes * 60);
  if (durationSec < 30) return 'absent';
  const ratio = durationSec / expectedSec;
  if (lateMinutesFromStart >= 15 && ratio < 0.85) return 'late';
  if (ratio >= 0.4) return 'present';
  return 'late';
}

export function formatDurationCompact(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

