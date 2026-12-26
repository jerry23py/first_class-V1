import {
  INTERVENTION_OUTCOME_LABELS,
  INTERVENTION_TYPE_LABELS,
  type InterventionAcademicStateSnapshot,
  type InterventionEffectivenessBand,
  type InterventionEffectivenessThresholds,
  type InterventionEffectivenessWeights,
  type InterventionOutcomeClassification,
  type InterventionPriorityBand,
  type InterventionPriorityThresholds,
  type InterventionPriorityWeights,
  type InterventionRecord,
  type InterventionRepeatPolicy,
  type InterventionSelectionMappingEntry,
  type InterventionSelectionScenarioKey,
  type InterventionSignalType,
  type InterventionType,
} from '../types/domain.ts';

/**
 * FIRST CLASS — Intervention Measurement and Weighting Framework v1.0
 *
 * Strictly separates three distinct processes:
 *   1. Intervention Priority Score (how urgently a problem requires an intervention)
 *   2. Intervention Selection Engine (which intervention best fits the student's context & history)
 *   3. Intervention Effectiveness Score (how effectively a completed intervention met its objective)
 *
 * Governance invariants:
 * - Initial weights are operational proposals, versioned and pending validation with real outcomes.
 * - Never reuse Academic Risk Score as Intervention Priority Score.
 * - Never fabricate scores from insufficient evidence.
 * - Never treat engagement/participation alone as proof of academic improvement.
 * - Never claim causal effectiveness solely from pre/post score improvement.
 */

export const INTERVENTION_FRAMEWORK_VERSION = 'v1.0.0';

export const DEFAULT_PRIORITY_WEIGHTS: InterventionPriorityWeights = {
  severity: 30,
  academicImpact: 25,
  urgency: 15,
  evidenceStrength: 15,
  persistence: 10,
  feasibility: 5,
};

export const DEFAULT_PRIORITY_THRESHOLDS: InterventionPriorityThresholds = {
  criticalMin: 80,
  highMin: 60,
  moderateMin: 40,
};

export const DEFAULT_EFFECTIVENESS_WEIGHTS: InterventionEffectivenessWeights = {
  academicOutcome: 40,
  competencyBehaviour: 25,
  objectiveAchievement: 20,
  sustainability: 10,
  engagement: 5,
};

export const DEFAULT_EFFECTIVENESS_THRESHOLDS: InterventionEffectivenessThresholds = {
  highlyEffectiveMin: 85,
  effectiveMin: 70,
  partiallyEffectiveMin: 50,
};

export const DEFAULT_SELECTION_MAPPING: InterventionSelectionMappingEntry[] = [
  {
    key: 'poor_competency_mastery',
    label: 'Poor competency mastery',
    interventionTypes: ['revision_plan', 'academic_support'],
    strategySummary: 'Targeted learning, prerequisite lessons, practice questions, and competency reassessment.',
    measurementWindowDays: 21,
  },
  {
    key: 'declining_academic_performance',
    label: 'Declining academic performance',
    interventionTypes: ['recovery_plan', 'revision_plan'],
    strategySummary: 'Academic recovery plan, targeted revision, and additional graded assessment.',
    measurementWindowDays: 28,
  },
  {
    key: 'poor_consistency',
    label: 'Poor consistency',
    interventionTypes: ['accountability_challenge', 'pod_support'],
    strategySummary: 'Study schedule adjustment, accountability check-ins, and structured study reminders.',
    measurementWindowDays: 14,
  },
  {
    key: 'weak_examination_readiness',
    label: 'Weak examination readiness',
    interventionTypes: ['revision_plan', 'live_intervention'],
    strategySummary: 'Topic-by-topic revision, practice examinations, and focused exam preparation.',
    measurementWindowDays: 21,
  },
  {
    key: 'poor_study_discipline',
    label: 'Poor study discipline',
    interventionTypes: ['accountability_challenge', 'coaching'],
    strategySummary: 'Commitment adjustment, realistic weekly study planning, and structured follow-up.',
    measurementWindowDays: 14,
  },
  {
    key: 'possible_burnout',
    label: 'Possible burnout',
    interventionTypes: ['coaching', 'academic_support'],
    strategySummary: 'Workload review, supportive check-in, and appropriate student-support referral.',
    measurementWindowDays: 14,
  },
  {
    key: 'failed_previous_intervention',
    label: 'Failed previous intervention',
    interventionTypes: ['coaching', 'live_intervention'],
    strategySummary: 'Reassess underlying diagnosis with Academic Coach and select an alternative strategy.',
    measurementWindowDays: 21,
  },
  {
    key: 'strong_performance_and_mastery',
    label: 'Strong academic performance and mastery',
    interventionTypes: ['academic_support', 'pod_support'],
    strategySummary: 'Advanced learning activities, stretch projects, and additional academic challenges.',
    measurementWindowDays: 28,
  },
];

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp100(value: number): number {
  return Math.min(100, Math.max(0, value));
}

export function sumWeights(weights: Record<string, number>): number {
  return round1(Object.values(weights).reduce((acc, v) => acc + (Number.isFinite(v) ? v : 0), 0));
}

export function validateWeightsSum100(weights: Record<string, number>): {
  valid: boolean;
  total: number;
  message: string;
} {
  const values = Object.values(weights);
  if (values.some((v) => !Number.isFinite(v) || v < 0 || v > 100)) {
    return {
      valid: false,
      total: sumWeights(weights),
      message: 'Every weight must be between 0% and 100%.',
    };
  }
  const total = sumWeights(weights);
  if (Math.abs(total - 100) > 0.01) {
    return {
      valid: false,
      total,
      message: `Weights must total exactly 100% (currently ${total}%).`,
    };
  }
  return { valid: true, total, message: 'Weights total 100%.' };
}

// --- 1. INTERVENTION PRIORITY SCORE (Process 1) ---

export interface InterventionPriorityInput {
  /** Normalized 0–100 component scores, or null when missing. */
  severity: number | null | undefined;
  academicImpact: number | null | undefined;
  urgency: number | null | undefined;
  evidenceStrength: number | null | undefined;
  persistence: number | null | undefined;
  feasibility: number | null | undefined;
  /** Distinct evidence source IDs supporting the assessment (to guard against double-counting). */
  evidenceSources?: string[];
  /** Explicit evidence gate: false forces Insufficient Evidence. */
  hasSufficientEvidence?: boolean;
}

export interface InterventionPriorityResult {
  frameworkVersion: string;
  status: 'MEASURED' | 'INSUFFICIENT_EVIDENCE';
  score: number | null;
  band: InterventionPriorityBand;
  availableWeightPct: number;
  evidenceCoveragePct: number;
  components: Array<{ key: string; label: string; weightPct: number; value: number | null; weightedContribution: number | null }>;
  distinctEvidenceCount: number;
  explanation: string;
  disclosures: string[];
}

export function computeInterventionPriorityScore(
  input: InterventionPriorityInput,
  options?: {
    weights?: InterventionPriorityWeights;
    thresholds?: InterventionPriorityThresholds;
    minCoveragePct?: number;
  },
): InterventionPriorityResult {
  const weights = options?.weights ?? DEFAULT_PRIORITY_WEIGHTS;
  const thresholds = options?.thresholds ?? DEFAULT_PRIORITY_THRESHOLDS;
  const minCoveragePct = options?.minCoveragePct ?? 60;

  const weightCheck = validateWeightsSum100(weights as unknown as Record<string, number>);
  if (!weightCheck.valid) {
    throw new Error(`Invalid intervention priority weights: ${weightCheck.message}`);
  }

  const distinctSources = new Set((input.evidenceSources ?? []).map((s) => s.trim()).filter(Boolean));
  const disclosures = [
    'Intervention Priority is distinct from Academic Risk (vulnerability) and Academic Priority (issue ranking).',
    'Operational v1.0 weights pending empirical validation with real intervention outcomes.',
  ];

  const entries: Array<{ key: keyof InterventionPriorityWeights; label: string; value: number | null | undefined }> = [
    { key: 'severity', label: 'Severity of academic problem', value: input.severity },
    { key: 'academicImpact', label: 'Impact on academic progression', value: input.academicImpact },
    { key: 'urgency', label: 'Urgency and time sensitivity', value: input.urgency },
    { key: 'evidenceStrength', label: 'Strength of supporting evidence', value: input.evidenceStrength },
    { key: 'persistence', label: 'Persistence of the problem', value: input.persistence },
    { key: 'feasibility', label: 'Suitability and feasibility of intervention', value: input.feasibility },
  ];

  const valid = entries.filter(
    (e): e is { key: keyof InterventionPriorityWeights; label: string; value: number } =>
      typeof e.value === 'number' && Number.isFinite(e.value),
  );
  const availableWeightPct = round1(valid.reduce((acc, e) => acc + weights[e.key], 0));
  const evidenceCoveragePct = availableWeightPct;

  const components = entries.map((e) => {
    const isValid = typeof e.value === 'number' && Number.isFinite(e.value);
    const val = isValid ? round1(clamp100(e.value as number)) : null;
    const w = weights[e.key];
    return {
      key: e.key,
      label: e.label,
      weightPct: w,
      value: val,
      weightedContribution: val !== null ? round1(val * (w / 100)) : null,
    };
  });

  if (
    input.hasSufficientEvidence === false ||
    valid.length < 3 ||
    availableWeightPct < minCoveragePct
  ) {
    return {
      frameworkVersion: INTERVENTION_FRAMEWORK_VERSION,
      status: 'INSUFFICIENT_EVIDENCE',
      score: null,
      band: 'Insufficient Evidence',
      availableWeightPct,
      evidenceCoveragePct,
      components,
      distinctEvidenceCount: distinctSources.size,
      explanation: `Insufficient Evidence to calculate Intervention Priority (${availableWeightPct}% weight coverage across ${valid.length}/6 dimensions; minimum ${minCoveragePct}% and 3 dimensions required).`,
      disclosures,
    };
  }

  // Exact formula normalized over available weight when partial (never substitutes zero for missing inputs)
  const rawScore =
    valid.reduce((acc, e) => acc + clamp100(e.value) * weights[e.key], 0) / availableWeightPct;
  const score = round1(clamp100(rawScore));

  let band: InterventionPriorityBand = 'Low';
  if (score >= thresholds.criticalMin) band = 'Critical';
  else if (score >= thresholds.highMin) band = 'High';
  else if (score >= thresholds.moderateMin) band = 'Moderate';

  if (availableWeightPct < 100) {
    disclosures.push(`Evidence coverage is ${availableWeightPct}% (missing components redistributed proportionally, never treated as zero).`);
  }

  return {
    frameworkVersion: INTERVENTION_FRAMEWORK_VERSION,
    status: 'MEASURED',
    score,
    band,
    availableWeightPct,
    evidenceCoveragePct,
    components,
    distinctEvidenceCount: distinctSources.size,
    explanation: `Intervention Priority Score ${score}/100 (${band}) across ${valid.length}/6 weighted dimensions.`,
    disclosures,
  };
}

// --- 2 & 5. INTERVENTION SELECTION ENGINE & ADAPTATION (Processes 2 & 5) ---

export interface InterventionSelectionContext {
  triggeringSignal: InterventionSignalType;
  academicState: InterventionAcademicStateSnapshot;
  competencyGaps?: string[];
  academicGoal?: string;
  courseContext?: string;
  examContext?: string;
  currentWorkloadLevel?: 'low' | 'moderate' | 'high' | 'overloaded';
  studentPreferences?: string[];
  accessibilityNeeds?: string[];
  coachAvailable?: boolean;
  /** True when the student has strong performance + mastery (triggers enrichment mapping). */
  isStrongPerformanceAndMastery?: boolean;
}

export interface HistoryAdaptationSummary {
  totalCompletedCount: number;
  successfulTypes: InterventionType[];
  ineffectiveTypes: InterventionType[];
  studentDeclinedTypes: InterventionType[];
  sampleSizeAdequateForPattern: boolean;
  summary: string;
  disclosure: string;
}

export function summarizeInterventionHistoryAdaptation(
  history: Pick<InterventionRecord, 'interventionType' | 'signalType' | 'outcomeClassification' | 'effectivenessScore'>[],
  targetSignal?: InterventionSignalType,
): HistoryAdaptationSummary {
  const relevant = targetSignal
    ? history.filter((h) => h.signalType === targetSignal && h.outcomeClassification)
    : history.filter((h) => h.outcomeClassification);

  const successfulSet = new Set<InterventionType>();
  const ineffectiveSet = new Set<InterventionType>();
  const declinedSet = new Set<InterventionType>();

  for (const h of relevant) {
    if (
      h.outcomeClassification === 'successful' ||
      h.outcomeClassification === 'partially_successful'
    ) {
      successfulSet.add(h.interventionType);
    } else if (
      h.outcomeClassification === 'unsuccessful' ||
      h.outcomeClassification === 'no_measurable_change' ||
      h.outcomeClassification === 'deteriorated'
    ) {
      ineffectiveSet.add(h.interventionType);
    } else if (h.outcomeClassification === 'student_declined') {
      declinedSet.add(h.interventionType);
    }
  }

  const totalCompletedCount = relevant.length;
  const sampleSizeAdequateForPattern = totalCompletedCount >= 3;

  const summary =
    totalCompletedCount === 0
      ? 'No prior completed interventions recorded for comparable signals yet.'
      : `Reviewed ${totalCompletedCount} comparable prior outcome(s): ${successfulSet.size} effective type(s), ${ineffectiveSet.size} ineffective type(s), ${declinedSet.size} declined type(s).`;

  return {
    totalCompletedCount,
    successfulTypes: [...successfulSet],
    ineffectiveTypes: [...ineffectiveSet],
    studentDeclinedTypes: [...declinedSet],
    sampleSizeAdequateForPattern,
    summary,
    disclosure: sampleSizeAdequateForPattern
      ? 'Historical outcomes guide future selection as evidence — not proof that an intervention will work for every student.'
      : 'Small historical sample size (<3 outcomes); treat adaptation signals cautiously and review with an Academic Coach.',
  };
}

export interface InterventionSelectionResult {
  frameworkVersion: string;
  scenarioKey: InterventionSelectionScenarioKey;
  recommendedType: InterventionType;
  alternativeTypes: InterventionType[];
  strategySummary: string;
  recommendedAction: string;
  measurementWindowDays: number;
  requiresHumanReview: boolean;
  blockedRepeatedTypes: InterventionType[];
  rationale: string;
  adaptationNote: string;
  disclosures: string[];
}

function mapSignalToScenario(context: InterventionSelectionContext): InterventionSelectionScenarioKey {
  if (context.isStrongPerformanceAndMastery) return 'strong_performance_and_mastery';
  if (context.triggeringSignal === 'potential_overload' || context.academicState.burnoutRiskBand === 'High') {
    return 'possible_burnout';
  }
  if (context.triggeringSignal === 'low_mastery') return 'poor_competency_mastery';
  if (context.triggeringSignal === 'academic_decline' || context.triggeringSignal === 'missed_assignments') {
    return 'declining_academic_performance';
  }
  if (context.triggeringSignal === 'low_consistency') return 'poor_consistency';
  if (context.triggeringSignal === 'exam_readiness') return 'weak_examination_readiness';
  if (context.triggeringSignal === 'poor_attendance') return 'poor_study_discipline';
  return 'declining_academic_performance';
}

export function selectInterventionForStudent(
  context: InterventionSelectionContext,
  history: Pick<InterventionRecord, 'interventionType' | 'signalType' | 'outcomeClassification' | 'effectivenessScore'>[] = [],
  options?: {
    mapping?: InterventionSelectionMappingEntry[];
    repeatPolicy?: InterventionRepeatPolicy;
  },
): InterventionSelectionResult {
  const mapping = options?.mapping ?? DEFAULT_SELECTION_MAPPING;
  const repeatPolicy = options?.repeatPolicy ?? 'block_repeat_without_review';
  const adaptation = summarizeInterventionHistoryAdaptation(history, context.triggeringSignal);

  let scenarioKey = mapSignalToScenario(context);
  const initialEntry =
    mapping.find((m) => m.key === scenarioKey) ??
    DEFAULT_SELECTION_MAPPING.find((m) => m.key === scenarioKey)!;

  let blockedRepeatedTypes: InterventionType[] = [];
  let candidateTypes = [...initialEntry.interventionTypes];
  let requiresHumanReview = scenarioKey === 'possible_burnout' || scenarioKey === 'poor_competency_mastery';
  const adaptationParts: string[] = [adaptation.summary];

  // Adaptation rule: never repeatedly prescribe ineffective interventions without review
  if (repeatPolicy !== 'allow_after_cooldown' && adaptation.ineffectiveTypes.length > 0) {
    blockedRepeatedTypes = candidateTypes.filter((t) => adaptation.ineffectiveTypes.includes(t));
    const remaining = candidateTypes.filter(
      (t) => !adaptation.ineffectiveTypes.includes(t) && !adaptation.studentDeclinedTypes.includes(t),
    );
    if (remaining.length > 0) {
      candidateTypes = remaining;
      adaptationParts.push(
        `Excluded previously ineffective type(s): ${blockedRepeatedTypes.map((t) => INTERVENTION_TYPE_LABELS[t]).join(', ')}.`,
      );
    } else {
      // All default strategies failed previously -> switch to failed_previous_intervention diagnosis reassessment
      scenarioKey = 'failed_previous_intervention';
      const fallbackEntry =
        mapping.find((m) => m.key === 'failed_previous_intervention') ??
        DEFAULT_SELECTION_MAPPING.find((m) => m.key === 'failed_previous_intervention')!;
      candidateTypes = fallbackEntry.interventionTypes.filter(
        (t) => !adaptation.ineffectiveTypes.includes(t),
      );
      if (candidateTypes.length === 0) {
        candidateTypes = ['coaching'];
      }
      requiresHumanReview = true;
      adaptationParts.push(
        'All primary options were previously ineffective — switched to diagnostic reassessment and Academic Coach review.',
      );
    }
  }

  // Respect student-declined types where possible
  const nonDeclined = candidateTypes.filter((t) => !adaptation.studentDeclinedTypes.includes(t));
  if (nonDeclined.length > 0) {
    candidateTypes = nonDeclined;
  }

  // Prefer previously successful strategy for comparable gaps if eligible
  const preferredEffective = candidateTypes.find((t) => adaptation.successfulTypes.includes(t));
  if (preferredEffective) {
    candidateTypes = [
      preferredEffective,
      ...candidateTypes.filter((t) => t !== preferredEffective),
    ];
    adaptationParts.push(
      `Prioritized ${INTERVENTION_TYPE_LABELS[preferredEffective]} based on comparable prior success.`,
    );
  }

  // Coach availability & workload safeguards
  if (context.coachAvailable === false && candidateTypes.includes('coaching') && candidateTypes.length > 1) {
    candidateTypes = candidateTypes.filter((t) => t !== 'coaching');
    adaptationParts.push('Academic Coach currently unavailable — selected self-guided/peer alternative pending coach slot.');
  } else if (context.currentWorkloadLevel === 'overloaded' && scenarioKey !== 'possible_burnout') {
    requiresHumanReview = true;
    adaptationParts.push('Student workload is overloaded — flagged for commitment review before adding extra tasks.');
  }

  const resolvedEntry =
    mapping.find((m) => m.key === scenarioKey) ??
    DEFAULT_SELECTION_MAPPING.find((m) => m.key === scenarioKey)!;

  const recommendedType = candidateTypes[0] ?? resolvedEntry.interventionTypes[0];
  const alternativeTypes = candidateTypes.slice(1);

  const contextDetails: string[] = [];
  if (context.competencyGaps && context.competencyGaps.length > 0) {
    contextDetails.push(`competency gaps: ${context.competencyGaps.join(', ')}`);
  }
  if (context.courseContext) contextDetails.push(`course: ${context.courseContext}`);
  if (context.examContext) contextDetails.push(`exam: ${context.examContext}`);
  if (context.academicGoal) contextDetails.push(`goal: ${context.academicGoal}`);
  if (context.accessibilityNeeds && context.accessibilityNeeds.length > 0) {
    contextDetails.push(`accessibility accommodations: ${context.accessibilityNeeds.join(', ')}`);
  }
  if (context.studentPreferences && context.studentPreferences.length > 0) {
    contextDetails.push(`preferences: ${context.studentPreferences.join(', ')}`);
  }

  const rationale = `Selected ${INTERVENTION_TYPE_LABELS[recommendedType]} for "${resolvedEntry.label}" (${resolvedEntry.strategySummary})${
    contextDetails.length > 0 ? ` Considering ${contextDetails.join('; ')}.` : ''
  }`;

  return {
    frameworkVersion: INTERVENTION_FRAMEWORK_VERSION,
    scenarioKey,
    recommendedType,
    alternativeTypes,
    strategySummary: resolvedEntry.strategySummary,
    recommendedAction:
      context.currentWorkloadLevel === 'overloaded'
        ? `${resolvedEntry.strategySummary} Adjust workload commitments first to prevent overload.`
        : resolvedEntry.strategySummary,
    measurementWindowDays: resolvedEntry.measurementWindowDays,
    requiresHumanReview,
    blockedRepeatedTypes,
    rationale,
    adaptationNote: adaptationParts.join(' '),
    disclosures: [
      adaptation.disclosure,
      'Intervention selection is separate from Intervention Priority scoring and Effectiveness evaluation.',
    ],
  };
}

// --- 3. INTERVENTION EFFECTIVENESS SCORE (Process 3) ---

export interface InterventionEffectivenessInput {
  /** Normalized 0–100 pre/post improvement scores, or null when post-evidence is missing. */
  academicOutcomeImprovement: number | null | undefined;
  competencyBehaviourImprovement: number | null | undefined;
  objectiveAchievement: number | null | undefined;
  sustainability: number | null | undefined;
  engagement: number | null | undefined;
  /** Must be true to ensure unrelated pre/post measurements are never compared. */
  hasComparablePrePostEvidence: boolean;
  measurementWindowDays?: number;
}

export interface InterventionEffectivenessResult {
  frameworkVersion: string;
  status: 'EVALUATED' | 'NOT_YET_EVALUATED';
  score: number | null;
  band: InterventionEffectivenessBand;
  availableWeightPct: number;
  measurementWindowDays: number | null;
  causalClaimAllowed: false;
  components: Array<{ key: string; label: string; weightPct: number; value: number | null; weightedContribution: number | null }>;
  explanation: string;
  disclosures: string[];
}

export function computeInterventionEffectivenessScore(
  input: InterventionEffectivenessInput,
  options?: {
    weights?: InterventionEffectivenessWeights;
    thresholds?: InterventionEffectivenessThresholds;
  },
): InterventionEffectivenessResult {
  const weights = options?.weights ?? DEFAULT_EFFECTIVENESS_WEIGHTS;
  const thresholds = options?.thresholds ?? DEFAULT_EFFECTIVENESS_THRESHOLDS;

  const weightCheck = validateWeightsSum100(weights as unknown as Record<string, number>);
  if (!weightCheck.valid) {
    throw new Error(`Invalid intervention effectiveness weights: ${weightCheck.message}`);
  }

  const disclosures = [
    'Do not claim causal effectiveness merely because a score improved after an intervention.',
    'Intervention participation/engagement is never accepted as proof of academic improvement.',
    'Operational v1.0 weights pending empirical validation with real intervention outcomes.',
  ];

  const entries: Array<{ key: keyof InterventionEffectivenessWeights; label: string; value: number | null | undefined }> = [
    { key: 'academicOutcome', label: 'Improvement in targeted academic outcome', value: input.academicOutcomeImprovement },
    { key: 'competencyBehaviour', label: 'Improvement in targeted competency or behaviour', value: input.competencyBehaviourImprovement },
    { key: 'objectiveAchievement', label: 'Achievement of intervention objective', value: input.objectiveAchievement },
    { key: 'sustainability', label: 'Sustainability of improvement', value: input.sustainability },
    { key: 'engagement', label: 'Student engagement with intervention', value: input.engagement },
  ];

  const components = entries.map((e) => {
    const isValid = typeof e.value === 'number' && Number.isFinite(e.value);
    const val = isValid ? round1(clamp100(e.value as number)) : null;
    const w = weights[e.key];
    return {
      key: e.key,
      label: e.label,
      weightPct: w,
      value: val,
      weightedContribution: val !== null ? round1(val * (w / 100)) : null,
    };
  });

  // Strict guard: engagement alone cannot prove effectiveness; must have comparable pre/post evidence
  const hasOutcomeOrCompetencyEvidence =
    (typeof input.academicOutcomeImprovement === 'number' && Number.isFinite(input.academicOutcomeImprovement)) ||
    (typeof input.competencyBehaviourImprovement === 'number' && Number.isFinite(input.competencyBehaviourImprovement)) ||
    (typeof input.objectiveAchievement === 'number' && Number.isFinite(input.objectiveAchievement));

  if (!input.hasComparablePrePostEvidence || !hasOutcomeOrCompetencyEvidence) {
    return {
      frameworkVersion: INTERVENTION_FRAMEWORK_VERSION,
      status: 'NOT_YET_EVALUATED',
      score: null,
      band: 'Not Yet Evaluated',
      availableWeightPct: 0,
      measurementWindowDays: input.measurementWindowDays ?? null,
      causalClaimAllowed: false,
      components,
      explanation: !input.hasComparablePrePostEvidence
        ? 'Not Yet Evaluated: comparable pre-intervention and post-intervention evidence is required (unrelated measurements cannot be compared).'
        : 'Not Yet Evaluated: participation/engagement alone cannot be scored as academic improvement. Post-intervention outcome, competency, or objective evidence is required.',
      disclosures,
    };
  }

  const valid = entries.filter(
    (e): e is { key: keyof InterventionEffectivenessWeights; label: string; value: number } =>
      typeof e.value === 'number' && Number.isFinite(e.value),
  );
  const availableWeightPct = round1(valid.reduce((acc, e) => acc + weights[e.key], 0));
  const rawScore =
    valid.reduce((acc, e) => acc + clamp100(e.value) * weights[e.key], 0) / availableWeightPct;
  const score = round1(clamp100(rawScore));

  let band: InterventionEffectivenessBand = 'Ineffective';
  if (score >= thresholds.highlyEffectiveMin) band = 'Highly Effective';
  else if (score >= thresholds.effectiveMin) band = 'Effective';
  else if (score >= thresholds.partiallyEffectiveMin) band = 'Partially Effective';

  if (availableWeightPct < 100) {
    disclosures.push(`Evaluated across ${availableWeightPct}% available evidence weight (missing weights redistributed proportionally).`);
  }

  return {
    frameworkVersion: INTERVENTION_FRAMEWORK_VERSION,
    status: 'EVALUATED',
    score,
    band,
    availableWeightPct,
    measurementWindowDays: input.measurementWindowDays ?? null,
    causalClaimAllowed: false,
    components,
    explanation: `Intervention Effectiveness Score ${score}/100 (${band}) across ${availableWeightPct}% available comparable evidence weight.`,
    disclosures,
  };
}

// --- 4. INTERVENTION OUTCOME CLASSIFICATION ---

export interface OutcomeClassificationResult {
  classification: InterventionOutcomeClassification;
  label: string;
  rationale: string;
  preState: InterventionAcademicStateSnapshot | null;
  postState: InterventionAcademicStateSnapshot | null;
  causalClaimAllowed: false;
}

export function classifyInterventionOutcome(params: {
  effectivenessResult: InterventionEffectivenessResult;
  preState?: InterventionAcademicStateSnapshot | null;
  postState?: InterventionAcademicStateSnapshot | null;
  studentDeclined?: boolean;
  abandoned?: boolean;
  /** Change in primary comparable metric (post - pre) in percentage points. */
  primaryMetricDeltaPp?: number | null;
}): OutcomeClassificationResult {
  const preState = params.preState ?? null;
  const postState = params.postState ?? null;

  let classification: InterventionOutcomeClassification;
  let rationale: string;

  if (params.studentDeclined) {
    classification = 'student_declined';
    rationale = 'Student explicitly declined the recommended intervention.';
  } else if (params.abandoned) {
    classification = 'abandoned';
    rationale = 'Intervention was started but abandoned before completion/evaluation.';
  } else if (params.effectivenessResult.status !== 'EVALUATED' || params.effectivenessResult.score === null) {
    classification = 'insufficient_evidence';
    rationale = params.effectivenessResult.explanation;
  } else if (typeof params.primaryMetricDeltaPp === 'number' && params.primaryMetricDeltaPp <= -3) {
    classification = 'deteriorated';
    rationale = `Targeted comparable metric deteriorated by ${round1(params.primaryMetricDeltaPp)} percentage points (Effectiveness ${params.effectivenessResult.score}/100).`;
  } else if (
    typeof params.primaryMetricDeltaPp === 'number' &&
    Math.abs(params.primaryMetricDeltaPp) < 2 &&
    params.effectivenessResult.score < 50
  ) {
    classification = 'no_measurable_change';
    rationale = `No measurable change detected (${round1(params.primaryMetricDeltaPp)} pp shift; Effectiveness ${params.effectivenessResult.score}/100).`;
  } else if (params.effectivenessResult.score >= 70) {
    classification = 'successful';
    rationale = `Intervention met its objective with Effectiveness ${params.effectivenessResult.score}/100 (${params.effectivenessResult.band}).`;
  } else if (params.effectivenessResult.score >= 50) {
    classification = 'partially_successful';
    rationale = `Partial progress achieved with Effectiveness ${params.effectivenessResult.score}/100 (${params.effectivenessResult.band}).`;
  } else {
    classification = 'unsuccessful';
    rationale = `Targeted objective was not achieved (Effectiveness ${params.effectivenessResult.score}/100 — ${params.effectivenessResult.band}).`;
  }

  return {
    classification,
    label: INTERVENTION_OUTCOME_LABELS[classification],
    rationale,
    preState,
    postState,
    causalClaimAllowed: false,
  };
}
