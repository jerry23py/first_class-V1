import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  OperationType,
  type AiCoachLog,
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
  type InterventionRule,
  type InterventionRuleApprovalStatus,
  type InterventionRuleVersionSnapshot,
  type InterventionSelectionMappingEntry,
  type InterventionStatus,
  type InterventionType,
  type InterventionSignalType,
  type MetricApprovalStatus,
  type MetricComponentWeight,
  type MetricDefinition,
  type MetricStatus,
  type MetricThresholdBand,
  type MetricValidationStatus,
  type MetricVersionSnapshot,
  type StudyPlanTask,
  type StudyTaskStatus,
  type WeeklyReport,
} from '../types/domain.ts';
import type { AiCoachBriefingRequest, AiCoachBriefingResponse } from '../domain/intelligenceEngine.ts';
import { METRIC_FRAMEWORK_VERSION, OFFICIAL_METRIC_FRAMEWORK_V1 } from '../domain/metricFramework.ts';
import { auth, db, handleFirestoreError } from '../lib/firebase.ts';
import { recordAuditLog } from './firestoreService.ts';

function genId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

// --- Metric Registry Governance & Immutable Version History ---
export async function listMetricVersionHistory(metricCode: string): Promise<MetricVersionSnapshot[]> {
  const path = `metricDefinitions/${metricCode}/versions`;
  try {
    const q = query(collection(db, path), orderBy('version', 'desc'), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<MetricVersionSnapshot, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateMetricDefinition(params: {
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
  currentVersion?: number;
  missingDataLabel: string;
  ownerRole: string;
  changeNote?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<number> {
  const path = `metricDefinitions/${params.code}`;
  const nextVersion = (params.currentVersion ?? 0) + 1;
  const versionId = `v${nextVersion}`;
  const versionPath = `${path}/versions/${versionId}`;
  try {
    const batch = writeBatch(db);
    const sharedFields: Record<string, unknown> = {
      name: params.name,
      category: params.category,
      status: params.status,
      formulaSummary: params.formulaSummary ?? '',
      inputFields: params.inputFields ?? '',
      dataWindow: params.dataWindow ?? '',
      interpretationBands: params.interpretationBands ?? '',
      limitations: params.limitations ?? '',
      missingDataLabel: params.missingDataLabel,
      ownerRole: params.ownerRole,
    };
    if (params.versionTag !== undefined) sharedFields.versionTag = params.versionTag;
    if (params.approvalStatus !== undefined) sharedFields.approvalStatus = params.approvalStatus;
    if (params.validationStatus !== undefined) sharedFields.validationStatus = params.validationStatus;
    if (params.componentWeights !== undefined) sharedFields.componentWeights = params.componentWeights;
    if (params.thresholds !== undefined) sharedFields.thresholds = params.thresholds;
    if (params.evidenceSources !== undefined) sharedFields.evidenceSources = params.evidenceSources;
    if (params.missingDataPolicy !== undefined) sharedFields.missingDataPolicy = params.missingDataPolicy;
    if (params.minimumEvidenceRule !== undefined) sharedFields.minimumEvidenceRule = params.minimumEvidenceRule;
    if (params.dependentDecisionRules !== undefined) sharedFields.dependentDecisionRules = params.dependentDecisionRules;

    batch.update(doc(db, path), {
      ...sharedFields,
      version: nextVersion,
      updatedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, versionPath), {
      metricCode: params.code,
      version: nextVersion,
      ...sharedFields,
      changeNote: params.changeNote ?? `Updated governance definition to v${nextVersion}.`,
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'metric_definition_updated',
      entityType: 'metric_definition',
      entityId: params.code,
      summary: `Updated metric "${params.name}" to v${nextVersion} (status: ${params.status}). Immutable snapshot stored at ${versionId}.`,
    });
    return nextVersion;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncOfficialMetricFrameworkV1(
  actorUid: string,
  actorEmail: string,
): Promise<{ created: number; updated: number; skippedApprovedOrCurrent: number }> {
  let created = 0;
  let updated = 0;
  let skippedApprovedOrCurrent = 0;
  try {
    const existingSnap = await getDocs(query(collection(db, 'metricDefinitions'), limit(100)));
    const existingByCode = new Map<string, MetricDefinition>();
    existingSnap.docs.forEach((d) => {
      existingByCode.set(d.id, { id: d.id, ...(d.data() as Omit<MetricDefinition, 'id'>) });
    });

    const batch = writeBatch(db);
    let hasWrites = false;

    for (const entry of OFFICIAL_METRIC_FRAMEWORK_V1) {
      const existing = existingByCode.get(entry.code);
      const docRef = doc(db, 'metricDefinitions', entry.code);

      if (!existing) {
        const version = 1;
        const payload = {
          code: entry.code,
          name: entry.name,
          category: entry.category,
          status: entry.status,
          versionTag: entry.versionTag,
          approvalStatus: entry.approvalStatus,
          validationStatus: entry.validationStatus,
          formulaSummary: entry.formulaSummary ?? '',
          componentWeights: entry.componentWeights ?? [],
          thresholds: entry.thresholds ?? [],
          inputFields: entry.inputFields ?? '',
          evidenceSources: entry.evidenceSources ?? [],
          dataWindow: entry.dataWindow ?? '',
          interpretationBands: entry.interpretationBands ?? '',
          missingDataPolicy: entry.missingDataPolicy ?? '',
          minimumEvidenceRule: entry.minimumEvidenceRule ?? '',
          limitations: entry.limitations ?? '',
          dependentDecisionRules: entry.dependentDecisionRules ?? [],
          missingDataLabel: entry.missingDataLabel,
          ownerRole: entry.ownerRole,
          version,
        };
        batch.set(docRef, {
          ...payload,
          updatedBy: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'metricDefinitions', entry.code, 'versions', `v${version}`), {
          metricCode: entry.code,
          ...payload,
          changeNote: `Initialized Official Metric Framework ${METRIC_FRAMEWORK_VERSION}.`,
          createdBy: actorUid,
          createdAt: serverTimestamp(),
        });
        created += 1;
        hasWrites = true;
      } else if (existing.status === 'approved' || existing.versionTag === METRIC_FRAMEWORK_VERSION) {
        skippedApprovedOrCurrent += 1;
      } else {
        const nextVersion = (existing.version ?? 0) + 1;
        const payload = {
          name: entry.name,
          category: entry.category,
          status: entry.status,
          versionTag: entry.versionTag,
          approvalStatus: entry.approvalStatus,
          validationStatus: entry.validationStatus,
          formulaSummary: entry.formulaSummary ?? '',
          componentWeights: entry.componentWeights ?? [],
          thresholds: entry.thresholds ?? [],
          inputFields: entry.inputFields ?? '',
          evidenceSources: entry.evidenceSources ?? [],
          dataWindow: entry.dataWindow ?? '',
          interpretationBands: entry.interpretationBands ?? '',
          missingDataPolicy: entry.missingDataPolicy ?? '',
          minimumEvidenceRule: entry.minimumEvidenceRule ?? '',
          limitations: entry.limitations ?? '',
          dependentDecisionRules: entry.dependentDecisionRules ?? [],
          missingDataLabel: entry.missingDataLabel,
          ownerRole: entry.ownerRole,
          version: nextVersion,
        };
        batch.update(docRef, {
          ...payload,
          updatedBy: actorUid,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'metricDefinitions', entry.code, 'versions', `v${nextVersion}`), {
          metricCode: entry.code,
          ...payload,
          changeNote: `Synced Official Metric Framework ${METRIC_FRAMEWORK_VERSION} (non-destructive upgrade from v${existing.version ?? 0}).`,
          createdBy: actorUid,
          createdAt: serverTimestamp(),
        });
        updated += 1;
        hasWrites = true;
      }
    }

    if (hasWrites) {
      await batch.commit();
      await recordAuditLog({
        actorUid,
        actorEmail,
        action: 'metric_framework_v1_synced',
        entityType: 'metric_registry',
        entityId: METRIC_FRAMEWORK_VERSION,
        summary: `Synced Official Metric Framework ${METRIC_FRAMEWORK_VERSION}: ${created} created, ${updated} upgraded, ${skippedApprovedOrCurrent} preserved.`,
      });
    }
    return { created, updated, skippedApprovedOrCurrent };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'metricDefinitions');
  }
}

// --- Study Plans & Tasks ---
export async function listMyStudyPlans(userId: string, cohortId: string): Promise<StudyPlanTask[]> {
  try {
    const q = query(
      collection(db, 'studyPlans'),
      where('userId', '==', userId),
      where('cohortId', '==', cohortId),
      limit(150),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyPlanTask, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'studyPlans');
  }
}

export async function createStudyPlanTask(params: {
  userId: string;
  cohortId: string;
  weekId: string;
  title: string;
  focusArea?: string;
  dueDate?: string;
  plannedMinutes?: number;
  status: StudyTaskStatus;
  notes?: string;
}): Promise<string> {
  const planId = genId('sp');
  const path = `studyPlans/${planId}`;
  try {
    await setDoc(doc(db, path), {
      userId: params.userId,
      cohortId: params.cohortId,
      weekId: params.weekId,
      title: params.title,
      focusArea: params.focusArea ?? '',
      dueDate: params.dueDate ?? '',
      plannedMinutes: params.plannedMinutes ?? 0,
      status: params.status,
      notes: params.notes ?? '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return planId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStudyPlanTask(params: {
  planId: string;
  title: string;
  focusArea?: string;
  dueDate?: string;
  plannedMinutes?: number;
  status: StudyTaskStatus;
  notes?: string;
}): Promise<void> {
  const path = `studyPlans/${params.planId}`;
  try {
    await updateDoc(doc(db, path), {
      title: params.title,
      focusArea: params.focusArea ?? '',
      dueDate: params.dueDate ?? '',
      plannedMinutes: params.plannedMinutes ?? 0,
      status: params.status,
      notes: params.notes ?? '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Intervention Rules ---
export async function listInterventionRules(): Promise<InterventionRule[]> {
  try {
    const q = query(collection(db, 'interventionRules'), orderBy('createdAt', 'desc'), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InterventionRule, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'interventionRules');
  }
}

export async function listInterventionRuleHistory(
  ruleId: string,
): Promise<InterventionRuleVersionSnapshot[]> {
  const path = `interventionRules/${ruleId}/versions`;
  try {
    const q = query(collection(db, path), orderBy('version', 'desc'), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<InterventionRuleVersionSnapshot, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createInterventionRule(params: {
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
  status: InterventionRule['status'];
  versionTag?: string;
  approvalStatus?: InterventionRuleApprovalStatus;
  priorityWeights?: InterventionPriorityWeights;
  priorityThresholds?: InterventionPriorityThresholds;
  effectivenessWeights?: InterventionEffectivenessWeights;
  effectivenessThresholds?: InterventionEffectivenessThresholds;
  selectionMapping?: InterventionSelectionMappingEntry[];
  defaultOutcomeClassification?: InterventionOutcomeClassification;
  changeNote?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const ruleId = genId('irule');
  const path = `interventionRules/${ruleId}`;
  const version = 1;
  try {
    const batch = writeBatch(db);
    const payload: Record<string, unknown> = {
      title: params.title,
      signalType: params.signalType,
      thresholdDescription: params.thresholdDescription,
      evidenceSource: params.evidenceSource,
      cooldownDays: params.cooldownDays,
      recipientRole: params.recipientRole,
      recommendedAction: params.recommendedAction,
      escalationCriteria: params.escalationCriteria ?? '',
      closureCriteria: params.closureCriteria ?? '',
      status: params.status,
      version,
    };
    if (params.versionTag !== undefined) payload.versionTag = params.versionTag;
    if (params.approvalStatus !== undefined) payload.approvalStatus = params.approvalStatus;
    if (params.reviewPeriodDays !== undefined) payload.reviewPeriodDays = params.reviewPeriodDays;
    if (params.minimumEvidenceNote !== undefined) payload.minimumEvidenceNote = params.minimumEvidenceNote;
    if (params.repeatPolicy !== undefined) payload.repeatPolicy = params.repeatPolicy;
    if (params.priorityWeights !== undefined) payload.priorityWeights = params.priorityWeights;
    if (params.priorityThresholds !== undefined) payload.priorityThresholds = params.priorityThresholds;
    if (params.effectivenessWeights !== undefined) payload.effectivenessWeights = params.effectivenessWeights;
    if (params.effectivenessThresholds !== undefined) payload.effectivenessThresholds = params.effectivenessThresholds;
    if (params.selectionMapping !== undefined) payload.selectionMapping = params.selectionMapping;
    if (params.defaultOutcomeClassification !== undefined) {
      payload.defaultOutcomeClassification = params.defaultOutcomeClassification;
    }

    batch.set(doc(db, path), {
      ...payload,
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, `${path}/versions/v${version}`), {
      ruleId,
      ...payload,
      changeNote: params.changeNote ?? 'Initial rule version v1 created.',
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'intervention_rule_created',
      entityType: 'intervention_rule',
      entityId: ruleId,
      summary: `Created intervention rule "${params.title}" v${version} (${params.signalType}, status: ${params.status}).`,
    });
    return ruleId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateInterventionRuleVersion(params: {
  ruleId: string;
  currentVersion: number;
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
  status: InterventionRule['status'];
  versionTag?: string;
  approvalStatus?: InterventionRuleApprovalStatus;
  priorityWeights?: InterventionPriorityWeights;
  priorityThresholds?: InterventionPriorityThresholds;
  effectivenessWeights?: InterventionEffectivenessWeights;
  effectivenessThresholds?: InterventionEffectivenessThresholds;
  selectionMapping?: InterventionSelectionMappingEntry[];
  defaultOutcomeClassification?: InterventionOutcomeClassification;
  changeNote?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<number> {
  const path = `interventionRules/${params.ruleId}`;
  const nextVersion = Math.max(1, params.currentVersion) + 1;
  try {
    const batch = writeBatch(db);
    const payload: Record<string, unknown> = {
      title: params.title,
      signalType: params.signalType,
      thresholdDescription: params.thresholdDescription,
      evidenceSource: params.evidenceSource,
      cooldownDays: params.cooldownDays,
      recipientRole: params.recipientRole,
      recommendedAction: params.recommendedAction,
      escalationCriteria: params.escalationCriteria ?? '',
      closureCriteria: params.closureCriteria ?? '',
      status: params.status,
      version: nextVersion,
    };
    if (params.versionTag !== undefined) payload.versionTag = params.versionTag;
    if (params.approvalStatus !== undefined) payload.approvalStatus = params.approvalStatus;
    if (params.reviewPeriodDays !== undefined) payload.reviewPeriodDays = params.reviewPeriodDays;
    if (params.minimumEvidenceNote !== undefined) payload.minimumEvidenceNote = params.minimumEvidenceNote;
    if (params.repeatPolicy !== undefined) payload.repeatPolicy = params.repeatPolicy;
    if (params.priorityWeights !== undefined) payload.priorityWeights = params.priorityWeights;
    if (params.priorityThresholds !== undefined) payload.priorityThresholds = params.priorityThresholds;
    if (params.effectivenessWeights !== undefined) payload.effectivenessWeights = params.effectivenessWeights;
    if (params.effectivenessThresholds !== undefined) payload.effectivenessThresholds = params.effectivenessThresholds;
    if (params.selectionMapping !== undefined) payload.selectionMapping = params.selectionMapping;
    if (params.defaultOutcomeClassification !== undefined) {
      payload.defaultOutcomeClassification = params.defaultOutcomeClassification;
    }

    batch.update(doc(db, path), {
      ...payload,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, `${path}/versions/v${nextVersion}`), {
      ruleId: params.ruleId,
      ...payload,
      changeNote: params.changeNote ?? `Updated rule governance to v${nextVersion}.`,
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'intervention_rule_versioned',
      entityType: 'intervention_rule',
      entityId: params.ruleId,
      summary: `Updated intervention rule "${params.title}" to v${nextVersion} (immutable snapshot saved).`,
    });
    return nextVersion;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateInterventionRuleStatus(params: {
  ruleId: string;
  status: InterventionRule['status'];
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const path = `interventionRules/${params.ruleId}`;
  try {
    await updateDoc(doc(db, path), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'intervention_rule_updated',
      entityType: 'intervention_rule',
      entityId: params.ruleId,
      summary: `Set intervention rule ${params.ruleId} status to ${params.status}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Intervention Records ---
export async function listInterventionsForCohort(cohortId: string): Promise<InterventionRecord[]> {
  try {
    const q = query(
      collection(db, 'interventions'),
      where('cohortId', '==', cohortId),
      limit(150),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InterventionRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'interventions');
  }
}

export async function listMyInterventions(userId: string): Promise<InterventionRecord[]> {
  try {
    const q = query(
      collection(db, 'interventions'),
      where('userId', '==', userId),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InterventionRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'interventions');
  }
}

export async function createInterventionRecord(params: {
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
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const interventionId = genId('intv');
  const path = `interventions/${interventionId}`;
  try {
    const payload: Record<string, unknown> = {
      userId: params.userId,
      studentName: params.studentName,
      cohortId: params.cohortId,
      ruleId: params.ruleId ?? '',
      signalType: params.signalType,
      detectionOutcome: params.detectionOutcome,
      interventionType: params.interventionType,
      evidenceSummary: params.evidenceSummary,
      recommendedAction: params.recommendedAction,
      requiresHumanReview: params.requiresHumanReview,
      status: params.status,
      reviewNote: params.reviewNote ?? '',
      causalClaimAllowed: false,
      createdBy: params.actorUid,
      updatedBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.ruleVersion !== undefined) payload.ruleVersion = params.ruleVersion;
    if (params.interventionPriorityScore !== undefined) {
      payload.interventionPriorityScore = params.interventionPriorityScore;
    }
    if (params.interventionPriorityBand !== undefined) {
      payload.interventionPriorityBand = params.interventionPriorityBand;
    }
    if (params.priorityExplanation !== undefined) payload.priorityExplanation = params.priorityExplanation;
    if (params.selectionRationale !== undefined) payload.selectionRationale = params.selectionRationale;
    if (params.adaptationNote !== undefined) payload.adaptationNote = params.adaptationNote;
    if (params.measurementWindowDays !== undefined) payload.measurementWindowDays = params.measurementWindowDays;
    if (params.preInterventionState !== undefined) payload.preInterventionState = params.preInterventionState;

    await setDoc(doc(db, path), payload);
    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'intervention_created',
      entityType: 'intervention',
      entityId: interventionId,
      summary: `Logged ${params.detectionOutcome} (${params.signalType}) for ${params.studentName}${
        params.interventionPriorityBand ? ` [priority: ${params.interventionPriorityBand}]` : ''
      } — human review: ${params.requiresHumanReview}.`,
    });
    return interventionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateInterventionRecord(params: {
  interventionId: string;
  status: InterventionStatus;
  reviewNote?: string;
  requiresHumanReview: boolean;
  recommendedAction: string;
  postInterventionState?: InterventionAcademicStateSnapshot;
  effectivenessScore?: number | null;
  effectivenessBand?: InterventionEffectivenessBand;
  outcomeClassification?: InterventionOutcomeClassification;
  outcomeEvidenceSummary?: string;
  actorUid: string;
  actorEmail?: string;
  skipAuditLog?: boolean;
}): Promise<void> {
  const path = `interventions/${params.interventionId}`;
  try {
    const payload: Record<string, unknown> = {
      status: params.status,
      reviewNote: (params.reviewNote ?? '').trim().slice(0, 1000),
      requiresHumanReview: params.requiresHumanReview,
      recommendedAction: params.recommendedAction.trim().slice(0, 600),
      causalClaimAllowed: false,
      updatedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    };
    if (params.postInterventionState !== undefined) payload.postInterventionState = params.postInterventionState;
    if (params.effectivenessScore !== undefined) payload.effectivenessScore = params.effectivenessScore;
    if (params.effectivenessBand !== undefined) payload.effectivenessBand = params.effectivenessBand;
    if (params.outcomeClassification !== undefined) payload.outcomeClassification = params.outcomeClassification;
    if (params.outcomeEvidenceSummary !== undefined) payload.outcomeEvidenceSummary = params.outcomeEvidenceSummary;

    await updateDoc(doc(db, path), payload);
    if (!params.skipAuditLog && params.actorEmail) {
      await recordAuditLog({
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: 'intervention_updated',
        entityType: 'intervention',
        entityId: params.interventionId,
        summary: `Updated intervention ${params.interventionId} to status=${params.status}${
          params.outcomeClassification ? ` (outcome: ${params.outcomeClassification})` : ''
        }.`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Weekly Progress Reports ---
export async function listMyWeeklyReports(userId: string): Promise<WeeklyReport[]> {
  try {
    const q = query(
      collection(db, 'weeklyReports'),
      where('userId', '==', userId),
      limit(60),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WeeklyReport, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'weeklyReports');
  }
}

export async function saveWeeklyReport(
  payload: Omit<WeeklyReport, 'id' | 'createdAt'>,
): Promise<string> {
  const reportId = genId('wrep');
  const path = `weeklyReports/${reportId}`;
  try {
    await setDoc(doc(db, path), {
      ...payload,
      createdAt: serverTimestamp(),
    });
    return reportId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// --- AI Academic Coach Audit Logs & Server-Side Request (AT-14) ---
export async function listMyAiCoachLogs(userId: string): Promise<AiCoachLog[]> {
  try {
    const q = query(
      collection(db, 'aiCoachLogs'),
      where('userId', '==', userId),
      limit(40),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AiCoachLog, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'aiCoachLogs');
  }
}

export async function listRecentAiCoachLogsForAdmin(): Promise<AiCoachLog[]> {
  try {
    const q = query(collection(db, 'aiCoachLogs'), orderBy('createdAt', 'desc'), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AiCoachLog, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'aiCoachLogs');
  }
}

export async function requestAiCoachBriefing(
  payload: AiCoachBriefingRequest,
): Promise<AiCoachBriefingResponse> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in required to request an AI Academic Coach briefing.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch('/api/ai-coach/briefings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<AiCoachBriefingResponse> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `AI Coach request failed (HTTP ${res.status}).`);
  }
  if (!data.headline || !Array.isArray(data.observations) || !Array.isArray(data.recommendations)) {
    throw new Error('AI Coach returned an incomplete structured briefing.');
  }
  return data as AiCoachBriefingResponse;
}

export async function saveAiCoachLog(params: {
  userId: string;
  cohortId: string;
  focusQuestion?: string;
  briefing: AiCoachBriefingResponse;
}): Promise<string> {
  const logId = genId('aicoach');
  const path = `aiCoachLogs/${logId}`;
  try {
    await setDoc(doc(db, path), {
      userId: params.userId,
      cohortId: params.cohortId,
      promptVersion: params.briefing.promptVersion,
      model: params.briefing.model,
      focusQuestion: (params.focusQuestion ?? '').slice(0, 500),
      headline: params.briefing.headline.slice(0, 240),
      observations: params.briefing.observations.slice(0, 20),
      recommendations: params.briefing.recommendations.slice(0, 20),
      uncertaintyNote: params.briefing.uncertaintyNote.slice(0, 1000),
      citedRecordIds: params.briefing.citedRecordIds.slice(0, 40),
      requiresHumanReview: params.briefing.requiresHumanReview,
      createdAt: serverTimestamp(),
    });
    return logId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
