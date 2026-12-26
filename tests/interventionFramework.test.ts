import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_EFFECTIVENESS_WEIGHTS,
  DEFAULT_PRIORITY_WEIGHTS,
  DEFAULT_SELECTION_MAPPING,
  INTERVENTION_FRAMEWORK_VERSION,
  classifyInterventionOutcome,
  computeInterventionEffectivenessScore,
  computeInterventionPriorityScore,
  selectInterventionForStudent,
  summarizeInterventionHistoryAdaptation,
  validateWeightsSum100,
} from '../src/domain/interventionFramework.ts';
import { evaluateInterventionSignal } from '../src/domain/intelligenceEngine.ts';
import type { InterventionAcademicStateSnapshot, InterventionRecord } from '../src/types/domain.ts';

function makeSnapshot(overrides: Partial<InterventionAcademicStateSnapshot> = {}): InterventionAcademicStateSnapshot {
  return {
    capturedAtIso: '2026-12-01T10:00:00.000Z',
    performancePct: 58,
    masteryPct: 44,
    consistencyPct: 52,
    studyDisciplinePct: 55,
    examReadinessPct: 49,
    burnoutRiskBand: 'Low',
    academicRiskBand: 'Moderate',
    evidenceNote: 'Pre-intervention snapshot',
    ...overrides,
  };
}

test('Intervention Framework v1.0 default weights sum to 100% and reject invalid sums', () => {
  assert.equal(INTERVENTION_FRAMEWORK_VERSION, 'v1.0.0');
  assert.equal(validateWeightsSum100(DEFAULT_PRIORITY_WEIGHTS as unknown as Record<string, number>).valid, true);
  assert.equal(validateWeightsSum100(DEFAULT_EFFECTIVENESS_WEIGHTS as unknown as Record<string, number>).valid, true);
  assert.equal(DEFAULT_SELECTION_MAPPING.length, 8);

  // Reject 95% and 105%
  assert.equal(
    validateWeightsSum100({ ...DEFAULT_PRIORITY_WEIGHTS, severity: 25 }).valid,
    false,
  );
  assert.equal(
    validateWeightsSum100({ ...DEFAULT_PRIORITY_WEIGHTS, severity: 35 }).valid,
    false,
  );
  assert.throws(() =>
    computeInterventionPriorityScore(
      { severity: 80, academicImpact: 80, urgency: 80, evidenceStrength: 80, persistence: 80, feasibility: 80 },
      { weights: { ...DEFAULT_PRIORITY_WEIGHTS, severity: 25 } },
    ),
  );
  assert.throws(() =>
    computeInterventionEffectivenessScore(
      {
        academicOutcomeImprovement: 80,
        competencyBehaviourImprovement: 80,
        objectiveAchievement: 80,
        sustainability: 80,
        engagement: 80,
        hasComparablePrePostEvidence: true,
      },
      { weights: { ...DEFAULT_EFFECTIVENESS_WEIGHTS, engagement: 10 } },
    ),
  );
});

test('Priority Score exact formula, boundary checks, and Academic Risk independence', () => {
  // Exact weighted formula: (80*0.30)+(60*0.25)+(70*0.15)+(90*0.15)+(50*0.10)+(100*0.05) = 24+15+10.5+13.5+5+5 = 73
  const exact = computeInterventionPriorityScore({
    severity: 80,
    academicImpact: 60,
    urgency: 70,
    evidenceStrength: 90,
    persistence: 50,
    feasibility: 100,
    evidenceSources: ['rubric_eval_1', 'quiz_2', 'attendance_3'],
  });
  assert.equal(exact.status, 'MEASURED');
  assert.equal(exact.score, 73);
  assert.equal(exact.band, 'High');
  assert.equal(exact.distinctEvidenceCount, 3);
  assert.match(exact.disclosures[0], /distinct from Academic Risk/i);

  const uniform = (val: number) =>
    computeInterventionPriorityScore({
      severity: val,
      academicImpact: val,
      urgency: val,
      evidenceStrength: val,
      persistence: val,
      feasibility: val,
    }).band;

  assert.equal(uniform(80), 'Critical');
  assert.equal(uniform(79.9), 'High');
  assert.equal(uniform(60), 'High');
  assert.equal(uniform(59.9), 'Moderate');
  assert.equal(uniform(40), 'Moderate');
  assert.equal(uniform(39.9), 'Low');

  // Academic Risk score is not an accepted input and does not override priority scoring
  const priorityLow = computeInterventionPriorityScore({
    severity: 20,
    academicImpact: 20,
    urgency: 20,
    evidenceStrength: 20,
    persistence: 20,
    feasibility: 20,
  });
  assert.equal(priorityLow.band, 'Low');
});

test('Priority Score enforces Insufficient Evidence guards', () => {
  const explicitGate = computeInterventionPriorityScore({
    severity: 90,
    academicImpact: 90,
    urgency: 90,
    evidenceStrength: 90,
    persistence: 90,
    feasibility: 90,
    hasSufficientEvidence: false,
  });
  assert.equal(explicitGate.status, 'INSUFFICIENT_EVIDENCE');
  assert.equal(explicitGate.score, null);
  assert.equal(explicitGate.band, 'Insufficient Evidence');

  const tooFewDims = computeInterventionPriorityScore({
    severity: 80,
    academicImpact: 80,
    urgency: null,
    evidenceStrength: null,
    persistence: null,
    feasibility: null,
  });
  assert.equal(tooFewDims.status, 'INSUFFICIENT_EVIDENCE');
  assert.equal(tooFewDims.score, null);
  assert.equal(tooFewDims.band, 'Insufficient Evidence');
});

test('Effectiveness Score exact formula, boundary checks, non-causal invariant, and engagement guard', () => {
  const uniform = (val: number) =>
    computeInterventionEffectivenessScore({
      academicOutcomeImprovement: val,
      competencyBehaviourImprovement: val,
      objectiveAchievement: val,
      sustainability: val,
      engagement: val,
      hasComparablePrePostEvidence: true,
    });

  assert.equal(uniform(85).band, 'Highly Effective');
  assert.equal(uniform(84.9).band, 'Effective');
  assert.equal(uniform(70).band, 'Effective');
  assert.equal(uniform(69.9).band, 'Partially Effective');
  assert.equal(uniform(50).band, 'Partially Effective');
  assert.equal(uniform(49.9).band, 'Ineffective');
  assert.equal(uniform(85).causalClaimAllowed, false);

  // Engagement alone never proves effectiveness
  const engagementOnly = computeInterventionEffectivenessScore({
    academicOutcomeImprovement: null,
    competencyBehaviourImprovement: null,
    objectiveAchievement: null,
    sustainability: null,
    engagement: 100,
    hasComparablePrePostEvidence: true,
  });
  assert.equal(engagementOnly.status, 'NOT_YET_EVALUATED');
  assert.equal(engagementOnly.score, null);
  assert.equal(engagementOnly.band, 'Not Yet Evaluated');
  assert.equal(engagementOnly.causalClaimAllowed, false);

  // Non-comparable pre/post measurements are refused
  const nonComparable = computeInterventionEffectivenessScore({
    academicOutcomeImprovement: 95,
    competencyBehaviourImprovement: 90,
    objectiveAchievement: 90,
    sustainability: 85,
    engagement: 80,
    hasComparablePrePostEvidence: false,
  });
  assert.equal(nonComparable.status, 'NOT_YET_EVALUATED');
  assert.equal(nonComparable.score, null);
  assert.equal(nonComparable.causalClaimAllowed, false);
});

test('All 8 intervention outcome classifications are reachable and preserve pre/post snapshots', () => {
  const pre = makeSnapshot({ masteryPct: 45 });
  const post = makeSnapshot({ capturedAtIso: '2026-12-22T10:00:00.000Z', masteryPct: 78 });
  const mkEff = (val: number, comparable = true) =>
    computeInterventionEffectivenessScore({
      academicOutcomeImprovement: val,
      competencyBehaviourImprovement: val,
      objectiveAchievement: val,
      sustainability: val,
      engagement: val,
      hasComparablePrePostEvidence: comparable,
    });

  const c1 = classifyInterventionOutcome({ effectivenessResult: mkEff(80), preState: pre, postState: post, primaryMetricDeltaPp: 15 });
  assert.equal(c1.classification, 'successful');
  assert.deepEqual(c1.preState, pre);
  assert.deepEqual(c1.postState, post);
  assert.equal(c1.causalClaimAllowed, false);

  assert.equal(
    classifyInterventionOutcome({ effectivenessResult: mkEff(60), preState: pre, postState: post, primaryMetricDeltaPp: 5 }).classification,
    'partially_successful',
  );
  assert.equal(
    classifyInterventionOutcome({ effectivenessResult: mkEff(35), preState: pre, postState: post, primaryMetricDeltaPp: 3 }).classification,
    'unsuccessful',
  );
  assert.equal(
    classifyInterventionOutcome({ effectivenessResult: mkEff(30), preState: pre, postState: post, primaryMetricDeltaPp: 0.5 }).classification,
    'no_measurable_change',
  );
  assert.equal(
    classifyInterventionOutcome({ effectivenessResult: mkEff(75), preState: pre, postState: post, primaryMetricDeltaPp: -4 }).classification,
    'deteriorated',
  );
  assert.equal(
    classifyInterventionOutcome({ effectivenessResult: mkEff(90, false), preState: pre, postState: post }).classification,
    'insufficient_evidence',
  );
  assert.equal(
    classifyInterventionOutcome({ effectivenessResult: mkEff(80), preState: pre, postState: post, studentDeclined: true }).classification,
    'student_declined',
  );
  assert.equal(
    classifyInterventionOutcome({ effectivenessResult: mkEff(80), preState: pre, postState: post, abandoned: true }).classification,
    'abandoned',
  );
});

test('Selection Engine covers all 8 scenarios, blocks repeated ineffective types, and discloses small sample sizes', () => {
  const baseState = makeSnapshot();

  assert.equal(
    selectInterventionForStudent({ triggeringSignal: 'low_mastery', academicState: baseState }).scenarioKey,
    'poor_competency_mastery',
  );
  assert.equal(
    selectInterventionForStudent({ triggeringSignal: 'academic_decline', academicState: baseState }).scenarioKey,
    'declining_academic_performance',
  );
  assert.equal(
    selectInterventionForStudent({ triggeringSignal: 'low_consistency', academicState: baseState }).scenarioKey,
    'poor_consistency',
  );
  assert.equal(
    selectInterventionForStudent({ triggeringSignal: 'exam_readiness', academicState: baseState }).scenarioKey,
    'weak_examination_readiness',
  );
  assert.equal(
    selectInterventionForStudent({ triggeringSignal: 'poor_attendance', academicState: baseState }).scenarioKey,
    'poor_study_discipline',
  );
  assert.equal(
    selectInterventionForStudent({ triggeringSignal: 'potential_overload', academicState: baseState }).scenarioKey,
    'possible_burnout',
  );
  assert.equal(
    selectInterventionForStudent({
      triggeringSignal: 'low_mastery',
      academicState: baseState,
      isStrongPerformanceAndMastery: true,
    }).scenarioKey,
    'strong_performance_and_mastery',
  );

  // Repeat-blocking switches to failed_previous_intervention when all primary options failed
  const failedHistory: Pick<InterventionRecord, 'interventionType' | 'signalType' | 'outcomeClassification' | 'effectivenessScore'>[] = [
    { interventionType: 'revision_plan', signalType: 'low_mastery', outcomeClassification: 'unsuccessful', effectivenessScore: 32 },
    { interventionType: 'academic_support', signalType: 'low_mastery', outcomeClassification: 'no_measurable_change', effectivenessScore: 28 },
  ];
  const adapted = selectInterventionForStudent(
    { triggeringSignal: 'low_mastery', academicState: baseState },
    failedHistory,
  );
  assert.equal(adapted.scenarioKey, 'failed_previous_intervention');
  assert.equal(adapted.requiresHumanReview, true);
  assert.deepEqual(adapted.blockedRepeatedTypes.sort(), ['academic_support', 'revision_plan']);
  assert.match(adapted.disclosures[0], /Small historical sample size/i);

  const largerHistory = summarizeInterventionHistoryAdaptation(
    [
      ...failedHistory,
      { interventionType: 'coaching', signalType: 'low_mastery', outcomeClassification: 'successful', effectivenessScore: 81 },
    ],
    'low_mastery',
  );
  assert.equal(largerHistory.sampleSizeAdequateForPattern, true);
  assert.match(largerHistory.disclosure, /not proof/i);
});

test('12-step end-to-end acceptance workflow (detect -> validate -> priority -> select -> explain -> assign -> monitor -> post-evidence -> effectiveness -> classify -> audit -> adapt)', () => {
  // Step 1 & 2: Detect signal & validate sufficient evidence
  const signal = evaluateInterventionSignal({
    signalType: 'low_mastery',
    observedCount: 4,
    failingOrMissedCount: 3,
    minimumObservationsRequired: 2,
    riskThresholdCount: 2,
  });
  assert.equal(signal.outcome, 'risk_detected');

  // Step 3: Calculate Intervention Priority (independent of Academic Risk)
  const priority = computeInterventionPriorityScore({
    severity: 82,
    academicImpact: 78,
    urgency: 70,
    evidenceStrength: 88,
    persistence: 75,
    feasibility: 90,
    evidenceSources: ['rubric_eval_101', 'rubric_eval_102', 'practice_exam_1'],
  });
  assert.equal(priority.status, 'MEASURED');
  assert.equal(priority.band, 'High');

  // Step 4 & 5: Select intervention & explain rationale
  const preState = makeSnapshot({ masteryPct: 42, performancePct: 56 });
  const selection = selectInterventionForStudent({
    triggeringSignal: 'low_mastery',
    academicState: preState,
    competencyGaps: ['Regression diagnostics'],
    courseContext: 'Statistics 201',
    examContext: 'Final exam in 4 weeks',
    academicGoal: 'Reach 75% mastery threshold',
    currentWorkloadLevel: 'moderate',
    studentPreferences: ['worked examples'],
    accessibilityNeeds: ['captioned video'],
    coachAvailable: true,
  });
  assert.equal(selection.scenarioKey, 'poor_competency_mastery');
  assert.equal(selection.recommendedType, 'revision_plan');
  assert.match(selection.rationale, /Regression diagnostics/);
  assert.match(selection.rationale, /captioned video/);

  // Step 6 & 7: Assign/recommend & monitor completion (engagement tracked separately)
  const assignedRecord: InterventionRecord = {
    id: 'intv_test_001',
    userId: 'stu_001',
    studentName: 'Ada Student',
    cohortId: 'coh_001',
    ruleId: 'irule_001',
    ruleVersion: 1,
    signalType: 'low_mastery',
    detectionOutcome: 'risk_detected',
    interventionType: selection.recommendedType,
    evidenceSummary: '3/4 rubric evaluations below mastery threshold.',
    recommendedAction: selection.recommendedAction,
    requiresHumanReview: selection.requiresHumanReview,
    status: 'in_progress',
    interventionPriorityScore: priority.score,
    interventionPriorityBand: priority.band,
    priorityExplanation: priority.explanation,
    selectionRationale: selection.rationale,
    adaptationNote: selection.adaptationNote,
    measurementWindowDays: selection.measurementWindowDays,
    preInterventionState: preState,
    causalClaimAllowed: false,
    createdBy: 'admin_1',
    updatedBy: 'coach_1',
  };

  // Step 8 & 9: Collect comparable post-evidence & compute effectiveness
  const postState = makeSnapshot({
    capturedAtIso: '2026-12-22T12:00:00.000Z',
    masteryPct: 41,
    performancePct: 54,
    evidenceNote: 'Post-window comparable rubric reassessment',
  });
  const effectiveness = computeInterventionEffectivenessScore({
    academicOutcomeImprovement: 25,
    competencyBehaviourImprovement: 30,
    objectiveAchievement: 20,
    sustainability: 30,
    engagement: 90,
    hasComparablePrePostEvidence: true,
    measurementWindowDays: selection.measurementWindowDays,
  });
  assert.equal(effectiveness.status, 'EVALUATED');
  assert.equal(effectiveness.band, 'Ineffective');
  assert.equal(effectiveness.causalClaimAllowed, false);

  // Step 10 & 11: Classify outcome & preserve full audit/snapshot history
  const classified = classifyInterventionOutcome({
    effectivenessResult: effectiveness,
    preState: assignedRecord.preInterventionState,
    postState,
    primaryMetricDeltaPp: -1,
  });
  assert.equal(classified.classification, 'no_measurable_change');
  assert.deepEqual(classified.preState, preState);
  assert.deepEqual(classified.postState, postState);

  const closedRecord: InterventionRecord = {
    ...assignedRecord,
    status: 'in_review',
    postInterventionState: postState,
    effectivenessScore: effectiveness.score,
    effectivenessBand: effectiveness.band,
    outcomeClassification: classified.classification,
  };

  // Step 12: Use previous outcome to adapt the next recommendation (blocks failed revision_plan!)
  const nextSelection = selectInterventionForStudent(
    { triggeringSignal: 'low_mastery', academicState: postState, coachAvailable: true },
    [closedRecord],
  );
  assert.ok(nextSelection.blockedRepeatedTypes.includes('revision_plan'));
  assert.notEqual(nextSelection.recommendedType, 'revision_plan');
  assert.equal(nextSelection.recommendedType, 'academic_support');
  assert.match(nextSelection.adaptationNote, /Excluded previously ineffective/i);
});

test('firestore.rules enforces append-only immutable version snapshots for interventionRules', () => {
  const rulesText = fs.readFileSync('firestore.rules', 'utf8');
  const startIdx = rulesText.indexOf('match /interventionRules/{ruleId}');
  assert.ok(startIdx >= 0, 'interventionRules rule block must exist');
  const block = rulesText.slice(startIdx, startIdx + 1200);
  assert.match(block, /match \/versions\/\{versionId\}/);
  assert.match(block, /allow update, delete: if false;/);
  assert.match(block, /incoming\(\)\.ruleId == ruleId/);

  const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8'));
  assert.ok(blueprint.entities.InterventionRuleVersionSnapshot);
  assert.ok(blueprint.firestore['/interventionRules/{ruleId}/versions/{versionId}']);
});
