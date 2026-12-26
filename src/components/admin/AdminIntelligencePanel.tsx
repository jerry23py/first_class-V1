import { useCallback, useEffect, useState } from 'react';
import { Activity, ChevronDown, ChevronUp, History, RefreshCw, ShieldAlert, Sparkles, X } from 'lucide-react';
import {
  evaluateInterventionSignal,
  interventionRecordInputSchema,
  interventionRuleInputSchema,
  metricGovernanceInputSchema,
  type SignalEvaluationResult,
} from '../../domain/intelligenceEngine.ts';
import {
  DEFAULT_EFFECTIVENESS_THRESHOLDS,
  DEFAULT_EFFECTIVENESS_WEIGHTS,
  DEFAULT_PRIORITY_THRESHOLDS,
  DEFAULT_PRIORITY_WEIGHTS,
  DEFAULT_SELECTION_MAPPING,
  INTERVENTION_FRAMEWORK_VERSION,
  classifyInterventionOutcome,
  computeInterventionEffectivenessScore,
  computeInterventionPriorityScore,
  selectInterventionForStudent,
  validateWeightsSum100,
  type InterventionEffectivenessResult,
  type InterventionPriorityResult,
  type InterventionSelectionResult,
} from '../../domain/interventionFramework.ts';
import { METRIC_FRAMEWORK_VERSION, OFFICIAL_METRIC_FRAMEWORK_V1 } from '../../domain/metricFramework.ts';
import {
  createInterventionRecord,
  createInterventionRule,
  listInterventionRuleHistory,
  listInterventionRules,
  listInterventionsForCohort,
  listMetricVersionHistory,
  listRecentAiCoachLogsForAdmin,
  syncOfficialMetricFrameworkV1,
  updateInterventionRecord,
  updateInterventionRuleStatus,
  updateInterventionRuleVersion,
  updateMetricDefinition,
} from '../../services/intelligenceService.ts';
import { listMetricDefinitions } from '../../services/firestoreService.ts';
import { runCohortInterventionEvaluator } from '../../services/modulesService.ts';
import {
  INTERVENTION_OUTCOME_LABELS,
  INTERVENTION_SIGNAL_LABELS,
  INTERVENTION_STATUS_LABELS,
  INTERVENTION_TYPE_LABELS,
  MetricStatus,
  type AiCoachLog,
  type Cohort,
  type InterventionAcademicStateSnapshot,
  type InterventionEffectivenessThresholds,
  type InterventionEffectivenessWeights,
  type InterventionOutcomeClassification,
  type InterventionPriorityThresholds,
  type InterventionPriorityWeights,
  type InterventionRecord,
  type InterventionRepeatPolicy,
  type InterventionRule,
  type InterventionRuleApprovalStatus,
  type InterventionRuleVersionSnapshot,
  type InterventionSelectionMappingEntry,
  type InterventionSignalType,
  type InterventionStatus,
  type InterventionType,
  type MetricApprovalStatus,
  type MetricDefinition,
  type MetricValidationStatus,
  type MetricVersionSnapshot,
  type UserProfile,
} from '../../types/domain.ts';

function parseOptionalScore(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? Math.min(100, Math.max(0, num)) : null;
}

const REPEAT_POLICY_LABELS: Record<InterventionRepeatPolicy, string> = {
  block_repeat_without_review: 'Block repeat without review',
  allow_after_cooldown: 'Allow after cooldown',
  escalate_to_coach: 'Escalate to Academic Coach',
};

const RULE_APPROVAL_LABELS: Record<InterventionRuleApprovalStatus, string> = {
  draft_review: 'Draft review',
  proposed_v1: 'Proposed v1.0',
  approved: 'Approved',
  retired: 'Retired',
};

const EMPTY_RULE_FORM = () => ({
  title: '',
  signalType: 'missed_assignments' as InterventionSignalType,
  thresholdDescription: '',
  evidenceSource: 'submissions',
  cooldownDays: 7,
  reviewPeriodDays: 21,
  minimumEvidenceNote: 'At least 3 distinct evidence dimensions (60% weight coverage) required.',
  repeatPolicy: 'block_repeat_without_review' as InterventionRepeatPolicy,
  recipientRole: 'academic_coach',
  recommendedAction: '',
  escalationCriteria: '',
  closureCriteria: '',
  status: 'draft' as InterventionRule['status'],
  versionTag: INTERVENTION_FRAMEWORK_VERSION,
  approvalStatus: 'draft_review' as InterventionRuleApprovalStatus,
  defaultOutcomeClassification: 'insufficient_evidence' as InterventionOutcomeClassification,
  changeNote: '',
});

interface AdminIntelligencePanelProps {
  actor: UserProfile;
  cohorts: Cohort[];
  users: UserProfile[];
  onMetricsUpdated?: () => Promise<void>;
}

export function AdminIntelligencePanel({
  actor,
  cohorts,
  users,
  onMetricsUpdated,
}: AdminIntelligencePanelProps) {
  const [subTab, setSubTab] = useState<'metrics' | 'rules' | 'interventions'>('metrics');
  const [selectedCohortId, setSelectedCohortId] = useState(cohorts[0]?.id ?? '');

  const [metrics, setMetrics] = useState<MetricDefinition[]>([]);
  const [rules, setRules] = useState<InterventionRule[]>([]);
  const [interventions, setInterventions] = useState<InterventionRecord[]>([]);
  const [aiLogs, setAiLogs] = useState<AiCoachLog[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Metric editor & governance viewer
  const [editingMetric, setEditingMetric] = useState<MetricDefinition | null>(null);
  const [expandedMetricCode, setExpandedMetricCode] = useState<string | null>(null);
  const [historyMetricCode, setHistoryMetricCode] = useState<string | null>(null);
  const [versionHistory, setVersionHistory] = useState<MetricVersionSnapshot[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [metricForm, setMetricForm] = useState({
    name: '',
    category: '',
    status: MetricStatus.NOT_CONFIGURED as MetricStatus,
    versionTag: METRIC_FRAMEWORK_VERSION,
    approvalStatus: 'draft_review' as MetricApprovalStatus,
    validationStatus: 'provisional_pending_validation' as MetricValidationStatus,
    formulaSummary: '',
    inputFields: '',
    dataWindow: '',
    interpretationBands: '',
    missingDataPolicy: '',
    minimumEvidenceRule: '',
    limitations: '',
    missingDataLabel: 'Not yet available',
    ownerRole: '',
    changeNote: '',
  });

  // Rule creator / versioned governance editor (guided UI — no raw JSON)
  const [editingRule, setEditingRule] = useState<InterventionRule | null>(null);
  const [ruleForm, setRuleForm] = useState(EMPTY_RULE_FORM);
  const [priorityWeights, setPriorityWeights] = useState<InterventionPriorityWeights>({ ...DEFAULT_PRIORITY_WEIGHTS });
  const [priorityThresholds, setPriorityThresholds] = useState<InterventionPriorityThresholds>({ ...DEFAULT_PRIORITY_THRESHOLDS });
  const [effectivenessWeights, setEffectivenessWeights] = useState<InterventionEffectivenessWeights>({ ...DEFAULT_EFFECTIVENESS_WEIGHTS });
  const [effectivenessThresholds, setEffectivenessThresholds] = useState<InterventionEffectivenessThresholds>({ ...DEFAULT_EFFECTIVENESS_THRESHOLDS });
  const [selectionMapping, setSelectionMapping] = useState<InterventionSelectionMappingEntry[]>(() =>
    DEFAULT_SELECTION_MAPPING.map((entry) => ({ ...entry, interventionTypes: [...entry.interventionTypes] })),
  );
  const [historyRuleId, setHistoryRuleId] = useState<string | null>(null);
  const [ruleHistory, setRuleHistory] = useState<InterventionRuleVersionSnapshot[]>([]);
  const [loadingRuleHistory, setLoadingRuleHistory] = useState(false);

  // Signal evaluator preview (demonstrates §6.5 insufficient_information guard)
  const [evalInput, setEvalInput] = useState({
    signalType: 'missed_assignments' as InterventionSignalType,
    observedCount: 0,
    failingOrMissedCount: 0,
    minimumObservationsRequired: 2,
    riskThresholdCount: 1,
  });
  const [evalResult, setEvalResult] = useState<SignalEvaluationResult | null>(null);

  // 3-Process Intervention Workbench state (strictly separate processes)
  const [workbenchStep, setWorkbenchStep] = useState<'priority' | 'selection' | 'log'>('priority');
  const [priorityInput, setPriorityInput] = useState({
    severity: '75',
    academicImpact: '80',
    urgency: '70',
    evidenceStrength: '85',
    persistence: '65',
    feasibility: '90',
    evidenceSources: 'quiz_scores, rubric_evaluations, attendance_log',
    hasSufficientEvidence: true,
  });
  const [priorityResult, setPriorityResult] = useState<InterventionPriorityResult | null>(null);

  const [selectionInput, setSelectionInput] = useState({
    userId: '',
    signalType: 'low_mastery' as InterventionSignalType,
    performancePct: '58',
    masteryPct: '44',
    consistencyPct: '62',
    studyDisciplinePct: '60',
    examReadinessPct: '52',
    burnoutRiskBand: 'Low',
    academicRiskBand: 'Moderate',
    competencyGaps: '',
    academicGoal: '',
    courseContext: '',
    examContext: '',
    currentWorkloadLevel: 'moderate' as 'low' | 'moderate' | 'high' | 'overloaded',
    studentPreferences: '',
    accessibilityNeeds: '',
    coachAvailable: true,
    isStrongPerformanceAndMastery: false,
  });
  const [selectionResult, setSelectionResult] = useState<InterventionSelectionResult | null>(null);

  // Intervention record creator
  const [intvForm, setIntvForm] = useState({
    userId: '',
    ruleId: '',
    ruleVersion: undefined as number | undefined,
    signalType: 'missed_assignments' as InterventionSignalType,
    detectionOutcome: 'risk_detected' as InterventionRecord['detectionOutcome'],
    interventionType: 'coaching' as InterventionType,
    evidenceSummary: '',
    recommendedAction: '',
    requiresHumanReview: true,
    status: 'open' as InterventionStatus,
    reviewNote: '',
  });

  // Inline Outcome Evaluation drawer (Process 3 + Outcome Classification)
  const [evaluatingIntvId, setEvaluatingIntvId] = useState<string | null>(null);
  const [outcomeForm, setOutcomeForm] = useState({
    hasComparablePrePostEvidence: true,
    academicOutcomeImprovement: '',
    competencyBehaviourImprovement: '',
    objectiveAchievement: '',
    sustainability: '',
    engagement: '',
    postPerformancePct: '',
    postMasteryPct: '',
    postConsistencyPct: '',
    postStudyDisciplinePct: '',
    postExamReadinessPct: '',
    primaryMetricDeltaPp: '',
    studentDeclined: false,
    abandoned: false,
    reviewNote: '',
    outcomeEvidenceSummary: '',
  });
  const [outcomePreview, setOutcomePreview] = useState<{
    effectiveness: InterventionEffectivenessResult;
    outcome: ReturnType<typeof classifyInterventionOutcome>;
  } | null>(null);

  useEffect(() => {
    if (!selectedCohortId && cohorts.length > 0) {
      setSelectedCohortId(cohorts[0].id);
    }
  }, [cohorts, selectedCohortId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [mets, rls, logs] = await Promise.all([
        listMetricDefinitions(),
        listInterventionRules(),
        listRecentAiCoachLogsForAdmin(),
      ]);
      setMetrics(mets);
      setRules(rls);
      setAiLogs(logs);
      if (selectedCohortId) {
        setInterventions(await listInterventionsForCohort(selectedCohortId));
      } else {
        setInterventions([]);
      }
    } catch (err) {
      console.error('Failed to load Academic Intelligence data:', err);
      setErrorMsg('Unable to load intelligence definitions, rules, or logs.');
    } finally {
      setLoading(false);
    }
  }, [selectedCohortId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openMetricEditor = (m: MetricDefinition) => {
    setEditingMetric(m);
    setMetricForm({
      name: m.name,
      category: m.category,
      status: m.status,
      versionTag: m.versionTag ?? METRIC_FRAMEWORK_VERSION,
      approvalStatus: m.approvalStatus ?? 'draft_review',
      validationStatus: m.validationStatus ?? 'provisional_pending_validation',
      formulaSummary: m.formulaSummary ?? '',
      inputFields: m.inputFields ?? '',
      dataWindow: m.dataWindow ?? '',
      interpretationBands: m.interpretationBands ?? '',
      missingDataPolicy: m.missingDataPolicy ?? '',
      minimumEvidenceRule: m.minimumEvidenceRule ?? '',
      limitations: m.limitations ?? '',
      missingDataLabel: m.missingDataLabel,
      ownerRole: m.ownerRole,
      changeNote: '',
    });
  };

  const handleToggleVersionHistory = async (metricCode: string) => {
    if (historyMetricCode === metricCode) {
      setHistoryMetricCode(null);
      setVersionHistory([]);
      return;
    }
    setHistoryMetricCode(metricCode);
    setLoadingHistory(true);
    try {
      const snaps = await listMetricVersionHistory(metricCode);
      setVersionHistory(snaps);
    } catch (err) {
      console.error('Failed to load metric version history:', err);
      setErrorMsg('Unable to load version history for this metric.');
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleSyncFrameworkV1 = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await syncOfficialMetricFrameworkV1(actor.uid, actor.email);
      await loadData();
      if (onMetricsUpdated) await onMetricsUpdated();
      setNoticeMsg(
        `Framework ${METRIC_FRAMEWORK_VERSION} synced: ${res.created} created, ${res.updated} upgraded, ${res.skippedApprovedOrCurrent} preserved.`,
      );
    } catch (err) {
      console.error('Failed to sync official metric framework:', err);
      setErrorMsg('Could not sync Official Metric Framework v1.0.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMetric = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMetric) return;
    const parsed = metricGovernanceInputSchema.safeParse({
      ...metricForm,
      evidenceSources: editingMetric.evidenceSources,
      dependentDecisionRules: editingMetric.dependentDecisionRules,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid metric definition.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const ver = await updateMetricDefinition({
        code: editingMetric.code,
        ...parsed.data,
        status: parsed.data.status as MetricStatus,
        componentWeights: editingMetric.componentWeights,
        thresholds: editingMetric.thresholds,
        currentVersion: editingMetric.version ?? 0,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setEditingMetric(null);
      await loadData();
      if (onMetricsUpdated) await onMetricsUpdated();
      setNoticeMsg(`Saved "${parsed.data.name}" definition v${ver} with immutable version snapshot.`);
    } catch (err) {
      console.error('Failed to update metric definition:', err);
      setErrorMsg('Could not update metric definition.');
    } finally {
      setBusy(false);
    }
  };

  const resetRuleEditor = () => {
    setEditingRule(null);
    setRuleForm(EMPTY_RULE_FORM());
    setPriorityWeights({ ...DEFAULT_PRIORITY_WEIGHTS });
    setPriorityThresholds({ ...DEFAULT_PRIORITY_THRESHOLDS });
    setEffectivenessWeights({ ...DEFAULT_EFFECTIVENESS_WEIGHTS });
    setEffectivenessThresholds({ ...DEFAULT_EFFECTIVENESS_THRESHOLDS });
    setSelectionMapping(
      DEFAULT_SELECTION_MAPPING.map((entry) => ({ ...entry, interventionTypes: [...entry.interventionTypes] })),
    );
  };

  const openRuleVersionEditor = (rule: InterventionRule) => {
    setEditingRule(rule);
    setRuleForm({
      title: rule.title,
      signalType: rule.signalType,
      thresholdDescription: rule.thresholdDescription,
      evidenceSource: rule.evidenceSource,
      cooldownDays: rule.cooldownDays,
      reviewPeriodDays: rule.reviewPeriodDays ?? 21,
      minimumEvidenceNote: rule.minimumEvidenceNote ?? 'At least 3 distinct evidence dimensions (60% weight coverage) required.',
      repeatPolicy: rule.repeatPolicy ?? 'block_repeat_without_review',
      recipientRole: rule.recipientRole,
      recommendedAction: rule.recommendedAction,
      escalationCriteria: rule.escalationCriteria ?? '',
      closureCriteria: rule.closureCriteria ?? '',
      status: rule.status,
      versionTag: rule.versionTag ?? INTERVENTION_FRAMEWORK_VERSION,
      approvalStatus: rule.approvalStatus ?? 'draft_review',
      defaultOutcomeClassification: rule.defaultOutcomeClassification ?? 'insufficient_evidence',
      changeNote: '',
    });
    setPriorityWeights({ ...(rule.priorityWeights ?? DEFAULT_PRIORITY_WEIGHTS) });
    setPriorityThresholds({ ...(rule.priorityThresholds ?? DEFAULT_PRIORITY_THRESHOLDS) });
    setEffectivenessWeights({ ...(rule.effectivenessWeights ?? DEFAULT_EFFECTIVENESS_WEIGHTS) });
    setEffectivenessThresholds({ ...(rule.effectivenessThresholds ?? DEFAULT_EFFECTIVENESS_THRESHOLDS) });
    setSelectionMapping(
      (rule.selectionMapping && rule.selectionMapping.length > 0
        ? rule.selectionMapping
        : DEFAULT_SELECTION_MAPPING
      ).map((entry) => ({ ...entry, interventionTypes: [...entry.interventionTypes] })),
    );
  };

  const handleToggleRuleHistory = async (ruleId: string) => {
    if (historyRuleId === ruleId) {
      setHistoryRuleId(null);
      setRuleHistory([]);
      return;
    }
    setHistoryRuleId(ruleId);
    setLoadingRuleHistory(true);
    try {
      setRuleHistory(await listInterventionRuleHistory(ruleId));
    } catch (err) {
      console.error('Failed to load intervention rule history:', err);
      setErrorMsg('Unable to load version history for this intervention rule.');
    } finally {
      setLoadingRuleHistory(false);
    }
  };

  const priorityWeightCheck = validateWeightsSum100(priorityWeights as unknown as Record<string, number>);
  const effectivenessWeightCheck = validateWeightsSum100(effectivenessWeights as unknown as Record<string, number>);

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!priorityWeightCheck.valid) {
      setErrorMsg(`Priority weights invalid: ${priorityWeightCheck.message}`);
      return;
    }
    if (!effectivenessWeightCheck.valid) {
      setErrorMsg(`Effectiveness weights invalid: ${effectivenessWeightCheck.message}`);
      return;
    }
    const parsed = interventionRuleInputSchema.safeParse({
      ...ruleForm,
      cooldownDays: Number(ruleForm.cooldownDays),
      reviewPeriodDays: Number(ruleForm.reviewPeriodDays),
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid intervention rule.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      if (editingRule) {
        const nextVer = await updateInterventionRuleVersion({
          ruleId: editingRule.id,
          currentVersion: editingRule.version ?? 1,
          ...parsed.data,
          priorityWeights,
          priorityThresholds,
          effectivenessWeights,
          effectivenessThresholds,
          selectionMapping,
          actorUid: actor.uid,
          actorEmail: actor.email,
        });
        resetRuleEditor();
        setRules(await listInterventionRules());
        if (historyRuleId === editingRule.id) {
          setRuleHistory(await listInterventionRuleHistory(editingRule.id));
        }
        setNoticeMsg(`Saved "${parsed.data.title}" as immutable version v${nextVer}. Historical decisions remain preserved.`);
      } else {
        await createInterventionRule({
          ...parsed.data,
          priorityWeights,
          priorityThresholds,
          effectivenessWeights,
          effectivenessThresholds,
          selectionMapping,
          actorUid: actor.uid,
          actorEmail: actor.email,
        });
        resetRuleEditor();
        setRules(await listInterventionRules());
        setNoticeMsg(`Created intervention rule "${parsed.data.title}" v1 with immutable governance snapshot.`);
      }
    } catch (err) {
      console.error('Failed to save intervention rule:', err);
      setErrorMsg('Could not save intervention rule.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRule = async (rule: InterventionRule, status: InterventionRule['status']) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateInterventionRuleStatus({
        ruleId: rule.id,
        status,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setRules(await listInterventionRules());
      setNoticeMsg(`Updated rule "${rule.title}" to ${status}.`);
    } catch (err) {
      console.error('Failed to update rule status:', err);
      setErrorMsg('Could not update rule status.');
    } finally {
      setBusy(false);
    }
  };

  const activeRuleForSignal = (signal: InterventionSignalType): InterventionRule | undefined =>
    rules.find((r) => r.signalType === signal && r.status === 'active') ??
    rules.find((r) => r.signalType === signal);

  const handleComputePriority = () => {
    setErrorMsg(null);
    const matchingRule = activeRuleForSignal(selectionInput.signalType);
    try {
      const res = computeInterventionPriorityScore(
        {
          severity: parseOptionalScore(priorityInput.severity),
          academicImpact: parseOptionalScore(priorityInput.academicImpact),
          urgency: parseOptionalScore(priorityInput.urgency),
          evidenceStrength: parseOptionalScore(priorityInput.evidenceStrength),
          persistence: parseOptionalScore(priorityInput.persistence),
          feasibility: parseOptionalScore(priorityInput.feasibility),
          evidenceSources: priorityInput.evidenceSources
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          hasSufficientEvidence: priorityInput.hasSufficientEvidence,
        },
        matchingRule?.priorityWeights || matchingRule?.priorityThresholds
          ? {
              weights: matchingRule.priorityWeights,
              thresholds: matchingRule.priorityThresholds,
            }
          : undefined,
      );
      setPriorityResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to compute priority score.');
    }
  };

  const buildPreStateSnapshot = (): InterventionAcademicStateSnapshot => ({
    capturedAtIso: new Date().toISOString(),
    performancePct: parseOptionalScore(selectionInput.performancePct),
    masteryPct: parseOptionalScore(selectionInput.masteryPct),
    consistencyPct: parseOptionalScore(selectionInput.consistencyPct),
    studyDisciplinePct: parseOptionalScore(selectionInput.studyDisciplinePct),
    examReadinessPct: parseOptionalScore(selectionInput.examReadinessPct),
    burnoutRiskBand: selectionInput.burnoutRiskBand,
    academicRiskBand: selectionInput.academicRiskBand,
    evidenceNote: 'Captured via guided 3-process intervention workbench.',
  });

  const handleRunSelectionEngine = () => {
    setErrorMsg(null);
    const matchingRule = activeRuleForSignal(selectionInput.signalType);
    const studentHistory = selectionInput.userId
      ? interventions.filter((i) => i.userId === selectionInput.userId)
      : [];
    const res = selectInterventionForStudent(
      {
        triggeringSignal: selectionInput.signalType,
        academicState: buildPreStateSnapshot(),
        competencyGaps: selectionInput.competencyGaps.split(',').map((s) => s.trim()).filter(Boolean),
        academicGoal: selectionInput.academicGoal.trim() || undefined,
        courseContext: selectionInput.courseContext.trim() || undefined,
        examContext: selectionInput.examContext.trim() || undefined,
        currentWorkloadLevel: selectionInput.currentWorkloadLevel,
        studentPreferences: selectionInput.studentPreferences.split(',').map((s) => s.trim()).filter(Boolean),
        accessibilityNeeds: selectionInput.accessibilityNeeds.split(',').map((s) => s.trim()).filter(Boolean),
        coachAvailable: selectionInput.coachAvailable,
        isStrongPerformanceAndMastery: selectionInput.isStrongPerformanceAndMastery,
      },
      studentHistory,
      {
        mapping: matchingRule?.selectionMapping,
        repeatPolicy: matchingRule?.repeatPolicy,
      },
    );
    setSelectionResult(res);
    setIntvForm((prev) => ({
      ...prev,
      userId: selectionInput.userId || prev.userId,
      ruleId: matchingRule?.id ?? prev.ruleId,
      ruleVersion: matchingRule?.version ?? prev.ruleVersion,
      signalType: selectionInput.signalType,
      interventionType: res.recommendedType,
      recommendedAction: res.recommendedAction,
      requiresHumanReview: res.requiresHumanReview,
    }));
  };

  const openOutcomeEvaluator = (rec: InterventionRecord) => {
    if (evaluatingIntvId === rec.id) {
      setEvaluatingIntvId(null);
      setOutcomePreview(null);
      return;
    }
    setEvaluatingIntvId(rec.id);
    setOutcomePreview(null);
    setOutcomeForm({
      hasComparablePrePostEvidence: true,
      academicOutcomeImprovement: '',
      competencyBehaviourImprovement: '',
      objectiveAchievement: '',
      sustainability: '',
      engagement: '',
      postPerformancePct: rec.postInterventionState?.performancePct?.toString() ?? '',
      postMasteryPct: rec.postInterventionState?.masteryPct?.toString() ?? '',
      postConsistencyPct: rec.postInterventionState?.consistencyPct?.toString() ?? '',
      postStudyDisciplinePct: rec.postInterventionState?.studyDisciplinePct?.toString() ?? '',
      postExamReadinessPct: rec.postInterventionState?.examReadinessPct?.toString() ?? '',
      primaryMetricDeltaPp: '',
      studentDeclined: rec.outcomeClassification === 'student_declined',
      abandoned: rec.outcomeClassification === 'abandoned',
      reviewNote: rec.reviewNote ?? '',
      outcomeEvidenceSummary: rec.outcomeEvidenceSummary ?? '',
    });
  };

  const computeOutcomePreviewForRecord = (rec: InterventionRecord) => {
    const linkedRule = rules.find((r) => r.id === rec.ruleId) ?? activeRuleForSignal(rec.signalType);
    const effectiveness = computeInterventionEffectivenessScore(
      {
        academicOutcomeImprovement: parseOptionalScore(outcomeForm.academicOutcomeImprovement),
        competencyBehaviourImprovement: parseOptionalScore(outcomeForm.competencyBehaviourImprovement),
        objectiveAchievement: parseOptionalScore(outcomeForm.objectiveAchievement),
        sustainability: parseOptionalScore(outcomeForm.sustainability),
        engagement: parseOptionalScore(outcomeForm.engagement),
        hasComparablePrePostEvidence: outcomeForm.hasComparablePrePostEvidence,
        measurementWindowDays: rec.measurementWindowDays ?? linkedRule?.reviewPeriodDays ?? 21,
      },
      linkedRule?.effectivenessWeights || linkedRule?.effectivenessThresholds
        ? {
            weights: linkedRule.effectivenessWeights,
            thresholds: linkedRule.effectivenessThresholds,
          }
        : undefined,
    );
    const postState: InterventionAcademicStateSnapshot = {
      capturedAtIso: new Date().toISOString(),
      performancePct: parseOptionalScore(outcomeForm.postPerformancePct),
      masteryPct: parseOptionalScore(outcomeForm.postMasteryPct),
      consistencyPct: parseOptionalScore(outcomeForm.postConsistencyPct),
      studyDisciplinePct: parseOptionalScore(outcomeForm.postStudyDisciplinePct),
      examReadinessPct: parseOptionalScore(outcomeForm.postExamReadinessPct),
      evidenceNote: outcomeForm.outcomeEvidenceSummary.trim() || 'Post-intervention evaluation snapshot.',
    };
    const deltaRaw = outcomeForm.primaryMetricDeltaPp.trim();
    const deltaNum = deltaRaw !== '' && Number.isFinite(Number(deltaRaw)) ? Number(deltaRaw) : null;
    const outcome = classifyInterventionOutcome({
      effectivenessResult: effectiveness,
      preState: rec.preInterventionState ?? null,
      postState,
      studentDeclined: outcomeForm.studentDeclined,
      abandoned: outcomeForm.abandoned,
      primaryMetricDeltaPp: deltaNum,
    });
    return { effectiveness, outcome, postState };
  };

  const handleSaveOutcomeEvaluation = async (rec: InterventionRecord) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const { effectiveness, outcome, postState } = computeOutcomePreviewForRecord(rec);
      const nextStatus: InterventionStatus =
        outcome.classification === 'successful'
          ? 'resolved'
          : outcome.classification === 'student_declined' || outcome.classification === 'abandoned'
            ? 'dismissed'
            : rec.status === 'open'
              ? 'in_review'
              : rec.status;
      await updateInterventionRecord({
        interventionId: rec.id,
        status: nextStatus,
        reviewNote: outcomeForm.reviewNote.trim() || outcome.rationale,
        requiresHumanReview: outcome.classification !== 'successful',
        recommendedAction: rec.recommendedAction,
        postInterventionState: postState,
        effectivenessScore: effectiveness.score,
        effectivenessBand: effectiveness.band,
        outcomeClassification: outcome.classification,
        outcomeEvidenceSummary:
          outcomeForm.outcomeEvidenceSummary.trim() || `${effectiveness.explanation} ${outcome.rationale}`,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setEvaluatingIntvId(null);
      setOutcomePreview(null);
      setInterventions(await listInterventionsForCohort(selectedCohortId));
      setNoticeMsg(
        `Evaluated outcome for ${rec.studentName}: ${INTERVENTION_OUTCOME_LABELS[outcome.classification]}${
          effectiveness.score !== null ? ` (Effectiveness ${effectiveness.score}/100 — ${effectiveness.band})` : ''
        }. Non-causal disclosure recorded.`,
      );
    } catch (err) {
      console.error('Failed to save outcome evaluation:', err);
      setErrorMsg('Could not save intervention outcome evaluation.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunAutomatedEvaluator = async () => {
    if (!selectedCohortId) {
      setErrorMsg('Select a cohort before running the automated evaluator.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const result = await runCohortInterventionEvaluator({
        cohortId: selectedCohortId,
        rules,
        existingInterventions: interventions,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setInterventions(await listInterventionsForCohort(selectedCohortId));
      setNoticeMsg(
        `Evaluated ${result.evaluatedRulesCount} active rule(s) across ${result.evaluatedStudentsCount} student(s): ${result.createdCount} new flag(s), ${result.skippedOpenCount} skipped (already open), ${result.skippedCooldownCount} skipped (cooldown).`,
      );
    } catch (err) {
      console.error('Automated intervention evaluator failed:', err);
      setErrorMsg('Could not run the automated intervention evaluator for this cohort.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateIntervention = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCohortId || !intvForm.userId) return;
    const target = users.find((u) => u.uid === intvForm.userId);
    if (!target) return;

    const parsed = interventionRecordInputSchema.safeParse({
      userId: target.uid,
      studentName: target.displayName,
      cohortId: selectedCohortId,
      ruleId: intvForm.ruleId,
      signalType: intvForm.signalType,
      detectionOutcome: intvForm.detectionOutcome,
      interventionType: intvForm.interventionType,
      evidenceSummary: intvForm.evidenceSummary,
      recommendedAction: intvForm.recommendedAction,
      requiresHumanReview: intvForm.requiresHumanReview,
      status: intvForm.status,
      reviewNote: intvForm.reviewNote,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid intervention record.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const linkedRule = rules.find((r) => r.id === parsed.data.ruleId);
      await createInterventionRecord({
        ...parsed.data,
        ruleVersion: intvForm.ruleVersion ?? linkedRule?.version,
        interventionPriorityScore: priorityResult?.score ?? undefined,
        interventionPriorityBand: priorityResult?.band,
        priorityExplanation: priorityResult?.explanation,
        selectionRationale: selectionResult?.rationale,
        adaptationNote: selectionResult?.adaptationNote,
        measurementWindowDays: selectionResult?.measurementWindowDays ?? linkedRule?.reviewPeriodDays,
        preInterventionState: buildPreStateSnapshot(),
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setIntvForm({
        userId: '',
        ruleId: '',
        ruleVersion: undefined,
        signalType: 'missed_assignments',
        detectionOutcome: 'risk_detected',
        interventionType: 'coaching',
        evidenceSummary: '',
        recommendedAction: '',
        requiresHumanReview: true,
        status: 'open',
        reviewNote: '',
      });
      setInterventions(await listInterventionsForCohort(selectedCohortId));
      setNoticeMsg(`Recorded intervention for ${target.displayName} with pre-intervention state snapshot.`);
    } catch (err) {
      console.error('Failed to create intervention:', err);
      setErrorMsg('Could not save intervention record.');
    } finally {
      setBusy(false);
    }
  };

  const handleTransitionIntervention = async (rec: InterventionRecord, nextStatus: InterventionStatus) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateInterventionRecord({
        interventionId: rec.id,
        status: nextStatus,
        reviewNote: rec.reviewNote ?? '',
        requiresHumanReview: rec.requiresHumanReview,
        recommendedAction: rec.recommendedAction,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setInterventions(await listInterventionsForCohort(selectedCohortId));
      setNoticeMsg(`Intervention updated to ${INTERVENTION_STATUS_LABELS[nextStatus]}.`);
    } catch (err) {
      console.error('Failed to update intervention:', err);
      setErrorMsg('Could not update intervention status.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--fc-border)]">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[var(--fc-ink)]">Academic Intelligence</h1>
          <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
            Govern versioned metric definitions, configure intervention rules, review student alerts, and audit AI Coach briefings.
          </p>
        </div>
        {cohorts.length > 0 ? (
          <div>
            <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Active cohort</label>
            <select
              value={selectedCohortId}
              onChange={(e) => setSelectedCohortId(e.target.value)}
              className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
            >
              {cohorts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)] flex items-center justify-between gap-4" role="alert">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer" aria-label="Dismiss error">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-sm text-[var(--fc-forest-ink)] flex items-center justify-between gap-4">
          <span>{noticeMsg}</span>
          <button type="button" onClick={() => setNoticeMsg(null)} className="cursor-pointer" aria-label="Dismiss notice">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      <div className="inline-flex rounded-md border border-[var(--fc-border)] bg-[var(--fc-surface)] p-1 gap-1">
        {(
          [
            { id: 'metrics', label: 'Metric Governance' },
            { id: 'rules', label: 'Intervention Rules' },
            { id: 'interventions', label: 'Interventions & AI Audit' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSubTab(item.id)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded cursor-pointer transition-colors whitespace-nowrap ${
              subTab === item.id ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 space-y-3">
          <div className="h-5 w-48 bg-[var(--fc-surface-tint)] rounded animate-pulse" />
          <div className="h-24 w-full bg-[var(--fc-surface-muted)] rounded animate-pulse" />
        </div>
      ) : null}

      {/* SUB-TAB 1: METRIC GOVERNANCE */}
      {!loading && subTab === 'metrics' ? (
        <div className="space-y-6">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg overflow-x-auto">
            <div className="px-6 py-4 border-b border-[var(--fc-border)] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                <div>
                  <h2 className="text-base font-semibold text-[var(--fc-ink)]">
                    Versioned metric definitions ({METRIC_FRAMEWORK_VERSION})
                  </h2>
                  <p className="text-xs text-[var(--fc-ink-muted)]">
                    Non-destructive registry. Approved metrics and historical version snapshots are never overwritten.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSyncFrameworkV1()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Sync Official Framework {METRIC_FRAMEWORK_VERSION}
              </button>
            </div>
            {metrics.length === 0 ? (
              <p className="p-6 text-sm text-[var(--fc-ink-muted)]">
                No metrics registered yet. Click &ldquo;Sync Official Framework {METRIC_FRAMEWORK_VERSION}&rdquo; to register all 11 versioned metric definitions.
              </p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {metrics.map((m) => {
                  const catalogMeta = OFFICIAL_METRIC_FRAMEWORK_V1.find((c) => c.code === m.code);
                  const isExpanded = expandedMetricCode === m.code;
                  const isHistoryOpen = historyMetricCode === m.code;
                  const weights = m.componentWeights ?? catalogMeta?.componentWeights ?? [];
                  const bands = m.thresholds ?? catalogMeta?.thresholds ?? [];
                  const sources = m.evidenceSources ?? catalogMeta?.evidenceSources ?? [];
                  const deps = m.dependentDecisionRules ?? catalogMeta?.dependentDecisionRules ?? [];
                  return (
                    <div key={m.id} className="p-4 sm:px-6">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[var(--fc-ink)]">{m.name}</span>
                            <span className="font-mono text-[11px] text-[var(--fc-ink-muted)]">
                              {m.code} · v{m.version ?? 1}{m.versionTag ? ` (${m.versionTag})` : ''}
                            </span>
                          </div>
                          <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                            Owner: {m.ownerRole} · Status:{' '}
                            <span className="font-medium text-[var(--fc-ink)]">
                              {m.status === 'not_configured'
                                ? 'Not configured'
                                : m.status === 'draft_review'
                                  ? 'Draft review'
                                  : 'Approved'}
                            </span>
                            {m.approvalStatus ? ` · Approval: ${m.approvalStatus.replace(/_/g, ' ')}` : ''}
                            {m.validationStatus ? ` · Validation: ${m.validationStatus.replace(/_/g, ' ')}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 text-xs">
                          <button
                            type="button"
                            onClick={() => setExpandedMetricCode(isExpanded ? null : m.code)}
                            className="inline-flex items-center gap-1 font-medium text-[var(--fc-ink-secondary)] hover:text-[var(--fc-ink)] cursor-pointer"
                          >
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            Specification
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleVersionHistory(m.code)}
                            className="inline-flex items-center gap-1 font-medium text-[var(--fc-ink-secondary)] hover:text-[var(--fc-ink)] cursor-pointer"
                          >
                            <History className="w-3.5 h-3.5" />
                            History
                          </button>
                          <button
                            type="button"
                            onClick={() => openMetricEditor(m)}
                            className="font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                          >
                            Edit governance
                          </button>
                        </div>
                      </div>

                      {isExpanded ? (
                        <div className="mt-4 pt-4 border-t border-[var(--fc-border)] grid lg:grid-cols-2 gap-4 text-xs">
                          <div className="space-y-3">
                            <div>
                              <span className="font-semibold text-[var(--fc-ink)] block mb-0.5">Formula</span>
                              <p className="text-[var(--fc-ink-secondary)] leading-relaxed">{m.formulaSummary || 'Not specified.'}</p>
                            </div>
                            <div className="grid sm:grid-cols-2 gap-3">
                              <div>
                                <span className="font-semibold text-[var(--fc-ink)] block mb-0.5">Measurement period</span>
                                <p className="text-[var(--fc-ink-secondary)]">{m.dataWindow || 'Not specified'}</p>
                              </div>
                              <div>
                                <span className="font-semibold text-[var(--fc-ink)] block mb-0.5">Missing-data label</span>
                                <p className="text-[var(--fc-ink-secondary)]">{m.missingDataLabel}</p>
                              </div>
                            </div>
                            <div>
                              <span className="font-semibold text-[var(--fc-ink)] block mb-0.5">Missing-data policy</span>
                              <p className="text-[var(--fc-ink-secondary)]">{m.missingDataPolicy || catalogMeta?.missingDataPolicy || 'Never treat missing data as zero.'}</p>
                            </div>
                            <div>
                              <span className="font-semibold text-[var(--fc-ink)] block mb-0.5">Minimum evidence requirement</span>
                              <p className="text-[var(--fc-ink-secondary)]">{m.minimumEvidenceRule || catalogMeta?.minimumEvidenceRule || 'Not specified'}</p>
                            </div>
                            <div>
                              <span className="font-semibold text-[var(--fc-ink)] block mb-0.5">Evidence sources</span>
                              <p className="text-[var(--fc-ink-secondary)] font-mono text-[11px]">{sources.length > 0 ? sources.join(', ') : m.inputFields || 'Pending'}</p>
                            </div>
                            <div>
                              <span className="font-semibold text-[var(--fc-ink)] block mb-0.5">Dependent decision rules</span>
                              <p className="text-[var(--fc-ink-secondary)]">{deps.length > 0 ? deps.join(' · ') : 'None linked'}</p>
                            </div>
                            {catalogMeta?.discrepancyNote ? (
                              <div className="bg-[var(--fc-warn-bg)] border border-[var(--fc-warn-border)] rounded p-2.5 text-[var(--fc-warn-ink)]">
                                <span className="font-semibold block mb-0.5">Comparison vs legacy implementation</span>
                                {catalogMeta.discrepancyNote}
                              </div>
                            ) : null}
                          </div>

                          <div className="space-y-3">
                            <div>
                              <span className="font-semibold text-[var(--fc-ink)] block mb-1">Component weights</span>
                              {weights.length === 0 ? (
                                <p className="text-[var(--fc-ink-muted)]">No weights assigned (Research / Pending Approval).</p>
                              ) : (
                                <table className="w-full text-left border border-[var(--fc-border)] rounded">
                                  <thead className="bg-[var(--fc-canvas)] text-[11px] text-[var(--fc-ink-muted)]">
                                    <tr>
                                      <th className="py-1.5 px-2.5 font-medium">Component</th>
                                      <th className="py-1.5 px-2.5 font-medium">Weight</th>
                                      <th className="py-1.5 px-2.5 font-medium">Note</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[var(--fc-border)]">
                                    {weights.map((w) => (
                                      <tr key={w.key}>
                                        <td className="py-1.5 px-2.5 text-[var(--fc-ink)] font-medium">{w.label}</td>
                                        <td className="py-1.5 px-2.5 font-mono tabular-nums text-[var(--fc-accent-text)]">{w.weightPct}%</td>
                                        <td className="py-1.5 px-2.5 text-[var(--fc-ink-muted)]">{w.formulaNote}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </div>

                            <div>
                              <span className="font-semibold text-[var(--fc-ink)] block mb-1">Thresholds &amp; classification bands</span>
                              {bands.length === 0 ? (
                                <p className="text-[var(--fc-ink-muted)]">{m.interpretationBands || 'Pending approval'}</p>
                              ) : (
                                <div className="border border-[var(--fc-border)] rounded divide-y divide-[var(--fc-border)]">
                                  {bands.map((b) => (
                                    <div key={b.label} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                                      <span className="font-medium text-[var(--fc-ink)]">{b.label}</span>
                                      <span className="font-mono text-[11px] text-[var(--fc-ink-muted)]">{b.rangeLabel}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : null}

                      {isHistoryOpen ? (
                        <div className="mt-4 pt-3 border-t border-[var(--fc-border)]">
                          <h4 className="text-xs font-semibold text-[var(--fc-ink)] mb-2">
                            Immutable version history ({m.code})
                          </h4>
                          {loadingHistory ? (
                            <p className="text-xs text-[var(--fc-ink-muted)]">Loading snapshots…</p>
                          ) : versionHistory.length === 0 ? (
                            <p className="text-xs text-[var(--fc-ink-muted)]">
                              No historical version snapshots stored yet. Save a new version or sync Framework {METRIC_FRAMEWORK_VERSION}.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {versionHistory.map((snap) => (
                                <div key={snap.id} className="bg-[var(--fc-canvas)] border border-[var(--fc-border)] rounded px-3 py-2 text-xs">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono font-semibold text-[var(--fc-ink)]">
                                      v{snap.version}{snap.versionTag ? ` · ${snap.versionTag}` : ''}
                                    </span>
                                    <span className="text-[var(--fc-ink-muted)]">{snap.status}</span>
                                  </div>
                                  <p className="text-[var(--fc-ink-secondary)] mt-0.5">{snap.changeNote || 'Version snapshot recorded.'}</p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {editingMetric ? (
            <form onSubmit={(e) => void handleSaveMetric(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[var(--fc-ink)]">
                  Edit metric definition: {editingMetric.code} (creates immutable snapshot v{(editingMetric.version ?? 0) + 1})
                </h3>
                <button type="button" onClick={() => setEditingMetric(null)} className="cursor-pointer">
                  <X className="w-4 h-4 text-[var(--fc-ink-muted)]" />
                </button>
              </div>
              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Status</label>
                  <select
                    value={metricForm.status}
                    onChange={(e) => setMetricForm({ ...metricForm, status: e.target.value as MetricStatus })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value="not_configured">Not configured</option>
                    <option value="draft_review">Draft review</option>
                    <option value="approved">Approved</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Approval status</label>
                  <select
                    value={metricForm.approvalStatus}
                    onChange={(e) => setMetricForm({ ...metricForm, approvalStatus: e.target.value as MetricApprovalStatus })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value="not_configured">Not configured</option>
                    <option value="draft_review">Draft review</option>
                    <option value="proposed_v1">Proposed v1.0</option>
                    <option value="approved">Approved</option>
                    <option value="research_pending">Research pending</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Validation status</label>
                  <select
                    value={metricForm.validationStatus}
                    onChange={(e) => setMetricForm({ ...metricForm, validationStatus: e.target.value as MetricValidationStatus })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value="unvalidated">Unvalidated</option>
                    <option value="provisional_pending_validation">Provisional (pending validation)</option>
                    <option value="empirically_validated">Empirically validated</option>
                  </select>
                </div>
              </div>
              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Version tag</label>
                  <input
                    value={metricForm.versionTag}
                    onChange={(e) => setMetricForm({ ...metricForm, versionTag: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Missing-data label</label>
                  <input
                    required
                    value={metricForm.missingDataLabel}
                    onChange={(e) => setMetricForm({ ...metricForm, missingDataLabel: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Owner role</label>
                  <input
                    required
                    value={metricForm.ownerRole}
                    onChange={(e) => setMetricForm({ ...metricForm, ownerRole: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Formula specification / summary</label>
                <textarea
                  rows={2}
                  value={metricForm.formulaSummary}
                  onChange={(e) => setMetricForm({ ...metricForm, formulaSummary: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Missing-data policy</label>
                  <input
                    value={metricForm.missingDataPolicy}
                    onChange={(e) => setMetricForm({ ...metricForm, missingDataPolicy: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Minimum evidence requirement</label>
                  <input
                    value={metricForm.minimumEvidenceRule}
                    onChange={(e) => setMetricForm({ ...metricForm, minimumEvidenceRule: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Input fields</label>
                  <input
                    value={metricForm.inputFields}
                    onChange={(e) => setMetricForm({ ...metricForm, inputFields: e.target.value })}
                    placeholder="rubricEvaluations.totalScore, masteryRecords.status"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Measurement period / window</label>
                  <input
                    value={metricForm.dataWindow}
                    onChange={(e) => setMetricForm({ ...metricForm, dataWindow: e.target.value })}
                    placeholder="Rolling 7 days"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Interpretation bands</label>
                  <input
                    value={metricForm.interpretationBands}
                    onChange={(e) => setMetricForm({ ...metricForm, interpretationBands: e.target.value })}
                    placeholder="Pending product-owner sign-off"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Limitations</label>
                  <input
                    value={metricForm.limitations}
                    onChange={(e) => setMetricForm({ ...metricForm, limitations: e.target.value })}
                    placeholder="Not a guarantee of final exam grade"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Version change note (stored in immutable snapshot)</label>
                <input
                  value={metricForm.changeNote}
                  onChange={(e) => setMetricForm({ ...metricForm, changeNote: e.target.value })}
                  placeholder="Reason for updating weights, thresholds, or approval state"
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer"
              >
                Save new version
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* SUB-TAB 2: INTERVENTION RULES (Guided Governance v1.0 — no raw JSON) */}
      {!loading && subTab === 'rules' ? (
        <div className="space-y-6">
          <div className="grid xl:grid-cols-[1.25fr_0.95fr] gap-6 items-start">
            <div className="space-y-6">
              <form onSubmit={(e) => void handleSaveRule(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--fc-border)]">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                    <div>
                      <h2 className="text-base font-semibold text-[var(--fc-ink)]">
                        {editingRule
                          ? `Create new version: ${editingRule.title} (v${(editingRule.version ?? 1) + 1})`
                          : 'Configure intervention rule (v1.0 governance)'}
                      </h2>
                      <p className="text-xs text-[var(--fc-ink-muted)]">
                        Guided configuration only. Saving updates creates an immutable snapshot and preserves historical decisions.
                      </p>
                    </div>
                  </div>
                  {editingRule ? (
                    <button
                      type="button"
                      onClick={resetRuleEditor}
                      className="text-xs font-medium text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] cursor-pointer"
                    >
                      Cancel version edit
                    </button>
                  ) : null}
                </div>

                {/* Core Rule Details */}
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Rule title</label>
                    <input
                      required
                      value={ruleForm.title}
                      onChange={(e) => setRuleForm({ ...ruleForm, title: e.target.value })}
                      placeholder="Two missed assignments check-in"
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Signal type</label>
                    <select
                      value={ruleForm.signalType}
                      onChange={(e) => setRuleForm({ ...ruleForm, signalType: e.target.value as InterventionSignalType })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      {(Object.keys(INTERVENTION_SIGNAL_LABELS) as InterventionSignalType[]).map((k) => (
                        <option key={k} value={k}>
                          {INTERVENTION_SIGNAL_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Threshold description</label>
                  <input
                    required
                    value={ruleForm.thresholdDescription}
                    onChange={(e) => setRuleForm({ ...ruleForm, thresholdDescription: e.target.value })}
                    placeholder="Trigger only when at least 2 due assignments have verified missing records."
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>

                <div className="grid sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Evidence source</label>
                    <input
                      required
                      value={ruleForm.evidenceSource}
                      onChange={(e) => setRuleForm({ ...ruleForm, evidenceSource: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Cooldown (days)</label>
                    <input
                      type="number"
                      min={0}
                      max={180}
                      value={ruleForm.cooldownDays}
                      onChange={(e) => setRuleForm({ ...ruleForm, cooldownDays: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Review period (days)</label>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={ruleForm.reviewPeriodDays}
                      onChange={(e) => setRuleForm({ ...ruleForm, reviewPeriodDays: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Recipient role</label>
                    <input
                      required
                      value={ruleForm.recipientRole}
                      onChange={(e) => setRuleForm({ ...ruleForm, recipientRole: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Repeat-intervention policy</label>
                    <select
                      value={ruleForm.repeatPolicy}
                      onChange={(e) => setRuleForm({ ...ruleForm, repeatPolicy: e.target.value as InterventionRepeatPolicy })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      {(Object.keys(REPEAT_POLICY_LABELS) as InterventionRepeatPolicy[]).map((k) => (
                        <option key={k} value={k}>
                          {REPEAT_POLICY_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Approval status</label>
                    <select
                      value={ruleForm.approvalStatus}
                      onChange={(e) => setRuleForm({ ...ruleForm, approvalStatus: e.target.value as InterventionRuleApprovalStatus })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      {(Object.keys(RULE_APPROVAL_LABELS) as InterventionRuleApprovalStatus[]).map((k) => (
                        <option key={k} value={k}>
                          {RULE_APPROVAL_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Version tag</label>
                    <input
                      value={ruleForm.versionTag}
                      onChange={(e) => setRuleForm({ ...ruleForm, versionTag: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md font-mono"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Minimum evidence requirement</label>
                    <input
                      value={ruleForm.minimumEvidenceNote}
                      onChange={(e) => setRuleForm({ ...ruleForm, minimumEvidenceNote: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Default outcome classification</label>
                    <select
                      value={ruleForm.defaultOutcomeClassification}
                      onChange={(e) =>
                        setRuleForm({
                          ...ruleForm,
                          defaultOutcomeClassification: e.target.value as InterventionOutcomeClassification,
                        })
                      }
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      {(Object.keys(INTERVENTION_OUTCOME_LABELS) as InterventionOutcomeClassification[]).map((k) => (
                        <option key={k} value={k}>
                          {INTERVENTION_OUTCOME_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Escalation conditions</label>
                    <input
                      value={ruleForm.escalationCriteria}
                      onChange={(e) => setRuleForm({ ...ruleForm, escalationCriteria: e.target.value })}
                      placeholder="Escalate if two consecutive cycles deteriorate or fail review."
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Closure criteria</label>
                    <input
                      value={ruleForm.closureCriteria}
                      onChange={(e) => setRuleForm({ ...ruleForm, closureCriteria: e.target.value })}
                      placeholder="Comparable post-evidence demonstrates target achievement."
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Recommended action</label>
                  <textarea
                    rows={2}
                    required
                    value={ruleForm.recommendedAction}
                    onChange={(e) => setRuleForm({ ...ruleForm, recommendedAction: e.target.value })}
                    placeholder="Schedule a supportive 1:1 academic coach review before escalating."
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>

                {/* Guided Process 1: Intervention Priority Weights & Thresholds */}
                <div className="pt-4 border-t border-[var(--fc-border)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-[var(--fc-ink)] uppercase tracking-wide">
                        Process 1 — Intervention Priority Weights &amp; Thresholds
                      </h3>
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">Distinct from Academic Risk Score. Weights must equal 100%.</p>
                    </div>
                    <span
                      className={`text-xs font-mono font-semibold tabular-nums ${
                        priorityWeightCheck.valid ? 'text-[var(--fc-forest-ink)]' : 'text-[var(--fc-danger-ink)]'
                      }`}
                    >
                      Total: {priorityWeightCheck.total}%
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {(
                      [
                        ['severity', 'Severity (%)'],
                        ['academicImpact', 'Academic impact (%)'],
                        ['urgency', 'Urgency (%)'],
                        ['evidenceStrength', 'Evidence strength (%)'],
                        ['persistence', 'Persistence (%)'],
                        ['feasibility', 'Feasibility (%)'],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key}>
                        <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">{label}</label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          value={priorityWeights[key]}
                          onChange={(e) => setPriorityWeights({ ...priorityWeights, [key]: Number(e.target.value) })}
                          className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Critical min</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={priorityThresholds.criticalMin}
                        onChange={(e) => setPriorityThresholds({ ...priorityThresholds, criticalMin: Number(e.target.value) })}
                        className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">High min</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={priorityThresholds.highMin}
                        onChange={(e) => setPriorityThresholds({ ...priorityThresholds, highMin: Number(e.target.value) })}
                        className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Moderate min</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={priorityThresholds.moderateMin}
                        onChange={(e) => setPriorityThresholds({ ...priorityThresholds, moderateMin: Number(e.target.value) })}
                        className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* Guided Process 3: Intervention Effectiveness Weights & Thresholds */}
                <div className="pt-4 border-t border-[var(--fc-border)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-[var(--fc-ink)] uppercase tracking-wide">
                        Process 3 — Intervention Effectiveness Weights &amp; Thresholds
                      </h3>
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">Engagement alone never proves improvement. Weights must equal 100%.</p>
                    </div>
                    <span
                      className={`text-xs font-mono font-semibold tabular-nums ${
                        effectivenessWeightCheck.valid ? 'text-[var(--fc-forest-ink)]' : 'text-[var(--fc-danger-ink)]'
                      }`}
                    >
                      Total: {effectivenessWeightCheck.total}%
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {(
                      [
                        ['academicOutcome', 'Academic outcome (%)'],
                        ['competencyBehaviour', 'Competency / behaviour (%)'],
                        ['objectiveAchievement', 'Objective achievement (%)'],
                        ['sustainability', 'Sustainability (%)'],
                        ['engagement', 'Engagement (%)'],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key}>
                        <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">{label}</label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          value={effectivenessWeights[key]}
                          onChange={(e) => setEffectivenessWeights({ ...effectivenessWeights, [key]: Number(e.target.value) })}
                          className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Highly effective min</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={effectivenessThresholds.highlyEffectiveMin}
                        onChange={(e) =>
                          setEffectivenessThresholds({ ...effectivenessThresholds, highlyEffectiveMin: Number(e.target.value) })
                        }
                        className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Effective min</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={effectivenessThresholds.effectiveMin}
                        onChange={(e) =>
                          setEffectivenessThresholds({ ...effectivenessThresholds, effectiveMin: Number(e.target.value) })
                        }
                        className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Partially effective min</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={effectivenessThresholds.partiallyEffectiveMin}
                        onChange={(e) =>
                          setEffectivenessThresholds({
                            ...effectivenessThresholds,
                            partiallyEffectiveMin: Number(e.target.value),
                          })
                        }
                        className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* Guided Process 2: Selection Mapping Table (8 scenarios) */}
                <div className="pt-4 border-t border-[var(--fc-border)] space-y-2.5">
                  <h3 className="text-xs font-semibold text-[var(--fc-ink)] uppercase tracking-wide">
                    Process 2 — Selection Mapping (8 academic scenarios)
                  </h3>
                  <div className="overflow-x-auto border border-[var(--fc-border)] rounded-md">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[var(--fc-canvas)] text-[var(--fc-ink-muted)]">
                        <tr>
                          <th className="py-2 px-3 font-medium">Scenario</th>
                          <th className="py-2 px-3 font-medium">Strategy summary</th>
                          <th className="py-2 px-3 font-medium w-28">Window (days)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--fc-border)]">
                        {selectionMapping.map((entry, idx) => (
                          <tr key={entry.key}>
                            <td className="py-2 px-3 font-medium text-[var(--fc-ink)] whitespace-nowrap">{entry.label}</td>
                            <td className="py-2 px-3">
                              <input
                                value={entry.strategySummary}
                                onChange={(e) => {
                                  const next = [...selectionMapping];
                                  next[idx] = { ...entry, strategySummary: e.target.value };
                                  setSelectionMapping(next);
                                }}
                                className="w-full px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="number"
                                min={1}
                                max={180}
                                value={entry.measurementWindowDays}
                                onChange={(e) => {
                                  const next = [...selectionMapping];
                                  next[idx] = { ...entry, measurementWindowDays: Number(e.target.value) };
                                  setSelectionMapping(next);
                                }}
                                className="w-full px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded tabular-nums"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Version change note (stored in immutable snapshot)</label>
                  <input
                    value={ruleForm.changeNote}
                    onChange={(e) => setRuleForm({ ...ruleForm, changeNote: e.target.value })}
                    placeholder="Reason for creating or updating weights, thresholds, or repeat policy"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={busy || !priorityWeightCheck.valid || !effectivenessWeightCheck.valid}
                    className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-60"
                  >
                    {editingRule ? `Save immutable v${(editingRule.version ?? 1) + 1}` : 'Save rule (v1)'}
                  </button>
                  {!priorityWeightCheck.valid || !effectivenessWeightCheck.valid ? (
                    <span className="text-xs text-[var(--fc-danger-ink)]">
                      Both priority and effectiveness weight sets must total exactly 100%.
                    </span>
                  ) : null}
                </div>
              </form>

              {/* Signal evaluation preview */}
              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
                <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Signal evaluation check (no false risk from missing data)</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Observed records</label>
                    <input
                      type="number"
                      min={0}
                      value={evalInput.observedCount}
                      onChange={(e) => setEvalInput({ ...evalInput, observedCount: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Signal hits</label>
                    <input
                      type="number"
                      min={0}
                      value={evalInput.failingOrMissedCount}
                      onChange={(e) => setEvalInput({ ...evalInput, failingOrMissedCount: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Min required</label>
                    <input
                      type="number"
                      min={1}
                      value={evalInput.minimumObservationsRequired}
                      onChange={(e) => setEvalInput({ ...evalInput, minimumObservationsRequired: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Risk threshold</label>
                    <input
                      type="number"
                      min={1}
                      value={evalInput.riskThresholdCount}
                      onChange={(e) => setEvalInput({ ...evalInput, riskThresholdCount: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEvalResult(evaluateInterventionSignal(evalInput))}
                  className="px-3.5 py-1.5 text-xs font-medium border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded hover:bg-[var(--fc-accent)] hover:text-[var(--fc-accent-ink)] cursor-pointer"
                >
                  Evaluate signal
                </button>
                {evalResult ? (
                  <div className="p-3 rounded bg-[var(--fc-canvas)] border border-[var(--fc-border)] text-xs space-y-1">
                    <p className="font-semibold text-[var(--fc-ink)]">
                      Outcome: {evalResult.outcome === 'risk_detected' ? 'Risk detected' : evalResult.outcome === 'insufficient_information' ? 'Insufficient information' : 'No signal'}
                    </p>
                    <p className="text-[var(--fc-ink-secondary)]">{evalResult.reason}</p>
                    <p className="text-[var(--fc-ink-muted)]">Human review required: {evalResult.requiresHumanReview ? 'Yes' : 'No'}</p>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg divide-y divide-[var(--fc-border)]">
              <div className="px-6 py-4">
                <h2 className="text-base font-semibold text-[var(--fc-ink)]">Configured rules ({rules.length})</h2>
              </div>
              {rules.length === 0 ? (
                <p className="p-6 text-sm text-[var(--fc-ink-muted)]">No intervention rules configured yet.</p>
              ) : (
                rules.map((r) => {
                  const isHistoryOpen = historyRuleId === r.id;
                  return (
                    <div key={r.id} className="p-5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs text-[var(--fc-ink-muted)]">
                            {INTERVENTION_SIGNAL_LABELS[r.signalType]} ·{' '}
                            <span className="font-mono text-[var(--fc-ink)]">v{r.version ?? 1}</span>
                            {r.approvalStatus ? ` · ${RULE_APPROVAL_LABELS[r.approvalStatus]}` : ''}
                          </p>
                          <p className="text-sm font-semibold text-[var(--fc-ink)] mt-0.5">{r.title}</p>
                        </div>
                        <span className="text-xs text-[var(--fc-ink-secondary)] capitalize">{r.status}</span>
                      </div>
                      <p className="text-xs text-[var(--fc-ink-secondary)]">{r.thresholdDescription}</p>
                      <p className="text-xs text-[var(--fc-ink-muted)]">
                        Review: {r.reviewPeriodDays ?? 21}d · Cooldown: {r.cooldownDays}d · Repeat:{' '}
                        {REPEAT_POLICY_LABELS[r.repeatPolicy ?? 'block_repeat_without_review']}
                      </p>
                      <p className="text-xs text-[var(--fc-ink-muted)]">Action: {r.recommendedAction}</p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {r.status !== 'active' ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleRule(r, 'active')}
                            className="px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                          >
                            Activate
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleRule(r, 'paused')}
                            className="px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                          >
                            Pause
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openRuleVersionEditor(r)}
                          className="px-2.5 py-1 text-xs border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded hover:bg-[var(--fc-accent)] hover:text-[var(--fc-accent-ink)] cursor-pointer"
                        >
                          Create new version
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleRuleHistory(r.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                        >
                          <History className="w-3 h-3" aria-hidden="true" />
                          History
                        </button>
                      </div>
                      {isHistoryOpen ? (
                        <div className="mt-3 pt-3 border-t border-[var(--fc-border)] space-y-2">
                          <p className="text-[11px] font-semibold text-[var(--fc-ink)]">Immutable version snapshots</p>
                          {loadingRuleHistory ? (
                            <p className="text-xs text-[var(--fc-ink-muted)]">Loading version snapshots…</p>
                          ) : ruleHistory.length === 0 ? (
                            <p className="text-xs text-[var(--fc-ink-muted)]">No immutable snapshots recorded yet.</p>
                          ) : (
                            ruleHistory.map((snap) => (
                              <div key={snap.id} className="bg-[var(--fc-canvas)] border border-[var(--fc-border)] rounded px-3 py-2 text-xs">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold text-[var(--fc-ink)]">
                                    v{snap.version}{snap.versionTag ? ` · ${snap.versionTag}` : ''}
                                  </span>
                                  <span className="text-[var(--fc-ink-muted)] capitalize">{snap.status}</span>
                                </div>
                                <p className="text-[var(--fc-ink-secondary)] mt-0.5">{snap.changeNote || 'Version snapshot saved.'}</p>
                              </div>
                            ))
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* SUB-TAB 3: INTERVENTIONS & AI COACH AUDIT */}
      {!loading && subTab === 'interventions' ? (
        <div className="space-y-6">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Batch Cohort Intervention Evaluator (Module 12)</h3>
              <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                Runs active rules against cohort submissions, rubric mastery, and live attendance. Skips open records, honors cooldown days, and never infers risk from missing data.
              </p>
            </div>
            <button
              type="button"
              disabled={busy || !selectedCohortId}
              onClick={() => void handleRunAutomatedEvaluator()}
              className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
            >
              {busy ? 'Evaluating...' : 'Run automated evaluator'}
            </button>
          </div>
          <div className="grid xl:grid-cols-[1.05fr_1.15fr] gap-6 items-start">
            {/* 3-Process Guided Intervention Workbench */}
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-[var(--fc-border)] space-y-3">
                <div>
                  <h2 className="text-base font-semibold text-[var(--fc-ink)]">3-Process Intervention Workbench</h2>
                  <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                    Priority scoring, intervention selection, and effectiveness evaluation are strictly separate processes.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['priority', '1. Priority Score'],
                      ['selection', '2. Selection & Adaptation'],
                      ['log', '3. Log Intervention'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setWorkbenchStep(id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                        workbenchStep === id
                          ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] border-[var(--fc-accent)]'
                          : 'bg-[var(--fc-surface)] text-[var(--fc-ink-secondary)] border-[var(--fc-border-strong)] hover:bg-[var(--fc-surface-muted)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {workbenchStep === 'priority' ? (
                <div className="p-5 space-y-4">
                  <p className="text-xs text-[var(--fc-ink-secondary)]">
                    Scores intervention urgency across 6 independent dimensions (30/25/15/15/10/5%). Never reuses Academic Risk Score.
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {(
                      [
                        ['severity', 'Severity (0–100)'],
                        ['academicImpact', 'Academic impact'],
                        ['urgency', 'Urgency'],
                        ['evidenceStrength', 'Evidence strength'],
                        ['persistence', 'Persistence'],
                        ['feasibility', 'Feasibility'],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key}>
                        <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">{label}</label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          placeholder="Blank = missing"
                          value={priorityInput[key]}
                          onChange={(e) => setPriorityInput({ ...priorityInput, [key]: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded tabular-nums"
                        />
                      </div>
                    ))}
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Distinct evidence sources (comma-separated)</label>
                    <input
                      value={priorityInput.evidenceSources}
                      onChange={(e) => setPriorityInput({ ...priorityInput, evidenceSources: e.target.value })}
                      className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded"
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--fc-ink)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={priorityInput.hasSufficientEvidence}
                      onChange={(e) => setPriorityInput({ ...priorityInput, hasSufficientEvidence: e.target.checked })}
                    />
                    Confirm sufficient independent evidence exists
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleComputePriority}
                      className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer"
                    >
                      Calculate priority score
                    </button>
                    {priorityResult ? (
                      <button
                        type="button"
                        onClick={() => setWorkbenchStep('selection')}
                        className="px-3.5 py-2 text-xs font-medium border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded-md cursor-pointer"
                      >
                        Continue to selection
                      </button>
                    ) : null}
                  </div>
                  {priorityResult ? (
                    <div className="p-3.5 rounded border border-[var(--fc-border)] bg-[var(--fc-canvas)] text-xs space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--fc-ink)]">
                          {priorityResult.band}
                        </span>
                        <span className="font-mono font-semibold text-[var(--fc-accent-text)] tabular-nums">
                          {priorityResult.score !== null ? `${priorityResult.score}/100` : 'No score'}
                        </span>
                      </div>
                      <p className="text-[var(--fc-ink-secondary)]">{priorityResult.explanation}</p>
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">
                        Distinct sources: {priorityResult.distinctEvidenceCount} · Coverage: {priorityResult.evidenceCoveragePct}%
                      </p>
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">{priorityResult.disclosures[0]}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {workbenchStep === 'selection' ? (
                <div className="p-5 space-y-4">
                  <p className="text-xs text-[var(--fc-ink-secondary)]">
                    Matches context, academic state, workload, accessibility needs, coach availability, and prior intervention outcomes.
                  </p>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Student (for prior outcome history)</label>
                      <select
                        value={selectionInput.userId}
                        onChange={(e) => setSelectionInput({ ...selectionInput, userId: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                      >
                        <option value="">Select user...</option>
                        {users.map((u) => (
                          <option key={u.uid} value={u.uid}>
                            {u.displayName} ({u.email})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Triggering signal</label>
                      <select
                        value={selectionInput.signalType}
                        onChange={(e) =>
                          setSelectionInput({ ...selectionInput, signalType: e.target.value as InterventionSignalType })
                        }
                        className="w-full px-3 py-1.5 text-sm border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                      >
                        {(Object.keys(INTERVENTION_SIGNAL_LABELS) as InterventionSignalType[]).map((k) => (
                          <option key={k} value={k}>
                            {INTERVENTION_SIGNAL_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {(
                      [
                        ['performancePct', 'Perf %'],
                        ['masteryPct', 'Mastery %'],
                        ['consistencyPct', 'Consist %'],
                        ['studyDisciplinePct', 'Discip %'],
                        ['examReadinessPct', 'Exam %'],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key}>
                        <label className="block text-[10px] text-[var(--fc-ink-muted)] mb-0.5">{label}</label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={selectionInput[key]}
                          onChange={(e) => setSelectionInput({ ...selectionInput, [key]: e.target.value })}
                          className="w-full px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded tabular-nums"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Current workload</label>
                      <select
                        value={selectionInput.currentWorkloadLevel}
                        onChange={(e) =>
                          setSelectionInput({
                            ...selectionInput,
                            currentWorkloadLevel: e.target.value as 'low' | 'moderate' | 'high' | 'overloaded',
                          })
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                      >
                        <option value="low">Low</option>
                        <option value="moderate">Moderate</option>
                        <option value="high">High</option>
                        <option value="overloaded">Overloaded</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Burnout risk band</label>
                      <select
                        value={selectionInput.burnoutRiskBand}
                        onChange={(e) => setSelectionInput({ ...selectionInput, burnoutRiskBand: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                      >
                        <option value="Low">Low</option>
                        <option value="Moderate">Moderate</option>
                        <option value="High">High</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Competency gaps (comma-separated)</label>
                      <input
                        value={selectionInput.competencyGaps}
                        onChange={(e) => setSelectionInput({ ...selectionInput, competencyGaps: e.target.value })}
                        placeholder="SQL joins, statistical inference"
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Course / exam context</label>
                      <input
                        value={selectionInput.courseContext}
                        onChange={(e) => setSelectionInput({ ...selectionInput, courseContext: e.target.value })}
                        placeholder="Midterm in 3 weeks"
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded"
                      />
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Preferences (comma-separated)</label>
                      <input
                        value={selectionInput.studentPreferences}
                        onChange={(e) => setSelectionInput({ ...selectionInput, studentPreferences: e.target.value })}
                        placeholder="evening study, worked examples"
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Accessibility needs (comma-separated)</label>
                      <input
                        value={selectionInput.accessibilityNeeds}
                        onChange={(e) => setSelectionInput({ ...selectionInput, accessibilityNeeds: e.target.value })}
                        placeholder="captioned recordings, extended time"
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs text-[var(--fc-ink)]">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectionInput.coachAvailable}
                        onChange={(e) => setSelectionInput({ ...selectionInput, coachAvailable: e.target.checked })}
                      />
                      Academic Coach available
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectionInput.isStrongPerformanceAndMastery}
                        onChange={(e) =>
                          setSelectionInput({ ...selectionInput, isStrongPerformanceAndMastery: e.target.checked })
                        }
                      />
                      Strong performance &amp; mastery (stretch enrichment)
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleRunSelectionEngine}
                      className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer"
                    >
                      Run selection &amp; adaptation engine
                    </button>
                    {selectionResult ? (
                      <button
                        type="button"
                        onClick={() => setWorkbenchStep('log')}
                        className="px-3.5 py-2 text-xs font-medium border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded-md cursor-pointer"
                      >
                        Pre-fill log form
                      </button>
                    ) : null}
                  </div>
                  {selectionResult ? (
                    <div className="p-3.5 rounded border border-[var(--fc-border)] bg-[var(--fc-canvas)] text-xs space-y-1.5">
                      <p className="font-semibold text-[var(--fc-ink)]">
                        Recommended: {INTERVENTION_TYPE_LABELS[selectionResult.recommendedType]} (window: {selectionResult.measurementWindowDays}d)
                      </p>
                      <p className="text-[var(--fc-ink-secondary)]">{selectionResult.rationale}</p>
                      <p className="text-[var(--fc-accent-text)]">{selectionResult.adaptationNote}</p>
                      {selectionResult.blockedRepeatedTypes.length > 0 ? (
                        <p className="text-[var(--fc-warn-ink)]">
                          Blocked repeated ineffective type(s):{' '}
                          {selectionResult.blockedRepeatedTypes.map((t) => INTERVENTION_TYPE_LABELS[t]).join(', ')}
                        </p>
                      ) : null}
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">{selectionResult.disclosures[0]}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {workbenchStep === 'log' ? (
                <form onSubmit={(e) => void handleCreateIntervention(e)} className="p-5 space-y-4">
                  {(priorityResult || selectionResult) ? (
                    <div className="p-3 rounded bg-[var(--fc-canvas)] border border-[var(--fc-border)] text-xs space-y-1">
                      <p className="font-semibold text-[var(--fc-ink)]">Attached workbench context</p>
                      {priorityResult ? (
                        <p className="text-[var(--fc-ink-secondary)]">
                          Priority: {priorityResult.band}
                          {priorityResult.score !== null ? ` (${priorityResult.score}/100)` : ''}
                        </p>
                      ) : null}
                      {selectionResult ? (
                        <p className="text-[var(--fc-ink-secondary)]">
                          Selected: {INTERVENTION_TYPE_LABELS[selectionResult.recommendedType]} · Window {selectionResult.measurementWindowDays}d
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Student</label>
                    <select
                      required
                      value={intvForm.userId}
                      onChange={(e) => setIntvForm({ ...intvForm, userId: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      <option value="">Select user...</option>
                      {users.map((u) => (
                        <option key={u.uid} value={u.uid}>
                          {u.displayName} ({u.email})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Signal type</label>
                      <select
                        value={intvForm.signalType}
                        onChange={(e) => setIntvForm({ ...intvForm, signalType: e.target.value as InterventionSignalType })}
                        className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                      >
                        {(Object.keys(INTERVENTION_SIGNAL_LABELS) as InterventionSignalType[]).map((k) => (
                          <option key={k} value={k}>
                            {INTERVENTION_SIGNAL_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Detection outcome</label>
                      <select
                        value={intvForm.detectionOutcome}
                        onChange={(e) =>
                          setIntvForm({
                            ...intvForm,
                            detectionOutcome: e.target.value as InterventionRecord['detectionOutcome'],
                          })
                        }
                        className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                      >
                        <option value="risk_detected">Risk detected (verified evidence)</option>
                        <option value="insufficient_information">Insufficient information</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Intervention type</label>
                    <select
                      value={intvForm.interventionType}
                      onChange={(e) => setIntvForm({ ...intvForm, interventionType: e.target.value as InterventionType })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      {(Object.keys(INTERVENTION_TYPE_LABELS) as InterventionType[]).map((k) => (
                        <option key={k} value={k}>
                          {INTERVENTION_TYPE_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Evidence summary</label>
                    <textarea
                      rows={2}
                      required
                      value={intvForm.evidenceSummary}
                      onChange={(e) => setIntvForm({ ...intvForm, evidenceSummary: e.target.value })}
                      placeholder="Cite specific submission, attendance, or mastery records."
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Recommended action</label>
                    <textarea
                      rows={2}
                      required
                      value={intvForm.recommendedAction}
                      onChange={(e) => setIntvForm({ ...intvForm, recommendedAction: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--fc-ink)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={intvForm.requiresHumanReview}
                      onChange={(e) => setIntvForm({ ...intvForm, requiresHumanReview: e.target.checked })}
                    />
                    Flag for authorized human review
                  </label>
                  <div>
                    <button
                      type="submit"
                      disabled={busy || !selectedCohortId}
                      className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-60"
                    >
                      Log intervention with pre-state snapshot
                    </button>
                  </div>
                </form>
              ) : null}
            </div>

            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg divide-y divide-[var(--fc-border)]">
              <div className="px-6 py-4">
                <h2 className="text-base font-semibold text-[var(--fc-ink)]">Cohort interventions ({interventions.length})</h2>
              </div>
              {interventions.length === 0 ? (
                <p className="p-6 text-sm text-[var(--fc-ink-muted)]">No interventions recorded for this cohort yet.</p>
              ) : (
                interventions.map((rec) => {
                  const isEvaluating = evaluatingIntvId === rec.id;
                  return (
                    <div key={rec.id} className="p-5 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-xs text-[var(--fc-ink-muted)]">
                            {INTERVENTION_SIGNAL_LABELS[rec.signalType]} · {INTERVENTION_TYPE_LABELS[rec.interventionType]} ·{' '}
                            {rec.detectionOutcome === 'risk_detected' ? 'Risk detected' : 'Insufficient information'}
                            {rec.ruleVersion ? ` · Rule v${rec.ruleVersion}` : ''}
                          </p>
                          <p className="text-sm font-semibold text-[var(--fc-ink)] mt-0.5">{rec.studentName}</p>
                        </div>
                        <span className="text-xs font-medium text-[var(--fc-ink-secondary)]">{INTERVENTION_STATUS_LABELS[rec.status]}</span>
                      </div>

                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                        {rec.interventionPriorityBand ? (
                          <span className="text-[var(--fc-ink)]">
                            Priority: <span className="font-semibold">{rec.interventionPriorityBand}</span>
                            {typeof rec.interventionPriorityScore === 'number' ? ` (${rec.interventionPriorityScore}/100)` : ''}
                          </span>
                        ) : null}
                        {rec.effectivenessBand ? (
                          <span className="text-[var(--fc-ink)]">
                            Effectiveness: <span className="font-semibold">{rec.effectivenessBand}</span>
                            {typeof rec.effectivenessScore === 'number' ? ` (${rec.effectivenessScore}/100)` : ''}
                          </span>
                        ) : null}
                        {rec.outcomeClassification ? (
                          <span className="text-[var(--fc-accent-text)] font-semibold">
                            Outcome: {INTERVENTION_OUTCOME_LABELS[rec.outcomeClassification]}
                          </span>
                        ) : null}
                      </div>

                      <p className="text-xs text-[var(--fc-ink-secondary)]">{rec.evidenceSummary}</p>
                      <p className="text-xs text-[var(--fc-accent-text)]">Action: {rec.recommendedAction}</p>
                      {rec.selectionRationale ? (
                        <p className="text-[11px] text-[var(--fc-ink-muted)]">Selection rationale: {rec.selectionRationale}</p>
                      ) : null}
                      {rec.adaptationNote ? (
                        <p className="text-[11px] text-[var(--fc-ink-muted)]">Adaptation: {rec.adaptationNote}</p>
                      ) : null}

                      {(rec.preInterventionState || rec.postInterventionState) ? (
                        <div className="grid sm:grid-cols-2 gap-2 text-[11px] bg-[var(--fc-canvas)] border border-[var(--fc-border)] rounded p-2.5">
                          <div>
                            <span className="font-semibold text-[var(--fc-ink)] block">Pre-intervention state</span>
                            <span className="text-[var(--fc-ink-secondary)]">
                              Perf {rec.preInterventionState?.performancePct ?? '—'}% · Mastery {rec.preInterventionState?.masteryPct ?? '—'}% · Consist {rec.preInterventionState?.consistencyPct ?? '—'}%
                            </span>
                          </div>
                          <div>
                            <span className="font-semibold text-[var(--fc-ink)] block">Post-intervention state</span>
                            <span className="text-[var(--fc-ink-secondary)]">
                              Perf {rec.postInterventionState?.performancePct ?? '—'}% · Mastery {rec.postInterventionState?.masteryPct ?? '—'}% · Consist {rec.postInterventionState?.consistencyPct ?? '—'}%
                            </span>
                          </div>
                        </div>
                      ) : null}

                      <p className="text-[11px] text-[#6B7280]">
                        Non-causal disclosure: post-intervention improvement does not by itself prove causation.
                      </p>

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {(['in_review', 'in_progress', 'resolved', 'dismissed'] as InterventionStatus[]).map((st) => (
                          <button
                            key={st}
                            type="button"
                            disabled={busy || rec.status === st}
                            onClick={() => void handleTransitionIntervention(rec, st)}
                            className="px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] disabled:opacity-50 cursor-pointer"
                          >
                            {INTERVENTION_STATUS_LABELS[st]}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => openOutcomeEvaluator(rec)}
                          className="px-2.5 py-1 text-xs font-medium border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded hover:bg-[var(--fc-accent)] hover:text-[var(--fc-accent-ink)] cursor-pointer"
                        >
                          {isEvaluating ? 'Close evaluator' : 'Evaluate outcome'}
                        </button>
                      </div>

                      {isEvaluating ? (
                        <div className="mt-3 p-4 rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-canvas)] space-y-3">
                          <h4 className="text-xs font-semibold text-[var(--fc-ink)]">
                            Process 3 — Evaluate Effectiveness &amp; Classify Outcome
                          </h4>
                          <label className="inline-flex items-center gap-2 text-xs text-[var(--fc-ink)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={outcomeForm.hasComparablePrePostEvidence}
                              onChange={(e) =>
                                setOutcomeForm({ ...outcomeForm, hasComparablePrePostEvidence: e.target.checked })
                              }
                            />
                            Comparable pre- and post-intervention evidence verified
                          </label>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                            {(
                              [
                                ['academicOutcomeImprovement', 'Academic outcome (40%)'],
                                ['competencyBehaviourImprovement', 'Competency/behaviour (25%)'],
                                ['objectiveAchievement', 'Objective met (20%)'],
                                ['sustainability', 'Sustainability (10%)'],
                                ['engagement', 'Engagement (5%)'],
                                ['primaryMetricDeltaPp', 'Metric delta (pp)'],
                              ] as const
                            ).map(([key, label]) => (
                              <div key={key}>
                                <label className="block text-[10px] text-[var(--fc-ink-muted)] mb-0.5">{label}</label>
                                <input
                                  type="number"
                                  placeholder="Blank = missing"
                                  value={outcomeForm[key]}
                                  onChange={(e) => setOutcomeForm({ ...outcomeForm, [key]: e.target.value })}
                                  className="w-full px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] tabular-nums"
                                />
                              </div>
                            ))}
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                            {(
                              [
                                ['postPerformancePct', 'Post Perf %'],
                                ['postMasteryPct', 'Post Mastery %'],
                                ['postConsistencyPct', 'Post Consist %'],
                                ['postStudyDisciplinePct', 'Post Discip %'],
                                ['postExamReadinessPct', 'Post Exam %'],
                              ] as const
                            ).map(([key, label]) => (
                              <div key={key}>
                                <label className="block text-[10px] text-[var(--fc-ink-muted)] mb-0.5">{label}</label>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  value={outcomeForm[key]}
                                  onChange={(e) => setOutcomeForm({ ...outcomeForm, [key]: e.target.value })}
                                  className="w-full px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] tabular-nums"
                                />
                              </div>
                            ))}
                          </div>
                          <div className="flex flex-wrap gap-4 text-xs text-[var(--fc-ink)]">
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={outcomeForm.studentDeclined}
                                onChange={(e) => setOutcomeForm({ ...outcomeForm, studentDeclined: e.target.checked })}
                              />
                              Student declined
                            </label>
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={outcomeForm.abandoned}
                                onChange={(e) => setOutcomeForm({ ...outcomeForm, abandoned: e.target.checked })}
                              />
                              Abandoned before completion
                            </label>
                          </div>
                          <input
                            value={outcomeForm.outcomeEvidenceSummary}
                            onChange={(e) => setOutcomeForm({ ...outcomeForm, outcomeEvidenceSummary: e.target.value })}
                            placeholder="Summary of post-intervention evidence (required context)"
                            className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const res = computeOutcomePreviewForRecord(rec);
                                setOutcomePreview({ effectiveness: res.effectiveness, outcome: res.outcome });
                              }}
                              className="px-3 py-1.5 text-xs font-medium border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded bg-[var(--fc-surface)] cursor-pointer"
                            >
                              Preview score &amp; outcome
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveOutcomeEvaluation(rec)}
                              className="px-3 py-1.5 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded cursor-pointer disabled:opacity-60"
                            >
                              Save outcome evaluation
                            </button>
                          </div>
                          {outcomePreview ? (
                            <div className="p-2.5 rounded border border-[var(--fc-border)] bg-[var(--fc-surface)] text-xs space-y-1">
                              <p className="font-semibold text-[var(--fc-ink)]">
                                {outcomePreview.outcome.label} · Effectiveness:{' '}
                                {outcomePreview.effectiveness.score !== null
                                  ? `${outcomePreview.effectiveness.score}/100 (${outcomePreview.effectiveness.band})`
                                  : outcomePreview.effectiveness.band}
                              </p>
                              <p className="text-[var(--fc-ink-secondary)]">{outcomePreview.outcome.rationale}</p>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* AI Coach Audit Trail (AT-14) */}
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg divide-y divide-[var(--fc-border)]">
            <div className="px-6 py-4 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">AI Academic Coach Audit Trail ({aiLogs.length})</h2>
            </div>
            {aiLogs.length === 0 ? (
              <p className="p-6 text-sm text-[var(--fc-ink-muted)]">No AI Academic Coach briefings logged yet.</p>
            ) : (
              aiLogs.map((log) => (
                <div key={log.id} className="p-5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fc-ink-muted)]">
                    <span className="font-mono">
                      {log.model} · {log.promptVersion}
                    </span>
                    <span>
                      {log.citedRecordIds.length} cited record(s)
                      {log.requiresHumanReview ? ' · Human review flagged' : ''}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-[var(--fc-ink)]">{log.headline}</p>
                  <p className="text-xs text-[var(--fc-ink-muted)]">{log.uncertaintyNote}</p>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
