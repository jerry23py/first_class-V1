import type { Timestamp } from 'firebase/firestore';

export const Role = {
  SUPER_ADMIN: 'super_admin',
  PROGRAMME_ADMIN: 'programme_admin',
  CONTENT_EDITOR: 'content_editor',
  ACADEMIC_FACILITATOR: 'academic_facilitator',
  TUTOR: 'tutor',
  ACADEMIC_COACH: 'academic_coach',
  ASSESSOR: 'assessor',
  STUDY_POD_LEADER: 'study_pod_leader',
  STUDENT: 'student',
} as const;
export type Role = (typeof Role)[keyof typeof Role];

export const PublishStatus = {
  DRAFT: 'draft',
  IN_PREPARATION: 'in_preparation',
  READY_FOR_REVIEW: 'ready_for_review',
  APPROVED: 'approved',
  SCHEDULED: 'scheduled',
  PUBLISHED: 'published',
  ARCHIVED: 'archived',
} as const;
export type PublishStatus = (typeof PublishStatus)[keyof typeof PublishStatus];

export const SectionKey = {
  WEEK_OVERVIEW: 'week_overview',
  LEARN: 'learn',
  PRACTISE: 'practise',
  APPLY: 'apply',
  DEMONSTRATE: 'demonstrate',
  CONNECT: 'connect',
  REVIEW: 'review',
} as const;
export type SectionKey = (typeof SectionKey)[keyof typeof SectionKey];

export const BlockType = {
  VIDEO: 'video',
  TEXT_LESSON: 'text_lesson',
  DOCUMENT_RESOURCE: 'document_resource',
  INTERACTIVE_WORKSHEET: 'interactive_worksheet',
  INTERACTIVE_TOOL: 'interactive_tool',
  ASSIGNMENT: 'assignment',
  QUIZ: 'quiz',
  REFLECTION: 'reflection',
  LINK_EMBED: 'link_embed',
} as const;
export type BlockType = (typeof BlockType)[keyof typeof BlockType];

export const MasteryStatus = {
  NOT_ASSESSED: 'not_assessed',
  NOT_YET_DEMONSTRATED: 'not_yet_demonstrated',
  DEVELOPING: 'developing',
  DEMONSTRATED: 'demonstrated',
  RETAINED: 'retained',
  TRANSFERRED: 'transferred',
} as const;
export type MasteryStatus = (typeof MasteryStatus)[keyof typeof MasteryStatus];

export const CompletionKind = {
  CONTENT_VIEWED: 'content_viewed',
  CONTENT_COMPLETED: 'content_completed',
  REFLECTION_SUBMITTED: 'reflection_submitted',
} as const;
export type CompletionKind = (typeof CompletionKind)[keyof typeof CompletionKind];

export const MetricStatus = {
  NOT_CONFIGURED: 'not_configured',
  DRAFT_REVIEW: 'draft_review',
  APPROVED: 'approved',
} as const;
export type MetricStatus = (typeof MetricStatus)[keyof typeof MetricStatus];

export type MetricApprovalStatus =
  | 'not_configured'
  | 'draft_review'
  | 'proposed_v1'
  | 'approved'
  | 'research_pending';

export type MetricValidationStatus =
  | 'unvalidated'
  | 'provisional_pending_validation'
  | 'empirically_validated';

export interface MetricComponentWeight {
  key: string;
  label: string;
  weightPct: number;
  formulaNote: string;
  source: string;
}

export interface MetricThresholdBand {
  label: string;
  min?: number | null;
  max?: number | null;
  rangeLabel: string;
  note?: string;
}

export interface MetricVersionSnapshot {
  id: string;
  metricCode: string;
  version: number;
  versionTag?: string;
  name: string;
  category: string;
  status: MetricStatus;
  approvalStatus?: MetricApprovalStatus;
  validationStatus?: MetricValidationStatus;
  formulaSummary?: string;
  componentWeights?: MetricComponentWeight[];
  thresholds?: MetricThresholdBand[];
  inputFields?: string;
  evidenceSources?: string[];
  dataWindow?: string;
  interpretationBands?: string;
  missingDataPolicy?: string;
  minimumEvidenceRule?: string;
  limitations?: string;
  dependentDecisionRules?: string[];
  missingDataLabel: string;
  ownerRole: string;
  changeNote?: string;
  createdBy: string;
  createdAt?: Timestamp | Date;
}

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;
export type OperationType = (typeof OperationType)[keyof typeof OperationType];

export interface SectionDefinition {
  key: SectionKey;
  order: number;
  label: string;
  description: string;
}

export const WEEKLY_SECTIONS: SectionDefinition[] = [
  { key: SectionKey.WEEK_OVERVIEW, order: 1, label: 'Week Overview', description: 'Theme, central question, why it matters, objectives and expected outcomes.' },
  { key: SectionKey.LEARN, order: 2, label: 'Learn', description: 'Recorded lessons, text lessons, teaching materials and supporting resources.' },
  { key: SectionKey.PRACTISE, order: 3, label: 'Practise', description: 'Guided activities, interactive worksheets, practical exercises and templates.' },
  { key: SectionKey.APPLY, order: 4, label: 'Apply', description: 'Real-life academic application, student-created artefacts and practical tasks.' },
  { key: SectionKey.DEMONSTRATE, order: 5, label: 'Demonstrate', description: 'Quizzes, assessments, submissions and feedback.' },
  { key: SectionKey.CONNECT, order: 6, label: 'Connect', description: 'Cohort session, Study Pod, office hours and Academic Coach support.' },
  { key: SectionKey.REVIEW, order: 7, label: 'Review', description: 'Reflection, outstanding actions, next steps and next-week preview.' },
];

export const SECTION_LABELS: Record<SectionKey, string> = {
  [SectionKey.WEEK_OVERVIEW]: 'Week Overview',
  [SectionKey.LEARN]: 'Learn',
  [SectionKey.PRACTISE]: 'Practise',
  [SectionKey.APPLY]: 'Apply',
  [SectionKey.DEMONSTRATE]: 'Demonstrate',
  [SectionKey.CONNECT]: 'Connect',
  [SectionKey.REVIEW]: 'Review',
};

export const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  [BlockType.VIDEO]: 'Video',
  [BlockType.TEXT_LESSON]: 'Text lesson',
  [BlockType.DOCUMENT_RESOURCE]: 'Document / resource',
  [BlockType.INTERACTIVE_WORKSHEET]: 'Interactive worksheet',
  [BlockType.INTERACTIVE_TOOL]: 'Interactive tool',
  [BlockType.ASSIGNMENT]: 'Assignment',
  [BlockType.QUIZ]: 'Quiz',
  [BlockType.REFLECTION]: 'Reflection',
  [BlockType.LINK_EMBED]: 'Link / embed',
};

export const PHASE1_ENABLED_BLOCK_TYPES: BlockType[] = [
  BlockType.TEXT_LESSON,
  BlockType.VIDEO,
  BlockType.DOCUMENT_RESOURCE,
  BlockType.REFLECTION,
  BlockType.LINK_EMBED,
];

export const STATUS_LABELS: Record<PublishStatus, string> = {
  [PublishStatus.DRAFT]: 'Draft',
  [PublishStatus.IN_PREPARATION]: 'In preparation',
  [PublishStatus.READY_FOR_REVIEW]: 'Ready for review',
  [PublishStatus.APPROVED]: 'Approved',
  [PublishStatus.SCHEDULED]: 'Scheduled',
  [PublishStatus.PUBLISHED]: 'Published',
  [PublishStatus.ARCHIVED]: 'Archived',
};

export const MASTERY_LABELS: Record<MasteryStatus, string> = {
  [MasteryStatus.NOT_ASSESSED]: 'Not assessed',
  [MasteryStatus.NOT_YET_DEMONSTRATED]: 'Not yet demonstrated',
  [MasteryStatus.DEVELOPING]: 'Developing',
  [MasteryStatus.DEMONSTRATED]: 'Demonstrated',
  [MasteryStatus.RETAINED]: 'Retained',
  [MasteryStatus.TRANSFERRED]: 'Transferred',
};

export const ROLE_LABELS: Record<Role, string> = {
  [Role.SUPER_ADMIN]: 'Super Administrator',
  [Role.PROGRAMME_ADMIN]: 'Programme Administrator',
  [Role.CONTENT_EDITOR]: 'Content Editor',
  [Role.ACADEMIC_FACILITATOR]: 'Academic Facilitator',
  [Role.TUTOR]: 'Tutor / Subject Expert',
  [Role.ACADEMIC_COACH]: 'Academic Coach',
  [Role.ASSESSOR]: 'Assessor',
  [Role.STUDY_POD_LEADER]: 'Study Pod Leader',
  [Role.STUDENT]: 'Student',
};

export const BOOTSTRAPPED_ADMIN_EMAIL = 'starpress2001@gmail.com';

export type AppThemePreference = 'signature' | 'light' | 'dark';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phoneNumber?: string;
  photoUrl?: string;
  primaryRole: Role;
  status: 'active' | 'inactive' | 'suspended';
  themePreference?: AppThemePreference;
  completedTours?: string[];
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface AssignedCoachSummary {
  cohortId: string;
  cohortName: string;
  coachUserId: string;
  displayName: string;
  photoUrl?: string;
  assignedAt?: Timestamp | Date;
  status: 'active' | 'withdrawn' | 'completed';
  upcomingSessionsCount: number;
  recentFollowUps: Array<{
    id: string;
    sessionId: string;
    sessionTitle: string;
    text: string;
    createdAt?: Timestamp | Date;
  }>;
  interventionsCount: number;
}

export interface UserEnrollment {
  userId: string;
  cohortId: string;
  cohortName: string;
  programmeId: string;
  programmeTitle: string;
  status: 'active' | 'withdrawn' | 'completed';
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface Programme {
  id: string;
  code: string;
  title: string;
  description: string;
  durationWeeks: number;
  objectives?: string;
  targetAudience?: string;
  status: PublishStatus;
  activeVersionId?: string;
  createdBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface ProgrammeVersion {
  id: string;
  programmeId: string;
  versionNumber: number;
  label: string;
  status: Exclude<PublishStatus, typeof PublishStatus.SCHEDULED>;
  notes?: string;
  mandatorySectionKeys: string[];
  createdBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface CurriculumWeek {
  id: string;
  programmeId: string;
  versionId: string;
  weekNumber: number;
  title: string;
  theme?: string;
  centralQuestion?: string;
  programmeStage?: string;
  primaryOutcome?: string;
  description?: string;
  whyItMatters?: string;
  estimatedMinutes?: number;
  status: PublishStatus;
  visibleSectionKeys: SectionKey[];
  learningObjectives: string[];
  competencies: string[];
  previousWeekHint?: string;
  nextWeekHint?: string;
  modules?: WeekModule[];
  updatedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface WeekModule {
  id: string;
  orderIndex: number; // 1..4 by default
  title: string;
  description?: string;
  estimatedMinutes?: number;
  requiresAssessment: boolean;
  minPassPct?: number;
  sequentialUnlock?: boolean;
}

export interface ContentBlock {
  id: string;
  programmeId: string;
  versionId: string;
  weekId: string;
  sectionKey: SectionKey;
  moduleId?: string;
  orderIndex: number;
  blockType: BlockType;
  title: string;
  subtitle?: string;
  summary?: string;
  body?: string;
  resourceUrl?: string;
  providerAdapter: 'external_url' | 'pending_storage' | 'inline_content' | 'platform_storage' | 'firebase_storage';
  promptText?: string;
  keyTakeaways?: string[];
  estimatedMinutes?: number;
  videoCompletionPercent?: number;
  required: boolean;
  downloadAllowed: boolean;
  status: PublishStatus;
  contentVersion: number;
  updatedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface ContentRevision {
  id: string;
  blockId: string;
  contentVersion: number;
  title: string;
  sectionKey: string;
  blockType: string;
  summary?: string;
  body?: string;
  resourceUrl?: string;
  promptText?: string;
  status: string;
  archivedBy: string;
  createdAt?: Timestamp | Date;
}

export interface Cohort {
  id: string;
  code: string;
  name: string;
  programmeId: string;
  versionId: string;
  startDate: string;
  endDate: string;
  capacity?: number;
  status: 'scheduled' | 'active' | 'completed' | 'archived';
  createdBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface CohortMembership {
  id: string;
  cohortId: string;
  userId: string;
  displayName: string;
  roleInCohort: 'student' | 'facilitator' | 'coach' | 'assessor';
  status: 'active' | 'withdrawn' | 'completed';
  enrolledBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export const COHORT_ROLE_LABELS: Record<CohortMembership['roleInCohort'], string> = {
  student: 'Student',
  facilitator: 'Facilitator',
  coach: 'Academic Coach',
  assessor: 'Assessor',
};

export interface WeekProgressionPolicy {
  enabled: boolean;
  sequentialUnlock: boolean;
  requireAllBlocks: boolean;
  requiredActivityIds?: string[];
  requireQuizPass: boolean;
  quizActivityId?: string;
  minQuizPassPct: number;
  requireApprovedAssignment: boolean;
  requiredAssignmentIds?: string[];
  requireMasteryCompetencyCodes?: string[];
}

export type WeekAvailabilityState =
  | 'completed'
  | 'current_unlocked'
  | 'available_not_started'
  | 'locked'
  | 'awaiting_assessment'
  | 'assessment_failed'
  | 'assessment_passed'
  | 'awaiting_scheduled_release';

export interface WeekProgressionRecord {
  id: string;
  userId: string;
  cohortId: string;
  programmeId: string;
  versionId: string;
  weekId: string;
  weekNumber: number;
  state: WeekAvailabilityState;
  unlockedAtIso?: string;
  completedAtIso?: string;
  lastAccessedAtIso?: string;
  quizPassedAtIso?: string;
  unlockReason?: string;
  events?: Array<{
    eventType:
      | 'week_unlocked'
      | 'week_accessed'
      | 'video_watched'
      | 'activity_completed'
      | 'quiz_attempted'
      | 'quiz_passed'
      | 'quiz_failed'
      | 'competency_demonstrated'
      | 'week_completed'
      | 'programme_completed';
    atIso: string;
    detail?: string;
  }>;
  updatedAt?: Timestamp | Date;
}

export interface DeliveredWeek {
  id: string;
  cohortId: string;
  programmeId: string;
  versionId: string;
  weekId: string;
  weekNumber: number;
  title: string;
  theme?: string;
  centralQuestion?: string;
  programmeStage?: string;
  primaryOutcome?: string;
  description?: string;
  whyItMatters?: string;
  estimatedMinutes?: number;
  visibleSectionKeys: SectionKey[];
  learningObjectives: string[];
  competencies: string[];
  previousWeekHint?: string;
  nextWeekHint?: string;
  modules?: WeekModule[];
  progressionPolicy?: WeekProgressionPolicy;
  isReleased: boolean;
  releaseAt: string;
  dueAt?: string;
  releaseVersion: number;
  releasedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface DeliveredBlock {
  id: string;
  cohortId: string;
  weekId: string;
  blockId: string;
  sectionKey: SectionKey;
  moduleId?: string;
  orderIndex: number;
  blockType: BlockType;
  title: string;
  subtitle?: string;
  summary?: string;
  body?: string;
  resourceUrl?: string;
  promptText?: string;
  keyTakeaways?: string[];
  estimatedMinutes?: number;
  videoCompletionPercent?: number;
  required: boolean;
  downloadAllowed: boolean;
  contentVersion: number;
  isReleased: boolean;
  releasedBy: string;
  updatedAt?: Timestamp | Date;
}

export interface CompletionRecord {
  id: string;
  userId: string;
  cohortId: string;
  programmeId: string;
  versionId: string;
  weekId: string;
  blockId: string;
  blockType: BlockType;
  contentVersion: number;
  recordKind: CompletionKind;
  reflectionText?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface MasteryRecord {
  id: string;
  userId: string;
  cohortId: string;
  competencyCode: string;
  status: MasteryStatus;
  evidenceNote?: string;
  assessedBy: string;
  updatedAt?: Timestamp | Date;
}

export interface MetricDefinition {
  id: string;
  code: string;
  name: string;
  category: string;
  status: MetricStatus;
  versionTag?: string;
  approvalStatus?: MetricApprovalStatus;
  validationStatus?: MetricValidationStatus;
  formulaSummary?: string;
  componentWeights?: MetricComponentWeight[];
  thresholds?: MetricThresholdBand[];
  inputFields?: string;
  evidenceSources?: string[];
  dataWindow?: string;
  interpretationBands?: string;
  missingDataPolicy?: string;
  minimumEvidenceRule?: string;
  limitations?: string;
  dependentDecisionRules?: string[];
  version?: number;
  missingDataLabel: string;
  ownerRole: string;
  updatedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export type AuditCategory =
  | 'auth'
  | 'user'
  | 'admin'
  | 'permission'
  | 'config'
  | 'oversight'
  | 'maintenance'
  | 'academic';

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole?: string;
  action: string;
  category?: AuditCategory;
  entityType: string;
  entityId: string;
  targetUid?: string;
  summary: string;
  beforeSummary?: string;
  afterSummary?: string;
  reason?: string;
  createdAt?: Timestamp | Date;
}

// --- Phase 2: Activities, Worksheets, Quizzes, Assignments, Rubrics & Evaluations ---
export const ActivityType = {
  ASSIGNMENT: 'assignment',
  INTERACTIVE_WORKSHEET: 'interactive_worksheet',
  QUIZ: 'quiz',
} as const;
export type ActivityType = (typeof ActivityType)[keyof typeof ActivityType];

export const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
  [ActivityType.ASSIGNMENT]: 'Assignment',
  [ActivityType.INTERACTIVE_WORKSHEET]: 'Interactive worksheet',
  [ActivityType.QUIZ]: 'Quiz',
};

export const SubmissionStatus = {
  NOT_SUBMITTED: 'not_submitted',
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  UNDER_REVIEW: 'under_review',
  FEEDBACK_AVAILABLE: 'feedback_available',
  REVISION_REQUESTED: 'revision_requested',
  RESUBMITTED: 'resubmitted',
  ACCEPTED: 'accepted',
} as const;
export type SubmissionStatus = (typeof SubmissionStatus)[keyof typeof SubmissionStatus];

export const SUBMISSION_STATUS_LABELS: Record<SubmissionStatus, string> = {
  [SubmissionStatus.NOT_SUBMITTED]: 'Not submitted',
  [SubmissionStatus.DRAFT]: 'Draft',
  [SubmissionStatus.SUBMITTED]: 'Submitted',
  [SubmissionStatus.UNDER_REVIEW]: 'Under review',
  [SubmissionStatus.FEEDBACK_AVAILABLE]: 'Feedback available',
  [SubmissionStatus.REVISION_REQUESTED]: 'Revision requested',
  [SubmissionStatus.RESUBMITTED]: 'Resubmitted',
  [SubmissionStatus.ACCEPTED]: 'Accepted',
};

export type EvaluationOutcome =
  | typeof SubmissionStatus.FEEDBACK_AVAILABLE
  | typeof SubmissionStatus.REVISION_REQUESTED
  | typeof SubmissionStatus.ACCEPTED;

export interface RubricCriterionLevel {
  label: string;
  points: number;
  descriptor: string;
}

export interface RubricCriterion {
  id: string;
  title: string;
  description: string;
  maxPoints: number;
  levels: RubricCriterionLevel[];
}

export interface Rubric {
  id: string;
  title: string;
  description?: string;
  competencyCode: string;
  passScore: number;
  maxScore: number;
  criteria: RubricCriterion[];
  status: 'draft' | 'published' | 'archived';
  createdBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export type WorksheetFieldType = 'short_text' | 'long_text' | 'single_choice' | 'rating' | 'checkbox';

export interface WorksheetField {
  id: string;
  label: string;
  fieldType: WorksheetFieldType;
  required: boolean;
  options?: string[];
  helperText?: string;
}

export type QuizQuestionType = 'single_choice' | 'multiple_select' | 'true_false' | 'short_answer';

export interface QuizQuestion {
  id: string;
  prompt: string;
  questionType: QuizQuestionType;
  options?: string[];
  correctAnswer?: string;
  acceptableAnswers?: string[];
  explanation?: string;
  points: number;
}

export interface LearningActivity {
  id: string;
  cohortId: string;
  weekId: string;
  moduleId?: string;
  activityType: ActivityType;
  title: string;
  instructions: string;
  purpose?: string;
  competencyCode?: string;
  rubricId?: string;
  dueAt?: string;
  maxAttempts: number;
  passScore?: number;
  allowResubmission: boolean;
  worksheetFields?: WorksheetField[];
  quizQuestions?: QuizQuestion[];
  isPublished: boolean;
  contentVersion: number;
  createdBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface AssignmentSubmission {
  id: string;
  cohortId: string;
  activityId: string;
  weekId: string;
  userId: string;
  studentName: string;
  status: Exclude<SubmissionStatus, typeof SubmissionStatus.NOT_SUBMITTED>;
  textResponse: string;
  artifactUrl: string;
  attemptNumber: number;
  contentVersion: number;
  assessorId?: string;
  feedbackSummary?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface SubmissionHistoryEntry {
  id: string;
  submissionId: string;
  userId: string;
  attemptNumber: number;
  status: 'draft' | 'submitted' | 'resubmitted';
  textResponse: string;
  artifactUrl: string;
  contentVersion: number;
  createdAt?: Timestamp | Date;
}

export interface WorksheetResponse {
  id: string;
  cohortId: string;
  activityId: string;
  weekId: string;
  userId: string;
  status: 'draft' | 'submitted';
  answers: Record<string, string | boolean | number>;
  contentVersion: number;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface QuizAttempt {
  id: string;
  cohortId: string;
  activityId: string;
  weekId: string;
  userId: string;
  attemptNumber: number;
  answers: Record<string, string>;
  autoScore: number;
  maxScore: number;
  passed: boolean;
  requiresManualReview: boolean;
  contentVersion: number;
  createdAt?: Timestamp | Date;
}

export interface CriterionScoreEntry {
  criterionId: string;
  title: string;
  score: number;
  maxPoints: number;
  note?: string;
}

export interface RubricEvaluation {
  id: string;
  submissionId: string;
  cohortId: string;
  activityId: string;
  rubricId: string;
  studentUserId: string;
  assessorId: string;
  totalScore: number;
  maxScore: number;
  criteriaScores: CriterionScoreEntry[];
  outcome: EvaluationOutcome;
  feedback: string;
  competencyCode: string;
  masteryStatus: MasteryStatus;
  createdAt?: Timestamp | Date;
}

// --- Phase 3: FIRST CLASS LIVE & Study Pods ---
export const SessionType = {
  COHORT_SESSION: 'cohort_session',
  STUDY_POD: 'study_pod',
  MASTERCLASS: 'masterclass',
  OFFICE_HOURS: 'office_hours',
  INDIVIDUAL_COACHING: 'individual_coaching',
  TARGETED_INTERVENTION: 'targeted_intervention',
} as const;
export type SessionType = (typeof SessionType)[keyof typeof SessionType];

export const SESSION_TYPE_LABELS: Record<SessionType, string> = {
  [SessionType.COHORT_SESSION]: 'Cohort session',
  [SessionType.STUDY_POD]: 'Study Pod',
  [SessionType.MASTERCLASS]: 'Masterclass',
  [SessionType.OFFICE_HOURS]: 'Office hours',
  [SessionType.INDIVIDUAL_COACHING]: 'Individual coaching',
  [SessionType.TARGETED_INTERVENTION]: 'Targeted intervention',
};

export type RecordingPolicy = 'not_recorded' | 'optional_with_consent' | 'recorded_with_notice';

export const RECORDING_POLICY_LABELS: Record<RecordingPolicy, string> = {
  not_recorded: 'Not recorded (default for private sessions)',
  optional_with_consent: 'Optional recording with explicit consent',
  recorded_with_notice: 'Recorded with advance notice',
};

export type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused';

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: 'Present',
  late: 'Late',
  absent: 'Absent',
  excused: 'Excused',
};

export interface LiveSession {
  id: string;
  cohortId: string;
  weekId: string;
  moduleId?: string;
  topic?: string;
  sessionType: SessionType;
  title: string;
  description?: string;
  objectives?: string;
  facilitatorId: string;
  facilitatorName: string;
  scheduledAt: string;
  durationMinutes: number;
  liveRoomName?: string;
  isLocked?: boolean;
  allowParticipantMic?: boolean;
  allowParticipantScreenShare?: boolean;
  hostStartedAt?: string;
  endedAt?: string;
  materialsUrl?: string;
  meetingUrl?: string;
  venue?: string;
  prepNotes?: string;
  recordingUrl?: string;
  recordingPolicy: RecordingPolicy;
  recordingConsentRequired: boolean;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  isPublished: boolean;
  createdBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface AttendanceRecord {
  id: string;
  cohortId: string;
  sessionId: string;
  userId: string;
  displayName: string;
  status: AttendanceStatus;
  note?: string;
  joinCount?: number;
  rejoinCount?: number;
  totalDurationSeconds?: number;
  firstJoinedAt?: string;
  lastLeftAt?: string;
  recordedBy: string;
  updatedAt?: Timestamp | Date;
}

export interface SessionFollowUp {
  id: string;
  cohortId: string;
  sessionId: string;
  text: string;
  createdBy: string;
  createdByName: string;
  createdAt?: Timestamp | Date;
}

export interface StudyPod {
  id: string;
  cohortId: string;
  name: string;
  description?: string;
  leaderUserId: string;
  leaderDisplayName: string;
  meetingSchedule?: string;
  status: 'active' | 'archived';
  createdBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface PodMembership {
  id: string;
  cohortId: string;
  podId: string;
  userId: string;
  displayName: string;
  roleInPod: 'member' | 'leader';
  status: 'active' | 'reassigned' | 'inactive';
  assignedBy: string;
  updatedAt?: Timestamp | Date;
}

export interface UserPodIndex {
  cohortId: string;
  podId: string;
  podName: string;
  userId: string;
  roleInPod: 'member' | 'leader';
  status: 'active' | 'reassigned' | 'inactive';
}

export type CommitmentStatus = 'open' | 'in_progress' | 'completed' | 'blocked';

export interface PodCommitment {
  id: string;
  cohortId: string;
  podId: string;
  weekId: string;
  userId: string;
  displayName: string;
  goalText: string;
  obstacleNote?: string;
  status: CommitmentStatus;
  followUpNote?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

// --- Phase 4: Academic Intelligence, Study Plans, Interventions, Reports & AI Coach ---
export type StudyTaskStatus = 'planned' | 'in_progress' | 'completed' | 'deferred';

export const STUDY_TASK_STATUS_LABELS: Record<StudyTaskStatus, string> = {
  planned: 'Planned',
  in_progress: 'In progress',
  completed: 'Completed',
  deferred: 'Deferred',
};

export interface StudyPlanTask {
  id: string;
  userId: string;
  cohortId: string;
  weekId: string;
  title: string;
  focusArea?: string;
  dueDate?: string;
  plannedMinutes?: number;
  status: StudyTaskStatus;
  notes?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export type InterventionSignalType =
  | 'missed_assignments'
  | 'low_mastery'
  | 'poor_attendance'
  | 'academic_decline'
  | 'low_consistency'
  | 'exam_readiness'
  | 'potential_overload';

export const INTERVENTION_SIGNAL_LABELS: Record<InterventionSignalType, string> = {
  missed_assignments: 'Missed assignments',
  low_mastery: 'Low competency mastery',
  poor_attendance: 'Poor live attendance',
  academic_decline: 'Academic decline',
  low_consistency: 'Low consistency',
  exam_readiness: 'Exam readiness concern',
  potential_overload: 'Potential overload',
};

export type InterventionType =
  | 'recovery_plan'
  | 'coaching'
  | 'revision_plan'
  | 'live_intervention'
  | 'accountability_challenge'
  | 'pod_support'
  | 'academic_support';

export const INTERVENTION_TYPE_LABELS: Record<InterventionType, string> = {
  recovery_plan: 'Recovery plan',
  coaching: '1:1 Coaching',
  revision_plan: 'Revision plan',
  live_intervention: 'Live intervention session',
  accountability_challenge: 'Accountability challenge',
  pod_support: 'Study Pod support',
  academic_support: 'Academic support programme',
};

export type InterventionStatus = 'open' | 'in_review' | 'in_progress' | 'resolved' | 'dismissed';

export const INTERVENTION_STATUS_LABELS: Record<InterventionStatus, string> = {
  open: 'Open',
  in_review: 'In review',
  in_progress: 'In progress',
  resolved: 'Resolved',
  dismissed: 'Dismissed',
};

export type InterventionPriorityBand =
  | 'Critical'
  | 'High'
  | 'Moderate'
  | 'Low'
  | 'Insufficient Evidence';

export type InterventionEffectivenessBand =
  | 'Highly Effective'
  | 'Effective'
  | 'Partially Effective'
  | 'Ineffective'
  | 'Not Yet Evaluated';

export type InterventionOutcomeClassification =
  | 'successful'
  | 'partially_successful'
  | 'unsuccessful'
  | 'no_measurable_change'
  | 'deteriorated'
  | 'insufficient_evidence'
  | 'student_declined'
  | 'abandoned';

export const INTERVENTION_OUTCOME_LABELS: Record<InterventionOutcomeClassification, string> = {
  successful: 'Successful',
  partially_successful: 'Partially Successful',
  unsuccessful: 'Unsuccessful',
  no_measurable_change: 'No Measurable Change',
  deteriorated: 'Deteriorated',
  insufficient_evidence: 'Insufficient Evidence',
  student_declined: 'Student Declined',
  abandoned: 'Abandoned',
};

export type InterventionRepeatPolicy =
  | 'block_repeat_without_review'
  | 'allow_after_cooldown'
  | 'escalate_to_coach';

export type InterventionRuleApprovalStatus =
  | 'draft_review'
  | 'proposed_v1'
  | 'approved'
  | 'retired';

export type InterventionSelectionScenarioKey =
  | 'poor_competency_mastery'
  | 'declining_academic_performance'
  | 'poor_consistency'
  | 'weak_examination_readiness'
  | 'poor_study_discipline'
  | 'possible_burnout'
  | 'failed_previous_intervention'
  | 'strong_performance_and_mastery';

export interface InterventionPriorityWeights {
  severity: number;
  academicImpact: number;
  urgency: number;
  evidenceStrength: number;
  persistence: number;
  feasibility: number;
}

export interface InterventionPriorityThresholds {
  criticalMin: number;
  highMin: number;
  moderateMin: number;
}

export interface InterventionEffectivenessWeights {
  academicOutcome: number;
  competencyBehaviour: number;
  objectiveAchievement: number;
  sustainability: number;
  engagement: number;
}

export interface InterventionEffectivenessThresholds {
  highlyEffectiveMin: number;
  effectiveMin: number;
  partiallyEffectiveMin: number;
}

export interface InterventionSelectionMappingEntry {
  key: InterventionSelectionScenarioKey;
  label: string;
  interventionTypes: InterventionType[];
  strategySummary: string;
  measurementWindowDays: number;
}

export interface InterventionAcademicStateSnapshot {
  capturedAtIso: string;
  performancePct: number | null;
  masteryPct: number | null;
  consistencyPct: number | null;
  studyDisciplinePct: number | null;
  examReadinessPct: number | null;
  burnoutRiskBand?: string | null;
  academicRiskBand?: string | null;
  evidenceNote?: string;
}

export interface InterventionRule {
  id: string;
  title: string;
  signalType: InterventionSignalType;
  thresholdDescription: string;
  evidenceSource: string;
  cooldownDays: number;
  reviewPeriodDays?: number;
  minimumEvidenceNote?: string;
  repeatPolicy?: InterventionRepeatPolicy;
  recipientRole: string;
  recommendedAction: string;
  escalationCriteria?: string;
  closureCriteria?: string;
  status: 'draft' | 'active' | 'paused';
  version?: number;
  versionTag?: string;
  approvalStatus?: InterventionRuleApprovalStatus;
  priorityWeights?: InterventionPriorityWeights;
  priorityThresholds?: InterventionPriorityThresholds;
  effectivenessWeights?: InterventionEffectivenessWeights;
  effectivenessThresholds?: InterventionEffectivenessThresholds;
  selectionMapping?: InterventionSelectionMappingEntry[];
  defaultOutcomeClassification?: InterventionOutcomeClassification;
  changeNote?: string;
  createdBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface InterventionRuleVersionSnapshot {
  id: string;
  ruleId: string;
  version: number;
  versionTag?: string;
  title: string;
  signalType: InterventionSignalType;
  approvalStatus?: InterventionRuleApprovalStatus;
  status: 'draft' | 'active' | 'paused';
  cooldownDays: number;
  reviewPeriodDays?: number;
  minimumEvidenceNote?: string;
  repeatPolicy?: InterventionRepeatPolicy;
  priorityWeights?: InterventionPriorityWeights;
  priorityThresholds?: InterventionPriorityThresholds;
  effectivenessWeights?: InterventionEffectivenessWeights;
  effectivenessThresholds?: InterventionEffectivenessThresholds;
  selectionMapping?: InterventionSelectionMappingEntry[];
  escalationCriteria?: string;
  closureCriteria?: string;
  changeNote?: string;
  createdBy: string;
  createdAt?: Timestamp | Date;
}

export interface InterventionRecord {
  id: string;
  userId: string;
  studentName: string;
  cohortId: string;
  ruleId?: string;
  ruleVersion?: number;
  signalType: InterventionSignalType;
  detectionOutcome: 'risk_detected' | 'insufficient_information';
  interventionType: InterventionType;
  evidenceSummary: string;
  recommendedAction: string;
  requiresHumanReview: boolean;
  status: InterventionStatus;
  reviewNote?: string;
  interventionPriorityScore?: number | null;
  interventionPriorityBand?: InterventionPriorityBand;
  priorityExplanation?: string;
  selectionRationale?: string;
  adaptationNote?: string;
  measurementWindowDays?: number;
  preInterventionState?: InterventionAcademicStateSnapshot;
  postInterventionState?: InterventionAcademicStateSnapshot;
  effectivenessScore?: number | null;
  effectivenessBand?: InterventionEffectivenessBand;
  outcomeClassification?: InterventionOutcomeClassification;
  outcomeEvidenceSummary?: string;
  causalClaimAllowed?: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export type CurriculumCompletedStatus = 'yes' | 'partial' | 'no';

export const CURRICULUM_COMPLETED_LABELS: Record<CurriculumCompletedStatus, string> = {
  yes: 'Yes, finished',
  partial: 'Partially finished',
  no: 'Not yet',
};

export type WeeklyReportDeliveryChannel = 'email' | 'whatsapp' | 'both' | 'in_app_only';

export const WEEKLY_REPORT_DELIVERY_LABELS: Record<WeeklyReportDeliveryChannel, string> = {
  email: 'Email',
  whatsapp: 'WhatsApp',
  both: 'Email & WhatsApp',
  in_app_only: 'In-app only',
};

export type WeeklyReportFormProvider = 'tally' | 'google_form';

export const WEEKLY_REPORT_FORM_PROVIDER_LABELS: Record<WeeklyReportFormProvider, string> = {
  tally: 'Tally',
  google_form: 'Google Form',
};

export type WeeklyReportDeliveryStatus = 'saved_pending_provider' | 'in_app_only';

export interface WeeklyReport {
  id: string;
  userId: string;
  cohortId: string;
  weekId: string;
  weekLabel: string;
  contentCompletedCount: number;
  contentRequiredCount: number;
  assignmentsSubmittedCount: number;
  quizAttemptsCount: number;
  masteryDemonstratedCount: number;
  masteryTotalRecords: number;
  attendanceRecordedCount: number;
  studyTasksCompletedCount: number;
  studyTasksTotalCount: number;
  openInterventionsCount: number;
  unavailableMetrics: string[];
  dataCoverageNote: string;
  formProvider?: WeeklyReportFormProvider;
  formUrl?: string;
  stressLevel?: number;
  lecturesAttended?: number;
  weekFruitfulness?: number;
  curriculumCompleted?: CurriculumCompletedStatus;
  winsHighlight?: string;
  challengesNote?: string;
  nextWeekFocus?: string;
  deliveryChannel?: WeeklyReportDeliveryChannel;
  deliveryTarget?: string;
  deliveryStatus?: WeeklyReportDeliveryStatus;
  createdBy: string;
  createdAt?: Timestamp | Date;
}

export interface AiCoachLog {
  id: string;
  userId: string;
  cohortId: string;
  promptVersion: string;
  model: string;
  focusQuestion?: string;
  headline: string;
  observations: string[];
  recommendations: string[];
  uncertaintyNote: string;
  citedRecordIds: string[];
  requiresHumanReview: boolean;
  createdAt?: Timestamp | Date;
}

// --- Phase 5: Ecosystem (Opportunity Hub, Notifications, Billing Shells, Graduation & Alumni) ---
export type OpportunityCategory =
  | 'scholarship'
  | 'internship'
  | 'research'
  | 'graduate_school'
  | 'leadership'
  | 'fellowship'
  | 'career'
  | 'competition'
  | 'first_class_approved';

export const OPPORTUNITY_CATEGORY_LABELS: Record<OpportunityCategory, string> = {
  scholarship: 'Scholarship',
  internship: 'Internship',
  research: 'Research',
  graduate_school: 'Graduate school',
  leadership: 'Leadership',
  fellowship: 'Fellowship',
  career: 'Career programme',
  competition: 'Competition',
  first_class_approved: 'FIRST CLASS opportunity',
};

export interface Opportunity {
  id: string;
  title: string;
  category: OpportunityCategory;
  source: string;
  eligibilitySummary: string;
  locationOrRemote: string;
  deadline?: string;
  applicationUrl: string;
  verificationDate: string;
  matchingRationale?: string;
  status: 'draft' | 'published' | 'archived';
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export type NotificationCategory =
  | 'session'
  | 'assignment'
  | 'assessment_result'
  | 'study_reminder'
  | 'curriculum'
  | 'coach_message'
  | 'risk'
  | 'opportunity'
  | 'goal'
  | 'intervention'
  | 'milestone'
  | 'pod'
  | 'system';

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  risk: 'Academic alerts & risk warnings',
  assignment: 'Assessment deadlines',
  assessment_result: 'Assessment results',
  study_reminder: 'Study reminders',
  curriculum: 'Curriculum & weekly releases',
  pod: 'Study Pod activities',
  session: 'FIRST CLASS LIVE announcements',
  coach_message: 'Academic Coach messages',
  system: 'Platform announcements',
  opportunity: 'Opportunities',
  goal: 'Weekly goals',
  intervention: 'Intervention reminders',
  milestone: 'Milestones',
};

export interface NotificationItem {
  id: string;
  userId: string;
  cohortId?: string;
  category: NotificationCategory;
  title: string;
  body: string;
  actionLabel?: string;
  actionTarget?: string;
  dedupKey: string;
  isRead: boolean;
  deliveryStatus: 'in_app_delivered';
  createdBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface NotificationPreference {
  userId: string;
  inAppEnabled: boolean;
  emailEnabled?: boolean;
  whatsappEnabled?: boolean;
  pushEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  timezone: string;
  mutedCategories: NotificationCategory[];
  updatedAt?: Timestamp | Date;
}

export type BillingCycle = 'unconfigured' | 'monthly' | 'quarterly' | 'annual' | 'one_time';

export const BILLING_CYCLE_LABELS: Record<BillingCycle, string> = {
  unconfigured: 'Not yet configured',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annual: 'Annual',
  one_time: 'One-time',
};

export interface SubscriptionPlan {
  id: string;
  code: string;
  name: string;
  description: string;
  billingCycle: BillingCycle;
  priceLabel?: string;
  currency?: string;
  entitlements: string[];
  status: 'draft' | 'active' | 'archived';
  providerStatus: 'pending_product_owner_confirmation';
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export type SubscriptionStatus = 'pending_provider' | 'active' | 'expired' | 'cancelled';
export type PaymentStatus = 'not_configured' | 'pending' | 'manual_grant' | 'paid' | 'refunded';

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  not_configured: 'Provider not configured',
  pending: 'Pending confirmation',
  manual_grant: 'Manual institutional grant',
  paid: 'Paid (recorded)',
  refunded: 'Refunded',
};

export interface SubscriptionRecord {
  id: string;
  userId: string;
  studentName: string;
  planId: string;
  planName: string;
  cohortId?: string;
  status: SubscriptionStatus;
  paymentStatus: PaymentStatus;
  notes?: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface GraduationCriteria {
  id: string;
  programmeId: string;
  title: string;
  minRequiredBlocksCount: number;
  minSubmittedAssignmentsCount: number;
  minDemonstratedMasteryCount: number;
  minAttendancePresentCount: number;
  alumniAccessSummary?: string;
  certificateEnabled: boolean;
  status: 'draft' | 'active' | 'archived';
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export type GraduationStatus =
  | 'in_progress'
  | 'eligible_for_review'
  | 'graduated'
  | 'alumni_active'
  | 'deferred';

export const GRADUATION_STATUS_LABELS: Record<GraduationStatus, string> = {
  in_progress: 'In progress',
  eligible_for_review: 'Eligible for human review',
  graduated: 'Graduated',
  alumni_active: 'Alumni (active)',
  deferred: 'Deferred',
};

export interface GraduationRecord {
  id: string;
  userId: string;
  studentName: string;
  cohortId: string;
  programmeId: string;
  criteriaId: string;
  status: GraduationStatus;
  observedBlocksCount: number;
  observedAssignmentsCount: number;
  observedMasteryCount: number;
  observedAttendanceCount: number;
  coachRecommendation?: string;
  nextSteps?: string;
  alumniAccessEnabled: boolean;
  certificateIssued: boolean;
  reviewedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

// --- Phase B: Student Academic Profile, Onboarding Goal, Semesters, Courses, Study Sessions & Deterministic Intelligence ---

export type MeasurementStatus =
  | 'MEASURED'
  | 'NOT_MEASURED'
  | 'NO_ACTIVITY'
  | 'INSUFFICIENT_EVIDENCE'
  | 'PARTIAL_EVIDENCE';

export type DataProvenance = 'self_reported' | 'institutionally_verified';
export type GoalDirection = 'increasing' | 'decreasing';
export type SemesterStatus = 'active' | 'completed' | 'archived';
export type CourseAssessmentType = 'test' | 'exam' | 'assignment';
export type StudySessionStatus = 'active' | 'completed' | 'abandoned';
export type AcademicRiskBand = 'SAFE' | 'WARNING' | 'DANGER' | 'NOT_MEASURED';
export type AcademicPriorityBand = 'URGENT' | 'ACTIONABLE' | 'NORMAL' | 'NO_PRIORITY_EVIDENCE';
export type AssessmentTrendLabel = 'Improving' | 'Declining' | 'Steady' | 'Baseline' | 'No Data';
export type StudyTrendLabel = 'Strong' | 'Steady' | 'Needs Attention' | 'No Activity';

export interface StudentAcademicProfile {
  userId: string;
  institution: string;
  faculty?: string;
  department: string;
  level: string;
  programmeName: string;
  academicInterests?: string[];
  cgpaScale: number;
  currentCgpa?: number | null;
  targetCgpa?: number | null;
  cgpaSource: DataProvenance;
  studyHabits?: string;
  preferredStudyTime?: 'morning' | 'afternoon' | 'evening' | 'night' | 'flexible';
  learningPreference?: 'visual' | 'reading' | 'practice' | 'discussion' | 'mixed';
  confidenceLevel?: number | null; // 1-5 self-reported
  primaryChallenge?: string;
  academicChallenges?: string[];
  supportNeeds?: string[];
  goalTitle?: string;
  goalType?: 'numeric' | 'qualitative';
  goalDirection?: GoalDirection;
  goalUnit?: string;
  goalBaseline?: number | null;
  goalCurrent?: number | null;
  goalTarget?: number | null;
  goalCompletedMilestones?: number | null;
  goalTotalMilestones?: number | null;
  goalUpdatedReason?: string;
  onboardingCompleted: boolean;
  onboardingStep?: number;
  onboardingStartedAt?: string;
  onboardingCompletedAt?: string;
  originalBaselineId?: string;
  academicTarget?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface GoalHistoryEntry {
  id: string;
  userId: string;
  goalTitle: string;
  previousTitle?: string;
  goalType: 'numeric' | 'qualitative';
  goalDirection: GoalDirection;
  goalUnit?: string;
  goalBaseline?: number | null;
  goalCurrent?: number | null;
  goalTarget?: number | null;
  originalTarget?: number | null;
  previousTarget?: number | null;
  goalCompletedMilestones?: number | null;
  goalTotalMilestones?: number | null;
  effectiveDate?: string;
  reason?: string;
  recordedAt?: Timestamp | Date;
}

export interface AcademicSemester {
  id: string;
  userId: string;
  label: string;
  academicYear: string;
  termName: string;
  status: SemesterStatus;
  startDate?: string;
  endDate?: string;
  academicTarget?: string;
  institution?: string;
  department?: string;
  level?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface AcademicCourse {
  id: string;
  userId: string;
  semesterId: string;
  code: string;
  title: string;
  creditUnits: number | null;
  description?: string;
  lecturerOrClass?: string;
  topicCount?: number;
  sourceImportId?: string;
  selfConfidencePct?: number | null; // Explicitly self-reported
  verifiedMasteryPct?: number | null; // Strictly admin/assessor-verified; students cannot self-assign
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface CourseTopic {
  id: string;
  userId: string;
  semesterId: string;
  courseId: string;
  title: string;
  numbering?: string;
  subtopics: string[];
  orderIndex: number;
  confidence?: 'high' | 'medium' | 'low';
  reviewRequired?: boolean;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export type CourseDuplicateAction = 'create_new' | 'skip_existing' | 'update_existing' | 'create_duplicate';

export interface ParsedTopicDraft {
  id: string;
  title: string;
  numbering?: string;
  subtopics: string[];
  confidence: 'high' | 'medium' | 'low';
  reviewRequired: boolean;
  reviewNote?: string;
}

export interface ParsedCourseDraft {
  id: string;
  code: string;
  title: string;
  creditUnits: number | null;
  description: string;
  lecturerOrClass: string;
  topics: ParsedTopicDraft[];
  confidence: 'high' | 'medium' | 'low';
  reviewRequired: boolean;
  reviewNotes: string[];
  duplicateMatchCourseId?: string | null;
  duplicateMatchReason?: string;
  duplicateAction?: CourseDuplicateAction;
}

export interface CourseImportRecord {
  id: string;
  userId: string;
  semesterId: string;
  originalText: string;
  model: string;
  extractedCount: number;
  warnings: string[];
  createdAt?: Timestamp | Date;
}

export interface CourseAssessment {
  id: string;
  userId: string;
  semesterId: string;
  courseId: string;
  type: CourseAssessmentType;
  title: string;
  scorePct: number;
  takenAt: string; // ISO date YYYY-MM-DD
  source: DataProvenance;
  createdAt?: Timestamp | Date;
}

export interface StudySession {
  id: string;
  userId: string;
  semesterId?: string;
  courseId?: string;
  focusLabel: string;
  status: StudySessionStatus;
  startedAtIso: string;
  endedAtIso?: string;
  durationMinutes: number;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export type MissionStatus = 'active' | 'completed' | 'abandoned';

export interface AcademicMission {
  id: string;
  userId: string;
  courseId?: string;
  title: string;
  objective: string;
  targetMinutes: number;
  source: 'focus_engine' | 'student_created';
  status: MissionStatus;
  startedAtIso: string;
  completedAtIso?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

// --- Phase D: Server-Side Pagination, Verified Certificates & Video Playback Resume ---

export type SortDirection = 'asc' | 'desc';

export interface PaginationMeta {
  page: number;
  pageSize: number;
  totalRecords: number;
  totalPages: number;
  hasPrev: boolean;
  hasNext: boolean;
  rangeStart: number;
  rangeEnd: number;
}

export interface PaginatedResult<T> {
  items: T[];
  meta: PaginationMeta;
  /** Opaque Firestore document snapshot cursor for requesting the next page. */
  lastCursor: unknown | null;
}

export type CertificateStatus = 'valid' | 'revoked';

export interface CertificateRecord {
  id: string;
  certificateId: string;
  userId: string;
  studentName: string;
  programmeId: string;
  programmeTitle: string;
  cohortId: string;
  cohortName: string;
  criteriaId: string;
  graduationRecordId: string;
  certificateTitle: string;
  issuedDate: string; // YYYY-MM-DD
  status: CertificateStatus;
  issuedBy: string;
  createdAt?: Timestamp | Date;
}

export interface CertificateVerificationResult {
  certificateId: string;
  studentName: string;
  programmeTitle: string;
  cohortName: string;
  certificateTitle: string;
  issuedDate: string;
  status: CertificateStatus;
}

export interface PlaybackProgress {
  id: string;
  userId: string;
  cohortId: string;
  weekId: string;
  blockId: string;
  positionSeconds: number;
  durationSeconds: number;
  completed: boolean;
  completedAtIso?: string;
  updatedByClientIso: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

// --- Module 04: Academic Intelligence Diagnostic Baseline (no invented composite score) ---

export type DiagnosticDomainKey =
  | 'performance_readiness'
  | 'study_discipline'
  | 'consistency'
  | 'time_management'
  | 'exam_preparation'
  | 'academic_confidence'
  | 'goal_alignment';

export interface DiagnosticResponseMap {
  performance_readiness: number | null; // 1-5 self-rating or null if skipped
  study_discipline: number | null;
  consistency: number | null;
  time_management: number | null;
  exam_preparation: number | null;
  academic_confidence: number | null;
  goal_alignment: number | null;
}

export interface AcademicDiagnostic {
  id: string;
  userId: string;
  instrumentVersion: string;
  responses: DiagnosticResponseMap;
  learningPreference: 'visual' | 'reading' | 'practice' | 'discussion' | 'mixed';
  selfReportedStrengths: string[];
  selfReportedChallenges: string[];
  priorityGoalSummary: string;
  evidenceCoveragePct: number; // answered domains / total domains * 100 (coverage, not performance)
  scoreStatus: 'NO_APPROVED_DIAGNOSTIC_SCORE';
  createdAt?: Timestamp | Date;
}

// --- Modules 08 & 09: LIVE Chat/Q&A/Polls & Study Pod Discussions/Calendars ---

export type LiveMessageKind = 'chat' | 'question';

export interface LiveSessionMessage {
  id: string;
  cohortId: string;
  sessionId: string;
  userId: string;
  authorName: string;
  kind: LiveMessageKind;
  body: string;
  answerText?: string;
  answeredBy?: string;
  answeredByName?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface LivePoll {
  id: string;
  cohortId: string;
  sessionId: string;
  question: string;
  options: string[];
  status: 'open' | 'closed';
  createdBy: string;
  createdByName: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface LivePollVote {
  id: string;
  cohortId: string;
  sessionId: string;
  pollId: string;
  userId: string;
  optionIndex: number;
  createdAt?: Timestamp | Date;
}

export interface PodDiscussionPost {
  id: string;
  cohortId: string;
  podId: string;
  userId: string;
  authorName: string;
  topic: string;
  body: string;
  isPinned: boolean;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface PodCalendarEvent {
  id: string;
  cohortId: string;
  podId: string;
  title: string;
  scheduledAt: string; // YYYY-MM-DDTHH:mm
  durationMinutes: number;
  meetingUrl?: string;
  notes?: string;
  createdBy: string;
  createdByName: string;
  createdAt?: Timestamp | Date;
}

// --- Module 13: Profile-Aware Opportunity Matching ---

export type OpportunityMatchTier = 'strong_fit' | 'potential_fit' | 'general_listing';

export interface OpportunityMatchResult {
  opportunity: Opportunity;
  tier: OpportunityMatchTier;
  matchReasons: string[];
  unmatchedNotes: string[];
}

// --- Module 18: Alumni Networking & Events Hub ---

export interface AlumniProfile {
  userId: string;
  displayName: string;
  programmeTitle: string;
  graduationCohortName: string;
  department: string;
  headline: string;
  interests: string[];
  availableForMentoring: boolean;
  optInPublic: boolean;
  updatedAt?: Timestamp | Date;
}

export type AlumniEventType = 'networking' | 'leadership' | 'career' | 'workshop' | 'reunion';

export interface AlumniEvent {
  id: string;
  title: string;
  eventType: AlumniEventType;
  scheduledAt: string;
  durationMinutes: number;
  locationOrRemote: string;
  registrationUrl?: string;
  description: string;
  status: 'draft' | 'published' | 'archived';
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

// --- Module 20: Platform Ops Telemetry ---

export interface OpsTelemetrySnapshot {
  ok: boolean;
  uptimeSeconds: number;
  nodeVersion: string;
  memoryRssMb: number;
  memoryHeapUsedMb: number;
  rateLimiterBackend: 'redis_distributed' | 'in_memory';
  tallyWebhookConfigured: boolean;
  geminiConfigured: boolean;
  totalRequests: number;
  errorResponses: number;
  aiCoachCalls: number;
  rateLimitHits: number;
  webhookEventsReceived: number;
  recentWebhooks: Array<{
    id: string;
    formName: string;
    eventType: string;
    legacyRiskBand: string;
    receivedAt: string;
  }>;
  timestamp: string;
}

// --- Coordinated Tally, WhatsApp & Email Communications ---

export type TallyFormCategory =
  | 'registration_student'
  | 'registration_coach'
  | 'onboarding'
  | 'weekly_checkin'
  | 'student_feedback'
  | 'coach_feedback'
  | 'programme_evaluation'
  | 'intervention_followup'
  | 'custom_approved'
  | 'unknown';

export const TALLY_FORM_CATEGORY_LABELS: Record<TallyFormCategory, string> = {
  registration_student: 'Student Registration',
  registration_coach: 'Academic Coach Application',
  onboarding: 'Student Onboarding',
  weekly_checkin: 'Weekly Check-In',
  student_feedback: 'Student Feedback',
  coach_feedback: 'Academic Coach Feedback',
  programme_evaluation: 'Programme Evaluation',
  intervention_followup: 'Intervention Follow-Up',
  custom_approved: 'Approved Academic Form',
  unknown: 'Unmapped Form',
};

export type CommsChannel = 'email' | 'whatsapp';

export type CommsDeliveryStatus =
  | 'sent'
  | 'failed'
  | 'unavailable'
  | 'skipped_opted_out'
  | 'duplicate_blocked';

export const COMMS_DELIVERY_STATUS_LABELS: Record<CommsDeliveryStatus, string> = {
  sent: 'Sent',
  failed: 'Failed',
  unavailable: 'Provider unavailable',
  skipped_opted_out: 'Opted out',
  duplicate_blocked: 'Duplicate blocked',
};

export interface CommsIntegrationStatus {
  tallyWebhookConfigured: boolean;
  tallyWeeklyFormUrl: string;
  emailConfigured: boolean;
  emailProvider: 'none';
  whatsappConfigured: boolean;
  whatsappProvider: 'twilio' | 'none';
  missingEmailEnvVars: string[];
  missingWhatsappEnvVars: string[];
}

export interface TallyWeeklyCheckInData {
  studyHours?: number;
  lecturesAttended?: number;
  totalLectures?: number;
  assignmentsOnTime?: string;
  revisionFrequency?: string;
  sleepHours?: number;
  stressLevel?: number;
  energyLevel?: number;
  biggestChallenges?: string;
  mood?: string;
  productivity?: number;
  onTrackWithGoals?: boolean;
  needsHelp?: boolean;
}

export interface TallySubmissionSummary {
  submissionId: string;
  eventId: string;
  eventType: string;
  formId?: string;
  formName: string;
  category: TallyFormCategory;
  cohortId?: string;
  weekId?: string;
  studentId?: string;
  studentLabel?: string;
  processingStatus: 'processed' | 'ignored_unknown_form' | 'validation_failed';
  statusNote?: string;
  legacySelfReportScore: number | null;
  legacyRiskBand: 'SAFE' | 'WARNING' | 'DANGER' | 'NOT_MEASURED';
  requiresAttention: boolean;
  attentionReasons: string[];
  preservesExistingBaseline?: boolean;
  requiresVerificationOrApproval?: boolean;
  weeklyData?: TallyWeeklyCheckInData;
  receivedAt: string;
}

export interface CoachAlertRecord {
  id: string;
  submissionId: string;
  cohortId: string;
  studentId?: string;
  studentLabel: string;
  severity: 'info' | 'warning' | 'urgent';
  reasons: string[];
  summary: string;
  deepLinkPath: string;
  status: 'open' | 'acknowledged';
  acknowledgedBy?: string;
  acknowledgedAt?: string;
  createdAt: string;
}

export interface CommsDeliveryLog {
  id: string;
  dedupKey: string;
  eventKind:
    | 'weekly_checkin_invite'
    | 'coach_alert'
    | 'registration_confirmation'
    | 'onboarding_reminder'
    | 'assessment_reminder'
    | 'live_class_reminder'
    | 'announcement'
    | 'missed_checkin_reminder'
    | 'coach_followup'
    | 'intervention_reminder';
  cohortId: string;
  weekId?: string;
  recipientUserId: string;
  recipientLabel: string;
  channel: CommsChannel;
  provider: string;
  status: CommsDeliveryStatus;
  errorReason?: string;
  providerMessageId?: string;
  attemptCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface StudentCommsPreference {
  userId: string;
  cohortId: string;
  hasEmail: boolean;
  hasPhoneNumber: boolean;
  emailEnabled: boolean;
  whatsappEnabled: boolean;
  updatedAt: string;
}

// --- Super Admin Role & Platform Control Centre (Stage 1) ---

export type AdminPermission =
  | 'programmes.manage'
  | 'cohorts.manage'
  | 'assessments.manage'
  | 'live_pods.manage'
  | 'intelligence.manage'
  | 'ecosystem.manage'
  | 'metrics.manage'
  | 'ops.view'
  | 'audit.view'
  | 'users.manage';

export type AdminAccountStatus = 'active' | 'suspended' | 'revoked';

export type AdminRoleValue =
  | typeof Role.SUPER_ADMIN
  | typeof Role.PROGRAMME_ADMIN
  | typeof Role.CONTENT_EDITOR;

export interface AdminRecord {
  uid: string;
  email: string;
  role: AdminRoleValue;
  status?: AdminAccountStatus;
  permissionGroupIds?: string[];
  permissions?: AdminPermission[];
  notes?: string;
  grantedBy: string;
  updatedBy?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface PermissionGroup {
  id: string;
  name: string;
  description: string;
  permissions: AdminPermission[];
  isSystemDefault: boolean;
  updatedBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface AdminInvite {
  id: string;
  email: string;
  role: typeof Role.PROGRAMME_ADMIN | typeof Role.CONTENT_EDITOR;
  permissionGroupIds: string[];
  permissions: AdminPermission[];
  status: 'pending' | 'claimed' | 'revoked';
  notes?: string;
  invitedBy: string;
  claimedBy?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface SystemConfig {
  id: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  allowPublicSignup: boolean;
  requireVerifiedEmail: boolean;
  notifications: {
    inAppEnabled: boolean;
    emailVerificationNote: string;
    externalSmsDeferred: boolean;
    externalWhatsappDeferred: boolean;
  };
  updatedBy: string;
  updatedAt?: Timestamp | Date;
}

export interface PlatformGovernanceMeta {
  id: string;
  activeSuperAdminCount: number;
  lastBackupExportAt?: string;
  lastBackupChecksum?: string;
  updatedBy: string;
  updatedAt?: Timestamp | Date;
}

export const CANDIDATE_METRICS: Array<Omit<MetricDefinition, 'id' | 'updatedBy' | 'createdAt' | 'updatedAt'>> = [
  { code: 'academic_performance', name: 'Academic Performance', category: 'Core Index', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not yet available', ownerRole: 'Academic Lead', formulaSummary: 'Awaiting product-owner approved formula and grading scale configuration.' },
  { code: 'competency_mastery', name: 'Competency Mastery', category: 'Mastery', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not assessed', ownerRole: 'Assessor Lead', formulaSummary: 'Populated solely from rubric-verified assessments. Never derived from content completion.' },
  { code: 'consistency', name: 'Consistency', category: 'Behavioural', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not enough data yet', ownerRole: 'Intelligence Team', formulaSummary: 'Awaiting validated time-window and session cadence formula.' },
  { code: 'study_discipline', name: 'Study Discipline', category: 'Behavioural', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not enough data yet', ownerRole: 'Intelligence Team', formulaSummary: 'Awaiting approved study plan, session & task formula.' },
  { code: 'exam_readiness', name: 'Examination Readiness', category: 'Readiness', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not yet available', ownerRole: 'Academic Lead', formulaSummary: 'Awaiting approved formula and assessment inputs.' },
  { code: 'burnout_risk', name: 'Burnout Risk', category: 'Risk Signal', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Insufficient information', ownerRole: 'Student Support', formulaSummary: 'Do not infer risk from missing data; awaiting validated thresholds.' },
  { code: 'academic_risk', name: 'Academic Risk', category: 'Risk Signal', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not measured', ownerRole: 'Intelligence Team', formulaSummary: 'Points-based operational risk rules capped at 100. Missing evidence is never treated as safe.' },
  { code: 'priority_score', name: 'Priority Score', category: 'Decision Support', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'No priority evidence', ownerRole: 'Intelligence Team', formulaSummary: 'Independent academic urgency score (performance gap, mastery gap, declining trend). Never adds risk points.' },
  { code: 'course_readiness', name: 'Course Readiness', category: 'Readiness', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not yet available', ownerRole: 'Academic Lead', formulaSummary: 'Evidence-weighted course readiness presentation metric with proportional missing-weight redistribution.' },
  { code: 'transformation_score', name: 'Transformation Score', category: 'Core Index', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not yet available', ownerRole: 'Academic Lead', formulaSummary: 'Awaiting approved baseline and growth weighting rules.' },
  { code: 'first_class_probability', name: 'First Class Probability', category: 'Projection', status: MetricStatus.NOT_CONFIGURED, missingDataLabel: 'Not yet available', ownerRole: 'Institutional Analytics', formulaSummary: 'Requires documented institutional grading scales, course credits, and validated methodology.' },
];

// --- Study Pods (Cross-Cohort Peer Communities) & Academic Leaderboards ---

export type CommunityPodStatus = 'active' | 'full' | 'archived';
export type CommunityPodVisibility = 'discoverable' | 'invite_only';
export type CommunityPodFormationSource = 'auto_matched' | 'admin_created' | 'student_requested';
export type CommunityPodRole = 'member' | 'leader';
export type CommunityPodMembershipStatus =
  | 'suggested'
  | 'active'
  | 'declined'
  | 'left'
  | 'reassignment_requested';

export type PodActivityKind =
  | 'discussion'
  | 'goal'
  | 'challenge'
  | 'session'
  | 'resource'
  | 'announcement'
  | 'progress_checkin';

export const POD_ACTIVITY_KIND_LABELS: Record<PodActivityKind, string> = {
  discussion: 'Group discussion',
  goal: 'Study goal',
  challenge: 'Shared challenge',
  session: 'Study session',
  resource: 'Shared resource',
  announcement: 'Announcement',
  progress_checkin: 'Progress check-in',
};

export type PodReportReason =
  | 'harassment'
  | 'spam'
  | 'academic_dishonesty'
  | 'privacy_violation'
  | 'off_topic'
  | 'other';

export const POD_REPORT_REASON_LABELS: Record<PodReportReason, string> = {
  harassment: 'Harassment or disrespect',
  spam: 'Spam or self-promotion',
  academic_dishonesty: 'Academic dishonesty / cheating',
  privacy_violation: 'Sharing private information',
  off_topic: 'Off-topic or disruptive',
  other: 'Other concern',
};

export type PodReportStatus = 'open' | 'reviewed' | 'resolved' | 'dismissed';

export type LeaderboardScope = 'pod' | 'cohort' | 'department';
export type LeaderboardDisplayMode = 'named' | 'anonymous';

export interface CommunityMatchingWeights {
  institution: number;
  faculty: number;
  department: number;
  courseOfStudy: number;
  academicLevel: number;
  academicInterests: number;
}

export interface LeaderboardWeights {
  competencyAchievements: number;
  masteryProgression: number;
  consistentParticipation: number;
  completedActivities: number;
  academicImprovement: number;
  collaborativeContributions: number;
}

export interface CommunityConfig {
  id: string;
  defaultPodMinSize: number;
  defaultPodMaxCapacity: number;
  allowCrossCohortPods: boolean;
  requireSameInstitution: boolean;
  matchingWeights: CommunityMatchingWeights;
  leaderboardWeights: LeaderboardWeights;
  maxDailyActivityCount: number;
  maxWeeklyCollaborativeCount: number;
  formulaVersion: string;
  updatedBy: string;
  updatedAt?: Timestamp | Date;
}

/**
 * Non-PII, opt-in community profile used solely for cross-cohort Study Pod matching.
 * Never stores email, phone, CGPA, risk scores, coaching notes, wellbeing, or raw scores.
 */
export interface CommunityProfile {
  userId: string;
  displayName: string;
  institution: string;
  faculty: string;
  department: string;
  courseOfStudy: string;
  academicLevel: string;
  academicInterests: string[];
  originCohortId?: string;
  studyPodOptIn: boolean;
  leaderboardOptIn: boolean;
  leaderboardDisplayMode: LeaderboardDisplayMode;
  podNotificationsEnabled: boolean;
  challengeNotificationsEnabled: boolean;
  leaderboardNotificationsEnabled: boolean;
  updatedAt?: Timestamp | Date;
}

export interface CommunityPod {
  id: string;
  name: string;
  description: string;
  status: CommunityPodStatus;
  visibility: CommunityPodVisibility;
  institution: string;
  faculty: string;
  department: string;
  courseOfStudy: string;
  academicLevel: string;
  academicInterests: string[];
  groupKey: string;
  minSize: number;
  maxCapacity: number;
  activeMemberCount: number;
  leaderUserId: string;
  leaderDisplayName: string;
  meetingSchedule?: string;
  formationSource: CommunityPodFormationSource;
  createdBy: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface CommunityPodMembership {
  podId: string;
  userId: string;
  displayName: string;
  originCohortId?: string;
  roleInPod: CommunityPodRole;
  status: CommunityPodMembershipStatus;
  matchScore: number;
  matchReasons: string[];
  reassignmentNote?: string;
  joinedAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface CommunityPodIndex {
  podId: string;
  podName: string;
  roleInPod: CommunityPodRole;
  status: CommunityPodMembershipStatus;
  matchScore: number;
  matchReasons: string[];
  updatedAt?: Timestamp | Date;
}

export interface PodActivity {
  id: string;
  podId: string;
  kind: PodActivityKind;
  userId: string;
  authorName: string;
  title: string;
  body: string;
  resourceUrl?: string;
  scheduledAt?: string;
  durationMinutes?: number;
  targetCount?: number;
  isPinned: boolean;
  isModeratedHidden: boolean;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface PodChallengeCompletion {
  id: string;
  podId: string;
  activityId: string;
  userId: string;
  displayName: string;
  note?: string;
  createdAt?: Timestamp | Date;
}

export interface PodModerationReport {
  id: string;
  podId: string;
  targetActivityId: string;
  targetUserId?: string;
  reportedBy: string;
  reporterName: string;
  reason: PodReportReason;
  details: string;
  status: PodReportStatus;
  resolvedBy?: string;
  resolutionNote?: string;
  createdAt?: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export interface LeaderboardScoreBreakdown {
  competencyAchievements: number;
  masteryProgression: number;
  consistentParticipation: number;
  completedActivities: number;
  academicImprovement: number;
  collaborativeContributions: number;
}

/**
 * Non-PII, opt-in Academic Leaderboard entry.
 * Excludes confidential risk scores, private coaching notes, wellbeing reports, and raw assessment scores.
 */
export interface LeaderboardEntry {
  userId: string;
  displayLabel: string;
  displayMode: LeaderboardDisplayMode;
  optedIn: boolean;
  podIds: string[];
  cohortId: string;
  institution: string;
  faculty: string;
  department: string;
  courseOfStudy: string;
  scoreBreakdown: LeaderboardScoreBreakdown;
  totalPoints: number;
  formulaVersion: string;
  updatedAt?: Timestamp | Date;
}

