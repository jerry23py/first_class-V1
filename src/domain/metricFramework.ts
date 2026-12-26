import {
  MetricStatus,
  type MeasurementStatus,
  type MetricApprovalStatus,
  type MetricComponentWeight,
  type MetricDefinition,
  type MetricThresholdBand,
  type MetricValidationStatus,
} from '../types/domain.ts';

/**
 * FIRST CLASS — Official Metric Formulas, Weights and Scoring Framework v1.0
 *
 * Single authoritative source of truth for:
 * - Versioned metric catalog (`OFFICIAL_METRIC_FRAMEWORK_V1`)
 * - Shared proportional-redistribution utility (`weightedScoreWithRedistribution`)
 * - Pure, explainable, independently testable evaluators for all 11 official metrics
 *
 * Governance invariants:
 * - Never treat missing data as zero.
 * - Always disclose available evidence weight / coverage.
 * - Never award mastery from video views, attendance, or a single quiz attempt by default.
 * - Never infer burnout risk from grades or study duration alone.
 * - Never add risk points inside Priority Score.
 * - Never invent arbitrary weights for FIRST CLASS Probability (kept in Research / Pending Approval).
 */

export const METRIC_FRAMEWORK_VERSION = 'v1.0.0';

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// --- Shared Weighted Component Utility (Proportional Redistribution, NO Zero-Filling) ---

export interface WeightedComponentInput {
  key: string;
  label: string;
  weightPct: number;
  /** Valid normalized score in [0, 100], or null/undefined when missing. */
  value: number | null | undefined;
}

export interface WeightedRedistributionResult {
  status: MeasurementStatus;
  score: number | null;
  availableWeightPct: number;
  totalWeightPct: number;
  evidenceCoveragePct: number;
  usedComponents: Array<{ key: string; label: string; originalWeightPct: number; effectiveWeightPct: number; value: number }>;
  missingComponents: Array<{ key: string; label: string; originalWeightPct: number }>;
  explanation: string;
}

export function weightedScoreWithRedistribution(
  components: WeightedComponentInput[],
  options?: {
    minCoveragePct?: number;
    minAvailableComponents?: number;
    noDataStatus?: MeasurementStatus;
  },
): WeightedRedistributionResult {
  const totalWeightPct = round1(components.reduce((acc, c) => acc + c.weightPct, 0));
  const valid = components.filter(
    (c): c is WeightedComponentInput & { value: number } =>
      typeof c.value === 'number' && Number.isFinite(c.value),
  );
  const missing = components
    .filter((c) => !(typeof c.value === 'number' && Number.isFinite(c.value)))
    .map((c) => ({ key: c.key, label: c.label, originalWeightPct: c.weightPct }));

  const availableWeightPct = round1(valid.reduce((acc, c) => acc + c.weightPct, 0));
  const evidenceCoveragePct =
    totalWeightPct > 0 ? round1((availableWeightPct / totalWeightPct) * 100) : 0;

  const minCoveragePct = options?.minCoveragePct ?? 0;
  const minAvailableComponents = options?.minAvailableComponents ?? 1;
  const noDataStatus = options?.noDataStatus ?? 'NOT_MEASURED';

  if (valid.length === 0) {
    return {
      status: noDataStatus,
      score: null,
      availableWeightPct: 0,
      totalWeightPct,
      evidenceCoveragePct: 0,
      usedComponents: [],
      missingComponents: missing,
      explanation: 'No valid evidence components available. Missing data is not treated as zero.',
    };
  }

  if (valid.length < minAvailableComponents || evidenceCoveragePct < minCoveragePct) {
    return {
      status: 'INSUFFICIENT_EVIDENCE',
      score: null,
      availableWeightPct,
      totalWeightPct,
      evidenceCoveragePct,
      usedComponents: valid.map((c) => ({
        key: c.key,
        label: c.label,
        originalWeightPct: c.weightPct,
        effectiveWeightPct: 0,
        value: round1(clamp(c.value, 0, 100)),
      })),
      missingComponents: missing,
      explanation: `Insufficient evidence (${evidenceCoveragePct}% weight coverage across ${valid.length} component(s); minimum required is ${minCoveragePct}% and ${minAvailableComponents} component(s)).`,
    };
  }

  const usedComponents = valid.map((c) => {
    const clampedValue = round1(clamp(c.value, 0, 100));
    const effectiveWeightPct = round1((c.weightPct / availableWeightPct) * 100);
    return {
      key: c.key,
      label: c.label,
      originalWeightPct: c.weightPct,
      effectiveWeightPct,
      value: clampedValue,
    };
  });

  const rawWeighted =
    valid.reduce((acc, c) => acc + clamp(c.value, 0, 100) * c.weightPct, 0) / availableWeightPct;
  const score = round1(clamp(rawWeighted, 0, 100));
  const status: MeasurementStatus =
    availableWeightPct >= totalWeightPct && missing.length === 0 ? 'MEASURED' : 'PARTIAL_EVIDENCE';

  const redistributedNote =
    missing.length > 0
      ? ` Proportionally redistributed across ${evidenceCoveragePct}% available evidence weight (missing: ${missing.map((m) => m.label).join(', ')}).`
      : ' Full evidence coverage (100%).';

  return {
    status,
    score,
    availableWeightPct,
    totalWeightPct,
    evidenceCoveragePct,
    usedComponents,
    missingComponents: missing,
    explanation: `Weighted score: ${score}/100.${redistributedNote}`,
  };
}

// --- Shared Result Envelope ---

export interface MetricV1Evaluation<TBand extends string = string> {
  metricCode: string;
  metricVersion: string;
  status: MeasurementStatus;
  score: number | null;
  band: TBand;
  evidenceCoveragePct: number;
  availableWeightPct: number;
  usedComponents: WeightedRedistributionResult['usedComponents'];
  missingComponents: WeightedRedistributionResult['missingComponents'];
  approvalStatus: MetricApprovalStatus;
  validationStatus: MetricValidationStatus;
  explanation: string;
  disclosures: string[];
}

// --- 1. Academic Performance ---

export type AcademicPerformanceBand =
  | 'Excellent'
  | 'Good'
  | 'Fair'
  | 'Weak'
  | 'Poor'
  | 'Not Measured';

export function classifyAcademicPerformanceBand(score: number | null): AcademicPerformanceBand {
  if (score === null || !Number.isFinite(score)) return 'Not Measured';
  if (score >= 85) return 'Excellent';
  if (score >= 70) return 'Good';
  if (score >= 60) return 'Fair';
  if (score >= 50) return 'Weak';
  return 'Poor';
}

export interface AcademicPerformanceV1Result extends MetricV1Evaluation<AcademicPerformanceBand> {
  basis: 'official_outcome' | 'weighted_components' | 'fallback_latest_exam' | 'fallback_average_test' | 'none';
}

export function computeAcademicPerformanceV1(params: {
  officialOutcomePct?: number | null;
  examinationsPct?: number | null;
  testsAndQuizzesPct?: number | null;
  gradedAssignmentsPct?: number | null;
  fallbackLatestExamPct?: number | null;
  fallbackAverageTestPct?: number | null;
}): AcademicPerformanceV1Result {
  const disclosures: string[] = [];

  if (typeof params.officialOutcomePct === 'number' && Number.isFinite(params.officialOutcomePct)) {
    const score = round1(clamp(params.officialOutcomePct, 0, 100));
    return {
      metricCode: 'academic_performance',
      metricVersion: METRIC_FRAMEWORK_VERSION,
      status: 'MEASURED',
      score,
      band: classifyAcademicPerformanceBand(score),
      evidenceCoveragePct: 100,
      availableWeightPct: 100,
      usedComponents: [
        { key: 'official_outcome', label: 'Official academic outcome', originalWeightPct: 100, effectiveWeightPct: 100, value: score },
      ],
      missingComponents: [],
      approvalStatus: 'proposed_v1',
      validationStatus: 'provisional_pending_validation',
      basis: 'official_outcome',
      explanation: `Official academic outcome recorded (${score}% → ${classifyAcademicPerformanceBand(score)}).`,
      disclosures,
    };
  }

  const hasComponentBreakdown =
    (typeof params.examinationsPct === 'number' && Number.isFinite(params.examinationsPct)) ||
    (typeof params.testsAndQuizzesPct === 'number' && Number.isFinite(params.testsAndQuizzesPct)) ||
    (typeof params.gradedAssignmentsPct === 'number' && Number.isFinite(params.gradedAssignmentsPct));

  if (hasComponentBreakdown) {
    const res = weightedScoreWithRedistribution([
      { key: 'examinations', label: 'Examinations', weightPct: 50, value: params.examinationsPct },
      { key: 'tests_and_quizzes', label: 'Tests and quizzes', weightPct: 30, value: params.testsAndQuizzesPct },
      { key: 'graded_assignments', label: 'Graded assignments', weightPct: 20, value: params.gradedAssignmentsPct },
    ]);
    if (res.missingComponents.length > 0) {
      disclosures.push(`Evidence coverage is ${res.evidenceCoveragePct}% (missing weights redistributed proportionally).`);
    }
    return {
      metricCode: 'academic_performance',
      metricVersion: METRIC_FRAMEWORK_VERSION,
      status: res.status,
      score: res.score,
      band: classifyAcademicPerformanceBand(res.score),
      evidenceCoveragePct: res.evidenceCoveragePct,
      availableWeightPct: res.availableWeightPct,
      usedComponents: res.usedComponents,
      missingComponents: res.missingComponents,
      approvalStatus: 'proposed_v1',
      validationStatus: 'provisional_pending_validation',
      basis: 'weighted_components',
      explanation: res.explanation,
      disclosures,
    };
  }

  // Preserved legacy course-score fallback methodology: (1) latest exam %, (2) average test %, (3) null
  if (typeof params.fallbackLatestExamPct === 'number' && Number.isFinite(params.fallbackLatestExamPct)) {
    const score = round1(clamp(params.fallbackLatestExamPct, 0, 100));
    disclosures.push('Component breakdown unavailable; using preserved fallback (latest examination percentage).');
    return {
      metricCode: 'academic_performance',
      metricVersion: METRIC_FRAMEWORK_VERSION,
      status: 'PARTIAL_EVIDENCE',
      score,
      band: classifyAcademicPerformanceBand(score),
      evidenceCoveragePct: 50,
      availableWeightPct: 50,
      usedComponents: [
        { key: 'fallback_latest_exam', label: 'Latest examination (fallback)', originalWeightPct: 50, effectiveWeightPct: 100, value: score },
      ],
      missingComponents: [
        { key: 'tests_and_quizzes', label: 'Tests and quizzes', originalWeightPct: 30 },
        { key: 'graded_assignments', label: 'Graded assignments', originalWeightPct: 20 },
      ],
      approvalStatus: 'proposed_v1',
      validationStatus: 'provisional_pending_validation',
      basis: 'fallback_latest_exam',
      explanation: `Fallback to latest examination score (${score}% → ${classifyAcademicPerformanceBand(score)}).`,
      disclosures,
    };
  }

  if (typeof params.fallbackAverageTestPct === 'number' && Number.isFinite(params.fallbackAverageTestPct)) {
    const score = round1(clamp(params.fallbackAverageTestPct, 0, 100));
    disclosures.push('Component breakdown and exam scores unavailable; using preserved fallback (average test percentage).');
    return {
      metricCode: 'academic_performance',
      metricVersion: METRIC_FRAMEWORK_VERSION,
      status: 'PARTIAL_EVIDENCE',
      score,
      band: classifyAcademicPerformanceBand(score),
      evidenceCoveragePct: 30,
      availableWeightPct: 30,
      usedComponents: [
        { key: 'fallback_average_test', label: 'Average test score (fallback)', originalWeightPct: 30, effectiveWeightPct: 100, value: score },
      ],
      missingComponents: [
        { key: 'examinations', label: 'Examinations', originalWeightPct: 50 },
        { key: 'graded_assignments', label: 'Graded assignments', originalWeightPct: 20 },
      ],
      approvalStatus: 'proposed_v1',
      validationStatus: 'provisional_pending_validation',
      basis: 'fallback_average_test',
      explanation: `Fallback to average test score (${score}% → ${classifyAcademicPerformanceBand(score)}).`,
      disclosures,
    };
  }

  return {
    metricCode: 'academic_performance',
    metricVersion: METRIC_FRAMEWORK_VERSION,
    status: 'NOT_MEASURED',
    score: null,
    band: 'Not Measured',
    evidenceCoveragePct: 0,
    availableWeightPct: 0,
    usedComponents: [],
    missingComponents: [
      { key: 'examinations', label: 'Examinations', originalWeightPct: 50 },
      { key: 'tests_and_quizzes', label: 'Tests and quizzes', originalWeightPct: 30 },
      { key: 'graded_assignments', label: 'Graded assignments', originalWeightPct: 20 },
    ],
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    basis: 'none',
    explanation: 'No official outcomes, examinations, tests, or graded assignments recorded yet.',
    disclosures: ['Missing academic evidence is never converted to zero.'],
  };
}

// --- 2. Competency Mastery ---

export type CompetencyMasteryBand =
  | 'Not assessed'
  | 'Not yet demonstrated'
  | 'Developing'
  | 'Demonstrated';

export interface CompetencyMasteryV1Result extends MetricV1Evaluation<CompetencyMasteryBand> {
  masteryGateBlockedReasons: string[];
}

export function computeCompetencyMasteryV1(params: {
  assessmentPerformancePct?: number | null;
  repeatedDemonstrationsPct?: number | null;
  practicalApplicationPct?: number | null;
  recencyRetentionPct?: number | null;
  /** Number of distinct valid demonstrations/assessments recorded (single quiz cannot grant Demonstrated by default). */
  validDemonstrationCount?: number;
  /** True when the only evidence present is a single quiz attempt. */
  isSingleQuizAttemptOnly?: boolean;
  /** Override flag if configuration explicitly allows single-attempt mastery. */
  allowSingleQuizMastery?: boolean;
  /** Set false if any critical rubric criterion failed. */
  criticalCriteriaMet?: boolean;
  /** Set false when a mandatory practical demonstration is required but incomplete/unpassed. */
  mandatoryPracticalMet?: boolean;
  /** Ignored intentionally: engagement evidence never grants mastery. */
  videoCompletionPctIgnored?: number;
  attendancePctIgnored?: number;
}): CompetencyMasteryV1Result {
  const disclosures = [
    'Video completion and attendance are engagement evidence only and are excluded from Competency Mastery.',
  ];
  const masteryGateBlockedReasons: string[] = [];

  const res = weightedScoreWithRedistribution([
    { key: 'assessment_performance', label: 'Assessment performance', weightPct: 40, value: params.assessmentPerformancePct },
    { key: 'repeated_demonstrations', label: 'Repeated successful demonstrations', weightPct: 25, value: params.repeatedDemonstrationsPct },
    { key: 'practical_application', label: 'Practical application', weightPct: 20, value: params.practicalApplicationPct },
    { key: 'recency_retention', label: 'Recency and retention of evidence', weightPct: 15, value: params.recencyRetentionPct },
  ]);

  if (res.score === null) {
    return {
      metricCode: 'competency_mastery',
      metricVersion: METRIC_FRAMEWORK_VERSION,
      status: 'NOT_MEASURED',
      score: null,
      band: 'Not assessed',
      evidenceCoveragePct: 0,
      availableWeightPct: 0,
      usedComponents: [],
      missingComponents: res.missingComponents,
      approvalStatus: 'proposed_v1',
      validationStatus: 'provisional_pending_validation',
      masteryGateBlockedReasons,
      explanation: 'No valid competency mastery evidence recorded yet.',
      disclosures,
    };
  }

  let band: CompetencyMasteryBand;
  if (res.score < 50) {
    band = 'Not yet demonstrated';
  } else if (res.score < 75) {
    band = 'Developing';
  } else {
    // Score >= 75: enforce configured mastery conditions
    const isSingleOnly =
      params.isSingleQuizAttemptOnly === true ||
      (params.validDemonstrationCount !== undefined && params.validDemonstrationCount < 2);

    if (isSingleOnly && !params.allowSingleQuizMastery) {
      masteryGateBlockedReasons.push(
        'Mastery cannot be established from a single quiz attempt by default; additional demonstration required.',
      );
    }
    if (params.criticalCriteriaMet === false) {
      masteryGateBlockedReasons.push('One or more critical rubric criteria are not yet met.');
    }
    if (params.mandatoryPracticalMet === false) {
      masteryGateBlockedReasons.push('Mandatory practical demonstration is incomplete or not yet passed.');
    }

    band = masteryGateBlockedReasons.length > 0 ? 'Developing' : 'Demonstrated';
  }

  if (masteryGateBlockedReasons.length > 0) {
    disclosures.push(...masteryGateBlockedReasons);
  }

  return {
    metricCode: 'competency_mastery',
    metricVersion: METRIC_FRAMEWORK_VERSION,
    status: res.status,
    score: res.score,
    band,
    evidenceCoveragePct: res.evidenceCoveragePct,
    availableWeightPct: res.availableWeightPct,
    usedComponents: res.usedComponents,
    missingComponents: res.missingComponents,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    masteryGateBlockedReasons,
    explanation:
      masteryGateBlockedReasons.length > 0
        ? `Composite score ${res.score}/100 held at Developing: ${masteryGateBlockedReasons.join(' ')}`
        : `${res.explanation} State: ${band}.`,
    disclosures,
  };
}

// --- 3. Consistency ---

export type ConsistencyV1Band = 'Strong' | 'Steady' | 'Needs Attention' | 'No Activity' | 'Insufficient Evidence';

export function computeConsistencyV1(params: {
  distinctStudyDaysInWeek: number | null;
  plannedSessionsCount?: number | null;
  completedPlannedSessionsCount?: number | null;
  studyPlanAdherencePct?: number | null;
  currentStreakDays?: number | null;
  hasAnyRecordedActivity: boolean;
  measurementPeriod?: string;
}): MetricV1Evaluation<ConsistencyV1Band> & { measurementPeriod: string } {
  const measurementPeriod = params.measurementPeriod ?? 'Rolling 7 days';
  const disclosures = [`Measurement period: ${measurementPeriod}.`];

  if (!params.hasAnyRecordedActivity) {
    const isMissingEvidence = params.distinctStudyDaysInWeek === null;
    return {
      metricCode: 'consistency',
      metricVersion: METRIC_FRAMEWORK_VERSION,
      status: isMissingEvidence ? 'INSUFFICIENT_EVIDENCE' : 'NO_ACTIVITY',
      score: null,
      band: isMissingEvidence ? 'Insufficient Evidence' : 'No Activity',
      evidenceCoveragePct: 0,
      availableWeightPct: 0,
      usedComponents: [],
      missingComponents: [
        { key: 'distinct_days', label: 'Distinct completed study days per week', originalWeightPct: 40 },
        { key: 'planned_vs_completed', label: 'Planned vs completed study sessions', originalWeightPct: 30 },
        { key: 'plan_adherence', label: 'Weekly study-plan adherence', originalWeightPct: 20 },
        { key: 'study_streak', label: 'Study streak', originalWeightPct: 10 },
      ],
      approvalStatus: 'proposed_v1',
      validationStatus: 'provisional_pending_validation',
      measurementPeriod,
      explanation: isMissingEvidence
        ? 'Insufficient evidence to measure consistency (no tracking source available).'
        : 'No completed study sessions recorded in this period (distinct from missing evidence).',
      disclosures,
    };
  }

  const distinctDaysScore =
    params.distinctStudyDaysInWeek !== null && Number.isFinite(params.distinctStudyDaysInWeek)
      ? round1(Math.min((Math.max(0, params.distinctStudyDaysInWeek) / 5) * 100, 100))
      : null;

  const plannedVsCompletedScore =
    typeof params.plannedSessionsCount === 'number' &&
    params.plannedSessionsCount > 0 &&
    typeof params.completedPlannedSessionsCount === 'number'
      ? round1(clamp((params.completedPlannedSessionsCount / params.plannedSessionsCount) * 100, 0, 100))
      : null;

  const streakScore =
    typeof params.currentStreakDays === 'number' && Number.isFinite(params.currentStreakDays)
      ? round1(Math.min(Math.max(0, params.currentStreakDays) * 10, 100))
      : null;

  const res = weightedScoreWithRedistribution([
    { key: 'distinct_days', label: 'Distinct completed study days per week', weightPct: 40, value: distinctDaysScore },
    { key: 'planned_vs_completed', label: 'Planned vs completed study sessions', weightPct: 30, value: plannedVsCompletedScore },
    { key: 'plan_adherence', label: 'Weekly study-plan adherence', weightPct: 20, value: params.studyPlanAdherencePct },
    { key: 'study_streak', label: 'Study streak', weightPct: 10, value: streakScore },
  ]);

  let band: ConsistencyV1Band = 'Insufficient Evidence';
  if (res.score !== null) {
    band = res.score >= 80 ? 'Strong' : res.score >= 60 ? 'Steady' : 'Needs Attention';
  }

  return {
    metricCode: 'consistency',
    metricVersion: METRIC_FRAMEWORK_VERSION,
    status: res.status,
    score: res.score,
    band,
    evidenceCoveragePct: res.evidenceCoveragePct,
    availableWeightPct: res.availableWeightPct,
    usedComponents: res.usedComponents,
    missingComponents: res.missingComponents,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    measurementPeriod,
    explanation: res.score !== null ? `${res.explanation} Band: ${band}.` : res.explanation,
    disclosures,
  };
}

// --- 4. Study Discipline ---

export type StudyDisciplineBand = 'Strong' | 'Steady' | 'Needs Attention' | 'Not Measured';

export function computeStudyDisciplineV1(params: {
  plannedSessionsTotal?: number | null;
  plannedSessionsCompleted?: number | null;
  studyPlanTasksTotal?: number | null;
  studyPlanTasksCompleted?: number | null;
  assignedMissionsTotal?: number | null;
  assignedMissionsCompleted?: number | null;
}): MetricV1Evaluation<StudyDisciplineBand> {
  const sessionCompletionPct =
    typeof params.plannedSessionsTotal === 'number' &&
    params.plannedSessionsTotal > 0 &&
    typeof params.plannedSessionsCompleted === 'number'
      ? round1(clamp((params.plannedSessionsCompleted / params.plannedSessionsTotal) * 100, 0, 100))
      : null;

  const planAdherencePct =
    typeof params.studyPlanTasksTotal === 'number' &&
    params.studyPlanTasksTotal > 0 &&
    typeof params.studyPlanTasksCompleted === 'number'
      ? round1(clamp((params.studyPlanTasksCompleted / params.studyPlanTasksTotal) * 100, 0, 100))
      : null;

  const missionCompletionPct =
    typeof params.assignedMissionsTotal === 'number' &&
    params.assignedMissionsTotal > 0 &&
    typeof params.assignedMissionsCompleted === 'number'
      ? round1(clamp((params.assignedMissionsCompleted / params.assignedMissionsTotal) * 100, 0, 100))
      : null;

  const res = weightedScoreWithRedistribution([
    { key: 'planned_session_completion', label: 'Planned study-session completion', weightPct: 50, value: sessionCompletionPct },
    { key: 'study_plan_adherence', label: 'Study-plan adherence', weightPct: 30, value: planAdherencePct },
    { key: 'mission_activity_completion', label: 'Assigned mission and activity completion', weightPct: 20, value: missionCompletionPct },
  ]);

  let band: StudyDisciplineBand = 'Not Measured';
  if (res.score !== null) {
    band = res.score >= 80 ? 'Strong' : res.score >= 60 ? 'Steady' : 'Needs Attention';
  }

  return {
    metricCode: 'study_discipline',
    metricVersion: METRIC_FRAMEWORK_VERSION,
    status: res.status,
    score: res.score,
    band,
    evidenceCoveragePct: res.evidenceCoveragePct,
    availableWeightPct: res.availableWeightPct,
    usedComponents: res.usedComponents,
    missingComponents: res.missingComponents,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    explanation: res.score !== null ? `${res.explanation} Distinct from raw study frequency.` : 'No applicable commitments found in the measurement period.',
    disclosures: ['Each component measures % of applicable commitments completed in the period. Distinct from study frequency (Consistency).'],
  };
}

// --- 5. Examination Readiness ---

export type ExamReadinessBand =
  | 'Highly Ready'
  | 'Ready'
  | 'Partially Ready'
  | 'Not Ready'
  | 'Unavailable';

export function computeExaminationReadinessV1(params: {
  examId?: string | null;
  examCompetencyMasteryPct?: number | null;
  recentAssessmentPct?: number | null;
  practiceExamPct?: number | null;
  examTopicCoveragePct?: number | null;
  revisionActivityCompletionPct?: number | null;
}): MetricV1Evaluation<ExamReadinessBand> & { examId: string | null } {
  if (!params.examId || !params.examId.trim()) {
    return {
      metricCode: 'exam_readiness',
      metricVersion: METRIC_FRAMEWORK_VERSION,
      status: 'NOT_MEASURED',
      score: null,
      band: 'Unavailable',
      evidenceCoveragePct: 0,
      availableWeightPct: 0,
      usedComponents: [],
      missingComponents: [
        { key: 'exam_competency_mastery', label: 'Mastery of exam competencies', originalWeightPct: 40 },
        { key: 'recent_assessment', label: 'Recent assessment performance', originalWeightPct: 25 },
        { key: 'practice_exam', label: 'Practice exam performance', originalWeightPct: 15 },
        { key: 'topic_coverage', label: 'Exam topic coverage', originalWeightPct: 10 },
        { key: 'revision_completion', label: 'Revision activity completion', originalWeightPct: 10 },
      ],
      approvalStatus: 'proposed_v1',
      validationStatus: 'provisional_pending_validation',
      examId: null,
      explanation: 'Examination Readiness requires a specific target examination. Unavailable when no exam is configured.',
      disclosures: ['Must be exam-specific and never reported as a generic unanchored guarantee.'],
    };
  }

  const res = weightedScoreWithRedistribution(
    [
      { key: 'exam_competency_mastery', label: 'Mastery of exam competencies', weightPct: 40, value: params.examCompetencyMasteryPct },
      { key: 'recent_assessment', label: 'Recent assessment performance', weightPct: 25, value: params.recentAssessmentPct },
      { key: 'practice_exam', label: 'Practice exam performance', weightPct: 15, value: params.practiceExamPct },
      { key: 'topic_coverage', label: 'Exam topic coverage', weightPct: 10, value: params.examTopicCoveragePct },
      { key: 'revision_completion', label: 'Revision activity completion', weightPct: 10, value: params.revisionActivityCompletionPct },
    ],
    { minCoveragePct: 40, minAvailableComponents: 2 },
  );

  let band: ExamReadinessBand = 'Unavailable';
  if (res.score !== null) {
    band =
      res.score >= 85
        ? 'Highly Ready'
        : res.score >= 70
          ? 'Ready'
          : res.score >= 50
            ? 'Partially Ready'
            : 'Not Ready';
  }

  return {
    metricCode: 'exam_readiness',
    metricVersion: METRIC_FRAMEWORK_VERSION,
    status: res.status,
    score: res.score,
    band,
    evidenceCoveragePct: res.evidenceCoveragePct,
    availableWeightPct: res.availableWeightPct,
    usedComponents: res.usedComponents,
    missingComponents: res.missingComponents,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    examId: params.examId,
    explanation: res.score !== null ? `${res.explanation} Exam band: ${band}.` : res.explanation,
    disclosures: ['Exam-specific readiness estimate; not a guarantee of final examination grade.'],
  };
}

// --- 6. Burnout Risk ---

export type BurnoutRiskBand = 'Low' | 'Moderate' | 'High' | 'Insufficient Information';

export function computeBurnoutRiskV1(params: {
  studentReportedStressScore?: number | null;
  fatigueRecoveryDifficultyScore?: number | null;
  workloadVsCapacityScore?: number | null;
  studyPatternDeteriorationScore?: number | null;
  coachObservationScore?: number | null;
}): MetricV1Evaluation<BurnoutRiskBand> {
  const disclosures = [
    'Wellbeing warning indicator only — NOT a medical or clinical diagnosis.',
    'Never inferred from grades or study duration alone.',
  ];

  // Guard: must include at least one direct wellbeing / workload / coach signal (never study pattern deterioration alone)
  const hasDirectWellbeingSignal =
    (typeof params.studentReportedStressScore === 'number' && Number.isFinite(params.studentReportedStressScore)) ||
    (typeof params.fatigueRecoveryDifficultyScore === 'number' && Number.isFinite(params.fatigueRecoveryDifficultyScore)) ||
    (typeof params.workloadVsCapacityScore === 'number' && Number.isFinite(params.workloadVsCapacityScore)) ||
    (typeof params.coachObservationScore === 'number' && Number.isFinite(params.coachObservationScore));

  if (!hasDirectWellbeingSignal) {
    return {
      metricCode: 'burnout_risk',
      metricVersion: METRIC_FRAMEWORK_VERSION,
      status: 'INSUFFICIENT_EVIDENCE',
      score: null,
      band: 'Insufficient Information',
      evidenceCoveragePct: 0,
      availableWeightPct: 0,
      usedComponents: [],
      missingComponents: [
        { key: 'reported_stress', label: 'Student-reported stress', originalWeightPct: 30 },
        { key: 'fatigue_recovery', label: 'Fatigue / recovery difficulties', originalWeightPct: 20 },
        { key: 'workload_capacity', label: 'Workload vs planned capacity', originalWeightPct: 20 },
        { key: 'study_deterioration', label: 'Significant study pattern deterioration', originalWeightPct: 15 },
        { key: 'coach_observations', label: 'Relevant Academic Coach observations', originalWeightPct: 15 },
      ],
      approvalStatus: 'proposed_v1',
      validationStatus: 'provisional_pending_validation',
      explanation: 'Insufficient Information: requires direct wellbeing, workload, or Academic Coach evidence (never inferred from grades or study duration alone).',
      disclosures,
    };
  }

  const res = weightedScoreWithRedistribution(
    [
      { key: 'reported_stress', label: 'Student-reported stress', weightPct: 30, value: params.studentReportedStressScore },
      { key: 'fatigue_recovery', label: 'Fatigue / recovery difficulties', weightPct: 20, value: params.fatigueRecoveryDifficultyScore },
      { key: 'workload_capacity', label: 'Workload vs planned capacity', weightPct: 20, value: params.workloadVsCapacityScore },
      { key: 'study_deterioration', label: 'Significant study pattern deterioration', weightPct: 15, value: params.studyPatternDeteriorationScore },
      { key: 'coach_observations', label: 'Relevant Academic Coach observations', weightPct: 15, value: params.coachObservationScore },
    ],
    { minCoveragePct: 40, minAvailableComponents: 2 },
  );

  let band: BurnoutRiskBand = 'Insufficient Information';
  if (res.score !== null) {
    band = res.score >= 60 ? 'High' : res.score >= 30 ? 'Moderate' : 'Low';
  }

  return {
    metricCode: 'burnout_risk',
    metricVersion: METRIC_FRAMEWORK_VERSION,
    status: res.status,
    score: res.score,
    band,
    evidenceCoveragePct: res.evidenceCoveragePct,
    availableWeightPct: res.availableWeightPct,
    usedComponents: res.usedComponents,
    missingComponents: res.missingComponents,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    explanation: res.score !== null ? `${res.explanation} Wellbeing risk band: ${band}.` : `Insufficient Information: ${res.explanation}`,
    disclosures,
  };
}

// --- 10. Transformation Score (Provisional v1.0, Pending Empirical Validation) ---

export type TransformationBand = 'High Growth' | 'Steady Growth' | 'Early Progress' | 'Needs Focus' | 'Insufficient Evidence';

export function computeTransformationScoreV1(params: {
  academicGrowthPct?: number | null;
  masteryDevelopmentPct?: number | null;
  consistencyPct?: number | null;
  studyDisciplinePct?: number | null;
  goalExecutionPct?: number | null;
  interventionResponsePct?: number | null;
}): MetricV1Evaluation<TransformationBand> & { causalClaimAllowed: false } {
  const res = weightedScoreWithRedistribution(
    [
      { key: 'academic_growth', label: 'Academic growth vs preserved baseline', weightPct: 25, value: params.academicGrowthPct },
      { key: 'mastery_development', label: 'Competency mastery development', weightPct: 25, value: params.masteryDevelopmentPct },
      { key: 'consistency', label: 'Consistency', weightPct: 15, value: params.consistencyPct },
      { key: 'study_discipline', label: 'Study discipline', weightPct: 15, value: params.studyDisciplinePct },
      { key: 'goal_execution', label: 'Goal execution', weightPct: 10, value: params.goalExecutionPct },
      { key: 'intervention_response', label: 'Intervention response (pre/post)', weightPct: 10, value: params.interventionResponsePct },
    ],
    { minCoveragePct: 30, minAvailableComponents: 2 },
  );

  let band: TransformationBand = 'Insufficient Evidence';
  if (res.score !== null) {
    band =
      res.score >= 80
        ? 'High Growth'
        : res.score >= 65
          ? 'Steady Growth'
          : res.score >= 45
            ? 'Early Progress'
            : 'Needs Focus';
  }

  return {
    metricCode: 'transformation_score',
    metricVersion: METRIC_FRAMEWORK_VERSION,
    status: res.status,
    score: res.score,
    band,
    evidenceCoveragePct: res.evidenceCoveragePct,
    availableWeightPct: res.availableWeightPct,
    usedComponents: res.usedComponents,
    missingComponents: res.missingComponents,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    causalClaimAllowed: false,
    explanation:
      res.score !== null
        ? `Provisional Transformation Score ${res.score}/100 (${band}). Pending empirical validation.`
        : res.explanation,
    disclosures: [
      'Provisional weights pending empirical validation with real student data.',
      'Academic growth is measured against a preserved baseline; goal execution preserves original baseline, target, unit, and direction.',
      'Intervention response reflects pre/post observational change only — no causal claims are asserted.',
    ],
  };
}

// --- 11. FIRST CLASS Probability (Research / Pending Approval — NO Arbitrary Weights!) ---

export function computeFirstClassProbabilityV1(): MetricV1Evaluation<'Research Pending Approval'> {
  return {
    metricCode: 'first_class_probability',
    metricVersion: METRIC_FRAMEWORK_VERSION,
    status: 'NOT_MEASURED',
    score: null,
    band: 'Research Pending Approval',
    evidenceCoveragePct: 0,
    availableWeightPct: 0,
    usedComponents: [],
    missingComponents: [],
    approvalStatus: 'research_pending',
    validationStatus: 'unvalidated',
    explanation:
      'Kept in Research / Pending Approval. No arbitrary weights are assigned and no unvalidated score is ever labelled a probability.',
    disclosures: [
      'Requires institutional grading scales, course credits, labelled historical outcomes, horizon definition, calibration, and fairness review before activation.',
    ],
  };
}

// --- Authoritative Official Metric Framework v1.0 Registry Catalog (All 11 Metrics) ---

export type OfficialMetricCatalogEntry = Omit<MetricDefinition, 'id' | 'updatedBy' | 'createdAt' | 'updatedAt'> & {
  discrepancyNote: string;
};

function makeWeights(items: MetricComponentWeight[]): MetricComponentWeight[] {
  return items;
}

function makeBands(items: MetricThresholdBand[]): MetricThresholdBand[] {
  return items;
}

export const OFFICIAL_METRIC_FRAMEWORK_V1: OfficialMetricCatalogEntry[] = [
  {
    code: 'academic_performance',
    name: 'Academic Performance',
    category: 'Core Index',
    status: MetricStatus.DRAFT_REVIEW,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    ownerRole: 'Academic Lead',
    missingDataLabel: 'Not yet available',
    dataWindow: 'Current active semester (course & credit-weighted semester rollups)',
    formulaSummary:
      'Official academic outcome when available; otherwise weighted Examinations (50%), Tests & quizzes (30%), Graded assignments (20%) with proportional weight redistribution and evidence coverage disclosure. Preserves fallback: (1) latest exam %, (2) average test %, (3) null.',
    inputFields: 'courseAssessments.type, courseAssessments.scorePct, academicCourses.creditUnits, officialOutcomes',
    evidenceSources: ['courseAssessments', 'academicCourses', 'officialAcademicOutcomes'],
    componentWeights: makeWeights([
      { key: 'examinations', label: 'Examinations', weightPct: 50, formulaNote: 'Latest/weighted exam %', source: 'courseAssessments (type=exam)' },
      { key: 'tests_and_quizzes', label: 'Tests and quizzes', weightPct: 30, formulaNote: 'Average test/quiz %', source: 'courseAssessments (type=test)' },
      { key: 'graded_assignments', label: 'Graded assignments', weightPct: 20, formulaNote: 'Average graded assignment %', source: 'courseAssessments (type=assignment)' },
    ]),
    thresholds: makeBands([
      { label: 'Excellent', min: 85, max: 100, rangeLabel: '85–100' },
      { label: 'Good', min: 70, max: 84.9, rangeLabel: '70–84' },
      { label: 'Fair', min: 60, max: 69.9, rangeLabel: '60–69' },
      { label: 'Weak', min: 50, max: 59.9, rangeLabel: '50–59' },
      { label: 'Poor', min: 0, max: 49.9, rangeLabel: 'Below 50' },
    ]),
    interpretationBands: '85–100 Excellent | 70–84 Good | 60–69 Fair | 50–59 Weak | <50 Poor',
    missingDataPolicy: 'Redistribute missing component weights proportionally and report evidence coverage %. Never substitute zero for missing assessments.',
    minimumEvidenceRule: 'At least 1 official outcome or 1 graded component (or fallback exam/test score).',
    limitations: 'Credit-weighted semester aggregation falls back to unweighted average when credit units are missing; fallback is explicitly labelled.',
    dependentDecisionRules: ['Academic Risk (performance thresholds)', 'Priority Score (gap vs 70%)', 'Transformation Score (academic growth)'],
    discrepancyNote: 'Legacy measureCourse used only latest exam / average test fallback; v1.0 adds 50/30/20 weighted component model, evidence coverage, and 5-band classification while preserving the fallback.',
  },
  {
    code: 'competency_mastery',
    name: 'Competency Mastery',
    category: 'Mastery',
    status: MetricStatus.DRAFT_REVIEW,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    ownerRole: 'Assessor Lead',
    missingDataLabel: 'Not assessed',
    dataWindow: 'Cumulative per competency with recency weighting',
    formulaSummary:
      'Weighted Assessment performance (40%), Repeated successful demonstrations (25%), Practical application (20%), Recency & retention (15%). Video completion and attendance are engagement only and excluded.',
    inputFields: 'rubricEvaluations, masteryRecords, submissions (practical)',
    evidenceSources: ['rubricEvaluations', 'masteryRecords', 'submissions'],
    componentWeights: makeWeights([
      { key: 'assessment_performance', label: 'Assessment performance', weightPct: 40, formulaNote: 'Rubric-verified assessment score %', source: 'rubricEvaluations' },
      { key: 'repeated_demonstrations', label: 'Repeated successful demonstrations', weightPct: 25, formulaNote: 'Consistency across repeated valid demonstrations', source: 'masteryRecords / rubricEvaluations' },
      { key: 'practical_application', label: 'Practical application', weightPct: 20, formulaNote: 'Applied artefact / practical demonstration %', source: 'submissions' },
      { key: 'recency_retention', label: 'Recency and retention of evidence', weightPct: 15, formulaNote: 'Time-decayed retention score %', source: 'masteryRecords' },
    ]),
    thresholds: makeBands([
      { label: 'Not assessed', min: null, max: null, rangeLabel: 'No valid evidence' },
      { label: 'Not yet demonstrated', min: 0, max: 49.9, rangeLabel: '0–49' },
      { label: 'Developing', min: 50, max: 74.9, rangeLabel: '50–74' },
      { label: 'Demonstrated', min: 75, max: 100, rangeLabel: '75–100 (subject to mastery conditions)' },
    ]),
    interpretationBands: 'No evidence: Not assessed | 0–49 Not yet demonstrated | 50–74 Developing | 75–100 Demonstrated',
    missingDataPolicy: 'No valid evidence returns Not assessed. Never infer mastery from video views, downloads, or attendance.',
    minimumEvidenceRule: 'Cannot establish Demonstrated from a single quiz attempt by default; respects critical rubric criteria and mandatory practicals.',
    limitations: 'Engagement signals are strictly excluded from mastery scoring.',
    dependentDecisionRules: ['Academic Risk (mastery thresholds)', 'Priority Score (mastery gap)', 'Examination Readiness', 'Transformation Score'],
    discrepancyNote: 'Legacy code stored manual/rubric enum statuses only; v1.0 adds 4-component weighted calculation and single-quiz / critical-criterion / mandatory-practical mastery gates.',
  },
  {
    code: 'consistency',
    name: 'Consistency',
    category: 'Behavioural',
    status: MetricStatus.DRAFT_REVIEW,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    ownerRole: 'Intelligence Team',
    missingDataLabel: 'Not enough data yet',
    dataWindow: 'Rolling 7 days',
    formulaSummary:
      'Distinct completed study days/wk MIN(days/5*100,100) (40%), Planned vs completed study sessions (30%), Weekly study-plan adherence (20%), Study streak (10%).',
    inputFields: 'studySessions, studyPlans',
    evidenceSources: ['studySessions', 'studyPlans'],
    componentWeights: makeWeights([
      { key: 'distinct_days', label: 'Distinct completed study days per week', weightPct: 40, formulaNote: 'MIN(days / 5 * 100, 100)', source: 'studySessions' },
      { key: 'planned_vs_completed', label: 'Planned vs completed study sessions', weightPct: 30, formulaNote: 'Completed / Planned * 100', source: 'studySessions' },
      { key: 'plan_adherence', label: 'Weekly study-plan adherence', weightPct: 20, formulaNote: 'Completed plan tasks / total * 100', source: 'studyPlans' },
      { key: 'study_streak', label: 'Study streak', weightPct: 10, formulaNote: 'MIN(streakDays * 10, 100)', source: 'studySessions' },
    ]),
    thresholds: makeBands([
      { label: 'Strong', min: 80, max: 100, rangeLabel: '80–100' },
      { label: 'Steady', min: 60, max: 79.9, rangeLabel: '60–79' },
      { label: 'Needs Attention', min: 0, max: 59.9, rangeLabel: '<60' },
    ]),
    interpretationBands: '80–100 Strong | 60–79 Steady | <60 Needs Attention',
    missingDataPolicy: 'Distinguishes NO_ACTIVITY (zero recorded sessions) from INSUFFICIENT_EVIDENCE (missing tracking source). Redistributes unavailable component weights.',
    minimumEvidenceRule: 'Requires at least 1 recorded tracking source; no activity reported distinctly.',
    limitations: 'Only completed study sessions count; idle tabs or unstarted timers are excluded.',
    dependentDecisionRules: ['Academic Risk (<60 threshold)', 'Course Readiness (20% weight)', 'Transformation Score (15% weight)'],
    discrepancyNote: 'Legacy measureStudyBehaviour scored 100% from distinct days/5. v1.0 adds 4-component composite (40/30/20/10) while keeping legacy weeklyConsistencyPct for backward compatibility.',
  },
  {
    code: 'study_discipline',
    name: 'Study Discipline',
    category: 'Behavioural',
    status: MetricStatus.DRAFT_REVIEW,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    ownerRole: 'Intelligence Team',
    missingDataLabel: 'Not enough data yet',
    dataWindow: 'Rolling 7 days / active week',
    formulaSummary:
      'Planned study-session completion (50%), Study-plan adherence (30%), Assigned mission & activity completion (20%). Each component measures % of applicable commitments completed in the period.',
    inputFields: 'studySessions, studyPlans, missions',
    evidenceSources: ['studySessions', 'studyPlans', 'missions'],
    componentWeights: makeWeights([
      { key: 'planned_session_completion', label: 'Planned study-session completion', weightPct: 50, formulaNote: 'Completed planned sessions / applicable planned sessions * 100', source: 'studySessions' },
      { key: 'study_plan_adherence', label: 'Study-plan adherence', weightPct: 30, formulaNote: 'Completed study-plan tasks / applicable tasks * 100', source: 'studyPlans' },
      { key: 'mission_activity_completion', label: 'Assigned mission and activity completion', weightPct: 20, formulaNote: 'Completed missions & activities / assigned * 100', source: 'missions / learningActivities' },
    ]),
    thresholds: makeBands([
      { label: 'Strong', min: 80, max: 100, rangeLabel: '80–100' },
      { label: 'Steady', min: 60, max: 79.9, rangeLabel: '60–79' },
      { label: 'Needs Attention', min: 0, max: 59.9, rangeLabel: '<60' },
    ]),
    interpretationBands: '80–100 Strong | 60–79 Steady | <60 Needs Attention',
    missingDataPolicy: 'Exclude components with zero applicable commitments and redistribute proportionally.',
    minimumEvidenceRule: 'At least 1 applicable commitment (planned session, study-plan task, or assigned mission/activity).',
    limitations: 'Distinct from study frequency (Consistency). Does not reward unplanned volume without commitment follow-through.',
    dependentDecisionRules: ['Transformation Score (15% weight)'],
    discrepancyNote: 'Legacy code showed streak days as PARTIAL_EVIDENCE only; v1.0 introduces full 50/30/20 commitment completion formula.',
  },
  {
    code: 'exam_readiness',
    name: 'Examination Readiness',
    category: 'Readiness',
    status: MetricStatus.DRAFT_REVIEW,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    ownerRole: 'Academic Lead',
    missingDataLabel: 'Not yet available',
    dataWindow: 'Pre-examination preparation window (exam-specific)',
    formulaSummary:
      'Exam-specific weighted Mastery of exam competencies (40%), Recent assessment performance (25%), Practice exam performance (15%), Exam topic coverage (10%), Revision activity completion (10%).',
    inputFields: 'masteryRecords, courseAssessments, practiceExams, studyPlans',
    evidenceSources: ['masteryRecords', 'courseAssessments', 'practiceExams', 'studyPlans'],
    componentWeights: makeWeights([
      { key: 'exam_competency_mastery', label: 'Mastery of exam competencies', weightPct: 40, formulaNote: 'Exam-mapped competency mastery %', source: 'masteryRecords' },
      { key: 'recent_assessment', label: 'Recent assessment performance', weightPct: 25, formulaNote: 'Recent graded tests/quizzes %', source: 'courseAssessments' },
      { key: 'practice_exam', label: 'Practice exam performance', weightPct: 15, formulaNote: 'Latest practice exam %', source: 'courseAssessments / submissions' },
      { key: 'topic_coverage', label: 'Exam topic coverage', weightPct: 10, formulaNote: 'Covered syllabus topics / total * 100', source: 'studyPlans / progress' },
      { key: 'revision_completion', label: 'Revision activity completion', weightPct: 10, formulaNote: 'Completed revision activities / planned * 100', source: 'missions / studyPlans' },
    ]),
    thresholds: makeBands([
      { label: 'Highly Ready', min: 85, max: 100, rangeLabel: '85–100' },
      { label: 'Ready', min: 70, max: 84.9, rangeLabel: '70–84' },
      { label: 'Partially Ready', min: 50, max: 69.9, rangeLabel: '50–69' },
      { label: 'Not Ready', min: 0, max: 49.9, rangeLabel: '0–49' },
    ]),
    interpretationBands: '85–100 Highly Ready | 70–84 Ready | 50–69 Partially Ready | 0–49 Not Ready',
    missingDataPolicy: 'Returns Unavailable when no exam is specified or when evidence coverage <40% / <2 components.',
    minimumEvidenceRule: 'Requires a specific target exam ID, >=2 valid components, and >=40% weight coverage.',
    limitations: 'Readiness estimate only; not a guarantee of final examination result.',
    dependentDecisionRules: ['Academic Support Intervention Triggers'],
    discrepancyNote: 'Previously unconfigured; v1.0 adds exam-specific 40/25/15/10/10 calculator with unavailable guard.',
  },
  {
    code: 'burnout_risk',
    name: 'Burnout Risk',
    category: 'Risk Signal',
    status: MetricStatus.DRAFT_REVIEW,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    ownerRole: 'Student Support',
    missingDataLabel: 'Insufficient information',
    dataWindow: 'Rolling 14 days / latest wellbeing check-in',
    formulaSummary:
      'Wellbeing warning indicator (not medical diagnosis): Student-reported stress (30%), Fatigue/recovery difficulties (20%), Workload vs planned capacity (20%), Study pattern deterioration (15%), Academic Coach observations (15%).',
    inputFields: 'weeklyReports (stress/fatigue/workload), studySessions, coachObservations',
    evidenceSources: ['weeklyReports', 'studySessions', 'interventions'],
    componentWeights: makeWeights([
      { key: 'reported_stress', label: 'Student-reported stress', weightPct: 30, formulaNote: 'Normalized 0–100 stress check-in', source: 'weeklyReports' },
      { key: 'fatigue_recovery', label: 'Fatigue / recovery difficulties', weightPct: 20, formulaNote: 'Normalized 0–100 recovery difficulty', source: 'weeklyReports' },
      { key: 'workload_capacity', label: 'Workload vs planned capacity', weightPct: 20, formulaNote: 'Overload ratio normalized 0–100', source: 'studyPlans / weeklyReports' },
      { key: 'study_deterioration', label: 'Significant study pattern deterioration', weightPct: 15, formulaNote: 'Deterioration magnitude 0–100', source: 'studySessions' },
      { key: 'coach_observations', label: 'Relevant Academic Coach observations', weightPct: 15, formulaNote: 'Structured coach wellbeing note score', source: 'interventions / coachObservations' },
    ]),
    thresholds: makeBands([
      { label: 'Low', min: 0, max: 29.9, rangeLabel: '0–29' },
      { label: 'Moderate', min: 30, max: 59.9, rangeLabel: '30–59' },
      { label: 'High', min: 60, max: 100, rangeLabel: '60–100' },
    ]),
    interpretationBands: '0–29 Low | 30–59 Moderate | 60–100 High | Missing evidence: Insufficient Information',
    missingDataPolicy: 'Displays Insufficient Information unless at least 1 direct wellbeing/workload/coach signal is present plus >=40% coverage and >=2 components.',
    minimumEvidenceRule: 'Never inferred from grades or study duration alone. Requires human-reviewed wellbeing inputs.',
    limitations: 'Wellbeing warning only — never a medical or psychological diagnosis.',
    dependentDecisionRules: ['Academic Coach Wellbeing Check-in'],
    discrepancyNote: 'Previously unconfigured; v1.0 adds 30/20/20/15/15 wellbeing warning model with strict non-grade / non-medical guards.',
  },
  {
    code: 'academic_risk',
    name: 'Academic Risk',
    category: 'Risk Signal',
    status: MetricStatus.DRAFT_REVIEW,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    ownerRole: 'Intelligence Team',
    missingDataLabel: 'Not measured',
    dataWindow: 'Current active semester + rolling 7-day consistency + latest weekly report',
    formulaSummary:
      'Rule-based points capped at 100: Performance <50 (+40), 50–<70 (+20); Consistency <60 (+25); Mastery <50 (+25), 50–<70 (+10); Wellbeing Danger (+60), Warning (+30), Safe (+0). Prevents double counting; no usable evidence → Not Measured.',
    inputFields: 'semesterPerformance.scorePct, weeklyConsistencyPct, verifiedMasteryPct, weeklyReportRisk',
    evidenceSources: ['courseAssessments', 'studySessions', 'masteryRecords', 'weeklyReports'],
    componentWeights: makeWeights([
      { key: 'performance', label: 'Performance signal', weightPct: 40, formulaNote: '<50: +40, 50–<70: +20', source: 'courseAssessments' },
      { key: 'consistency', label: 'Consistency signal', weightPct: 25, formulaNote: '<60: +25', source: 'studySessions' },
      { key: 'mastery', label: 'Verified mastery signal', weightPct: 25, formulaNote: '<50: +25, 50–<70: +10', source: 'masteryRecords' },
      { key: 'wellbeing', label: 'Weekly report wellbeing signal', weightPct: 60, formulaNote: 'Danger: +60, Warning: +30, Safe: +0 (total capped at 100)', source: 'weeklyReports' },
    ]),
    thresholds: makeBands([
      { label: 'Safe', min: 0, max: 29, rangeLabel: '0–29' },
      { label: 'Warning', min: 30, max: 59, rangeLabel: '30–59' },
      { label: 'Danger', min: 60, max: 100, rangeLabel: '60–100 (capped)' },
    ]),
    interpretationBands: '0–29 Safe | 30–59 Warning | 60–100 Danger | No usable evidence: Not Measured',
    missingDataPolicy: 'Missing evidence never implies Safe. Returns Not Measured when zero usable signals exist.',
    minimumEvidenceRule: 'At least 1 usable signal (performance, consistency, verified mastery, or weekly wellbeing report).',
    limitations: 'Max score is capped at 100. Kept strictly separate from legacy weekly self-report numeric scale (0–3 / 4–7 / 8+).',
    dependentDecisionRules: ['Coach Intervention Triage (contextual only — never added into Priority Score)'],
    discrepancyNote: 'Academic Risk total points are capped at 100 via Math.min(100, rawPoints) in academicEngine.computeAcademicRisk.',
  },
  {
    code: 'priority_score',
    name: 'Priority Score',
    category: 'Decision Support',
    status: MetricStatus.DRAFT_REVIEW,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    ownerRole: 'Intelligence Team',
    missingDataLabel: 'No priority evidence',
    dataWindow: 'Current active semester per course',
    formulaSummary:
      'Independent academic urgency score: Performance gap vs 70 (60%), Competency mastery gap (30%), Declining academic trend (10%). Never adds risk points.',
    inputFields: 'courseScorePct, verifiedMasteryPct, assessmentTrend',
    evidenceSources: ['courseAssessments', 'masteryRecords'],
    componentWeights: makeWeights([
      { key: 'performance_gap', label: 'Academic performance gap vs 70%', weightPct: 60, formulaNote: 'MAX(0, 70 - score) / 70 * 100', source: 'courseAssessments' },
      { key: 'mastery_gap', label: 'Competency mastery gap', weightPct: 30, formulaNote: '100 - verifiedMasteryPct', source: 'masteryRecords' },
      { key: 'declining_trend', label: 'Declining academic trend', weightPct: 10, formulaNote: '100 if Declining, else 0', source: 'courseAssessments' },
    ]),
    thresholds: makeBands([
      { label: 'Urgent', min: 70, max: 100, rangeLabel: '70–100' },
      { label: 'Actionable', min: 40, max: 69.9, rangeLabel: '40–69.9' },
      { label: 'Normal', min: 0, max: 39.9, rangeLabel: '<40' },
    ]),
    interpretationBands: '70–100 Urgent | 40–69.9 Actionable | <40 Normal',
    missingDataPolicy: 'Proportionally redistribute across available independent factors. Never inject risk points.',
    minimumEvidenceRule: 'At least 1 independent factor (course score, verified mastery, or assessment trend).',
    limitations: 'Academic Risk remains contextual only and is never summed into Priority Score.',
    dependentDecisionRules: ['Top Priority Course ranking', "Today's Academic Focus recommendations"],
    discrepancyNote: 'Matches existing computeCoursePriority 100% (60/30/10, independent of risk points).',
  },
  {
    code: 'course_readiness',
    name: 'Course Readiness',
    category: 'Readiness',
    status: MetricStatus.DRAFT_REVIEW,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    ownerRole: 'Academic Lead',
    missingDataLabel: 'Not yet available',
    dataWindow: 'Rolling 30 days + current course score',
    formulaSummary:
      'Test/course performance (40%), Study investment MIN(30dMins/600*100,100) (25%), Consistency (20%), Study streak MIN(streak*10,100) (10%), Wellbeing (5%). Redistributes missing weights proportionally.',
    inputFields: 'courseScorePct, studyMinutesLast30d, weeklyConsistencyPct, currentStreakDays, weeklyWellbeing',
    evidenceSources: ['courseAssessments', 'studySessions', 'weeklyReports'],
    componentWeights: makeWeights([
      { key: 'test_performance', label: 'Test / course performance', weightPct: 40, formulaNote: 'Course score %', source: 'courseAssessments' },
      { key: 'study_investment', label: 'Study investment (30d)', weightPct: 25, formulaNote: 'MIN(30dMins / 600 * 100, 100)', source: 'studySessions' },
      { key: 'consistency', label: 'Consistency', weightPct: 20, formulaNote: 'Weekly consistency %', source: 'studySessions' },
      { key: 'study_streak', label: 'Study streak', weightPct: 10, formulaNote: 'MIN(streak * 10, 100)', source: 'studySessions' },
      { key: 'wellbeing', label: 'Wellbeing', weightPct: 5, formulaNote: 'Safe=100, Warning=60, Danger=20', source: 'weeklyReports' },
    ]),
    thresholds: makeBands([
      { label: 'Highly Ready', min: 85, max: 100, rangeLabel: '85–100' },
      { label: 'Ready', min: 70, max: 84.9, rangeLabel: '70–84' },
      { label: 'Partially Ready', min: 50, max: 69.9, rangeLabel: '50–69' },
      { label: 'Not Ready', min: 0, max: 49.9, rangeLabel: '<50' },
    ]),
    interpretationBands: 'Presentation metric disclosing availableWeightPct; not authoritative priority.',
    missingDataPolicy: 'Redistributes missing weights proportionally and always discloses availableWeightPct.',
    minimumEvidenceRule: 'At least 1 available readiness component.',
    limitations: 'Presentation metric only; not authoritative priority ordering.',
    dependentDecisionRules: ['Course Readiness card display'],
    discrepancyNote: 'Matches existing computeCourseReadiness 100% (40/25/20/10/5 with proportional redistribution).',
  },
  {
    code: 'transformation_score',
    name: 'Transformation Score',
    category: 'Core Index',
    status: MetricStatus.DRAFT_REVIEW,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'proposed_v1',
    validationStatus: 'provisional_pending_validation',
    ownerRole: 'Academic Lead',
    missingDataLabel: 'Not yet available',
    dataWindow: 'Baseline to current active period (longitudinal)',
    formulaSummary:
      'PROVISIONAL (pending empirical validation): Academic growth (25%), Mastery development (25%), Consistency (15%), Study discipline (15%), Goal execution (10%), Intervention response pre/post (10%). All normalized 0–100.',
    inputFields: 'academicGrowth, masteryRecords, consistency, studyDiscipline, goalProgress, interventions',
    evidenceSources: ['courseAssessments', 'masteryRecords', 'studySessions', 'studyPlans', 'studentAcademicProfiles', 'interventions'],
    componentWeights: makeWeights([
      { key: 'academic_growth', label: 'Academic growth vs baseline', weightPct: 25, formulaNote: 'Growth normalized 0–100 vs preserved baseline', source: 'courseAssessments / baselines' },
      { key: 'mastery_development', label: 'Mastery development', weightPct: 25, formulaNote: 'Verified mastery progress 0–100', source: 'masteryRecords' },
      { key: 'consistency', label: 'Consistency', weightPct: 15, formulaNote: 'Consistency composite 0–100', source: 'studySessions / studyPlans' },
      { key: 'study_discipline', label: 'Study discipline', weightPct: 15, formulaNote: 'Study Discipline composite 0–100', source: 'studySessions / studyPlans / missions' },
      { key: 'goal_execution', label: 'Goal execution', weightPct: 10, formulaNote: 'Baseline/target/unit/direction-aware progress %', source: 'studentAcademicProfiles' },
      { key: 'intervention_response', label: 'Intervention response (pre/post)', weightPct: 10, formulaNote: 'Pre/post observational delta (non-causal)', source: 'interventions' },
    ]),
    thresholds: makeBands([
      { label: 'High Growth', min: 80, max: 100, rangeLabel: '80–100' },
      { label: 'Steady Growth', min: 65, max: 79.9, rangeLabel: '65–79' },
      { label: 'Early Progress', min: 45, max: 64.9, rangeLabel: '45–64' },
      { label: 'Needs Focus', min: 0, max: 44.9, rangeLabel: '<45' },
    ]),
    interpretationBands: 'Provisional bands pending empirical validation; always show dimension scores and evidence coverage.',
    missingDataPolicy: 'Redistributes missing weights proportionally (>=30% coverage & >=2 dimensions required) and discloses exact coverage.',
    minimumEvidenceRule: 'Requires >=2 measured dimensions and >=30% weight coverage.',
    limitations: 'Provisional weights subject to empirical validation. Pre/post intervention response makes NO causal claims. Legacy 11-dimension coverage keeps overallScoreStatus=NOT_APPROVED until empirically signed off.',
    dependentDecisionRules: ['Student Transformation Dashboard (labelled Provisional)'],
    discrepancyNote: 'Legacy computeTransformationDimensions reports 11 unweighted dimensions with overallScoreStatus=NOT_APPROVED. Preserved intact; v1.0 adds separate provisional 6-component composite.',
  },
  {
    code: 'first_class_probability',
    name: 'First Class Probability',
    category: 'Projection',
    status: MetricStatus.NOT_CONFIGURED,
    versionTag: METRIC_FRAMEWORK_VERSION,
    version: 1,
    approvalStatus: 'research_pending',
    validationStatus: 'unvalidated',
    ownerRole: 'Institutional Analytics',
    missingDataLabel: 'Not yet available',
    dataWindow: 'Pending research specification',
    formulaSummary:
      'NO arbitrary weights assigned. Kept in Research / Pending Approval until grading scale, prediction horizon, labelled training outcomes, calibration, and fairness review are formally approved.',
    inputFields: 'Pending institutional data governance',
    evidenceSources: ['institutionalOutcomes (pending approval)'],
    componentWeights: [],
    thresholds: [],
    interpretationBands: 'Research / Pending Approval — never label an unvalidated score as a probability.',
    missingDataPolicy: 'Always returns NOT_MEASURED / Research Pending Approval.',
    minimumEvidenceRule: 'Requires validated empirical model and governance sign-off.',
    limitations: 'Unvalidated probabilities are strictly prohibited.',
    dependentDecisionRules: [],
    discrepancyNote: 'Matches existing governance 100% — kept unconfigured with zero arbitrary weights.',
  },
];
