import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CoachAlertRecord,
  CommsChannel,
  CommsDeliveryLog,
  CommsDeliveryStatus,
  TallySubmissionSummary,
} from '../src/types/domain.ts';

export interface ServerContactConsentRecord {
  userId: string;
  cohortId: string;
  displayName: string;
  email?: string;
  phoneNumber?: string;
  emailEnabled: boolean;
  whatsappEnabled: boolean;
  role?: 'student' | 'coach' | 'admin';
  updatedAt: string;
}

export interface StoredRegistrationIntake {
  submissionId: string;
  category: 'registration_student' | 'registration_coach' | 'onboarding';
  cohortId?: string;
  emailHash?: string;
  phoneHash?: string;
  displayName?: string;
  institution?: string;
  department?: string;
  programme?: string;
  level?: string;
  academicGoal?: string;
  duplicateEmailDetected: boolean;
  duplicatePhoneDetected: boolean;
  preservesExistingBaseline: boolean;
  requiresVerificationOrApproval: boolean;
  status: 'pending_verification' | 'pending_approval' | 'recorded_onboarding';
  receivedAt: string;
}

interface CommsStoreState {
  processedTallyKeys: string[];
  submissions: TallySubmissionSummary[];
  intakes: StoredRegistrationIntake[];
  alerts: CoachAlertRecord[];
  deliveries: CommsDeliveryLog[];
  contacts: Record<string, ServerContactConsentRecord>;
}

const MAX_PROCESSED_KEYS = 2000;
const MAX_SUBMISSIONS = 500;
const MAX_INTAKES = 500;
const MAX_ALERTS = 500;
const MAX_DELIVERIES = 1000;

export function getCommsStorageDir(): string {
  const configured = process.env.COMMS_STORAGE_DIR?.trim();
  return path.resolve(configured || path.join(process.cwd(), 'comms_storage'));
}

function getStoreFilePath(): string {
  const base = getCommsStorageDir();
  if (!fs.existsSync(base)) {
    fs.mkdirSync(base, { recursive: true });
  }
  const target = path.resolve(base, 'comms_state.json');
  if (!target.startsWith(`${base}${path.sep}`)) {
    throw new Error('Comms storage path escaped configured base directory.');
  }
  return target;
}

function emptyState(): CommsStoreState {
  return {
    processedTallyKeys: [],
    submissions: [],
    intakes: [],
    alerts: [],
    deliveries: [],
    contacts: {},
  };
}

function loadState(): CommsStoreState {
  const filePath = getStoreFilePath();
  if (!fs.existsSync(filePath)) {
    return emptyState();
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<CommsStoreState>;
    return {
      processedTallyKeys: Array.isArray(raw.processedTallyKeys) ? raw.processedTallyKeys : [],
      submissions: Array.isArray(raw.submissions) ? raw.submissions : [],
      intakes: Array.isArray(raw.intakes) ? raw.intakes : [],
      alerts: Array.isArray(raw.alerts) ? raw.alerts : [],
      deliveries: Array.isArray(raw.deliveries) ? raw.deliveries : [],
      contacts: raw.contacts && typeof raw.contacts === 'object' ? raw.contacts : {},
    };
  } catch {
    return emptyState();
  }
}

function saveState(state: CommsStoreState): void {
  const filePath = getStoreFilePath();
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function hashIdentifier(value: string): string {
  return crypto.createHash('sha256').update(value.trim().toLowerCase()).digest('hex').slice(0, 24);
}

export function hasProcessedTallyKey(key: string): boolean {
  const state = loadState();
  return state.processedTallyKeys.includes(key);
}

export function recordTallySubmission(params: {
  dedupKey: string;
  summary: TallySubmissionSummary;
  intake?: Omit<StoredRegistrationIntake, 'duplicateEmailDetected' | 'duplicatePhoneDetected'> & {
    rawEmail?: string;
    rawPhone?: string;
  };
  alert?: Omit<CoachAlertRecord, 'id' | 'status' | 'createdAt'>;
}): {
  duplicate: boolean;
  submission: TallySubmissionSummary;
  alertCreated: CoachAlertRecord | null;
  intakeRecorded: StoredRegistrationIntake | null;
} {
  const state = loadState();
  if (state.processedTallyKeys.includes(params.dedupKey)) {
    const existing = state.submissions.find(
      (s) => s.submissionId === params.summary.submissionId || s.eventId === params.summary.eventId,
    );
    return {
      duplicate: true,
      submission: existing ?? params.summary,
      alertCreated: null,
      intakeRecorded: null,
    };
  }

  state.processedTallyKeys.push(params.dedupKey);
  if (state.processedTallyKeys.length > MAX_PROCESSED_KEYS) {
    state.processedTallyKeys = state.processedTallyKeys.slice(-MAX_PROCESSED_KEYS);
  }

  state.submissions.unshift(params.summary);
  if (state.submissions.length > MAX_SUBMISSIONS) {
    state.submissions.length = MAX_SUBMISSIONS;
  }

  let intakeRecorded: StoredRegistrationIntake | null = null;
  if (params.intake) {
    const emailHash = params.intake.rawEmail ? hashIdentifier(params.intake.rawEmail) : undefined;
    const phoneDigits = params.intake.rawPhone ? params.intake.rawPhone.replace(/\D+/g, '') : '';
    const phoneHash = phoneDigits.length >= 7 ? hashIdentifier(phoneDigits) : undefined;

    const duplicateEmailDetected = Boolean(
      emailHash &&
        (state.intakes.some((i) => i.emailHash === emailHash) ||
          Object.values(state.contacts).some(
            (c) => c.email && hashIdentifier(c.email) === emailHash,
          )),
    );
    const duplicatePhoneDetected = Boolean(
      phoneHash &&
        (state.intakes.some((i) => i.phoneHash === phoneHash) ||
          Object.values(state.contacts).some(
            (c) => c.phoneNumber && hashIdentifier(c.phoneNumber.replace(/\D+/g, '')) === phoneHash,
          )),
    );

    const { rawEmail: _e, rawPhone: _p, ...safeIntake } = params.intake;
    intakeRecorded = {
      ...safeIntake,
      emailHash,
      phoneHash,
      duplicateEmailDetected,
      duplicatePhoneDetected,
    };
    state.intakes.unshift(intakeRecorded);
    if (state.intakes.length > MAX_INTAKES) {
      state.intakes.length = MAX_INTAKES;
    }
  }

  let alertCreated: CoachAlertRecord | null = null;
  if (params.alert) {
    const alreadyExists = state.alerts.some((a) => a.submissionId === params.alert!.submissionId);
    if (!alreadyExists) {
      alertCreated = {
        ...params.alert,
        id: `alt_${crypto.randomUUID().slice(0, 12)}`,
        status: 'open',
        createdAt: new Date().toISOString(),
      };
      state.alerts.unshift(alertCreated);
      if (state.alerts.length > MAX_ALERTS) {
        state.alerts.length = MAX_ALERTS;
      }
    }
  }

  saveState(state);
  return { duplicate: false, submission: params.summary, alertCreated, intakeRecorded };
}

export function upsertContactConsent(record: Omit<ServerContactConsentRecord, 'updatedAt'>): ServerContactConsentRecord {
  const state = loadState();
  const prev = state.contacts[record.userId];
  const next: ServerContactConsentRecord = {
    ...prev,
    ...record,
    email: record.email?.trim() || prev?.email,
    phoneNumber: record.phoneNumber?.trim() || prev?.phoneNumber,
    updatedAt: new Date().toISOString(),
  };
  state.contacts[record.userId] = next;
  saveState(state);
  return next;
}

export function getContactConsent(userId: string): ServerContactConsentRecord | null {
  const state = loadState();
  return state.contacts[userId] ?? null;
}

export function listCohortCoachContacts(cohortId: string): ServerContactConsentRecord[] {
  const state = loadState();
  return Object.values(state.contacts).filter(
    (c) => c.cohortId === cohortId && c.role === 'coach',
  );
}

export function findSentDeliveryByDedupKey(dedupKey: string): CommsDeliveryLog | null {
  const state = loadState();
  return state.deliveries.find((d) => d.dedupKey === dedupKey && d.status === 'sent') ?? null;
}

export function recordCommsDelivery(params: {
  id?: string;
  dedupKey: string;
  eventKind: CommsDeliveryLog['eventKind'];
  cohortId: string;
  weekId?: string;
  recipientUserId: string;
  recipientLabel: string;
  channel: CommsChannel;
  provider: string;
  status: CommsDeliveryStatus;
  errorReason?: string;
  providerMessageId?: string;
  createdBy: string;
}): CommsDeliveryLog {
  const state = loadState();
  const now = new Date().toISOString();
  if (params.id) {
    const existing = state.deliveries.find((d) => d.id === params.id);
    if (existing) {
      existing.status = params.status;
      existing.provider = params.provider;
      existing.errorReason = params.errorReason;
      existing.providerMessageId = params.providerMessageId;
      existing.attemptCount += 1;
      existing.updatedAt = now;
      saveState(state);
      return existing;
    }
  }

  const entry: CommsDeliveryLog = {
    id: `dlv_${crypto.randomUUID().slice(0, 12)}`,
    dedupKey: params.dedupKey,
    eventKind: params.eventKind,
    cohortId: params.cohortId,
    weekId: params.weekId,
    recipientUserId: params.recipientUserId,
    recipientLabel: params.recipientLabel.slice(0, 120),
    channel: params.channel,
    provider: params.provider,
    status: params.status,
    errorReason: params.errorReason?.slice(0, 240),
    providerMessageId: params.providerMessageId?.slice(0, 120),
    attemptCount: 1,
    createdBy: params.createdBy,
    createdAt: now,
    updatedAt: now,
  };
  state.deliveries.unshift(entry);
  if (state.deliveries.length > MAX_DELIVERIES) {
    state.deliveries.length = MAX_DELIVERIES;
  }
  saveState(state);
  return entry;
}

export function getCommsDeliveryById(deliveryId: string): CommsDeliveryLog | null {
  const state = loadState();
  return state.deliveries.find((d) => d.id === deliveryId) ?? null;
}

export function acknowledgeCoachAlert(alertId: string, actorUid: string): CoachAlertRecord | null {
  const state = loadState();
  const found = state.alerts.find((a) => a.id === alertId);
  if (!found) return null;
  found.status = 'acknowledged';
  found.acknowledgedBy = actorUid;
  found.acknowledgedAt = new Date().toISOString();
  saveState(state);
  return found;
}

export function getCohortCommsOverview(cohortId: string): {
  submissions: TallySubmissionSummary[];
  alerts: CoachAlertRecord[];
  deliveries: CommsDeliveryLog[];
  intakes: StoredRegistrationIntake[];
} {
  const state = loadState();
  return {
    submissions: state.submissions.filter((s) => s.cohortId === cohortId).slice(0, 50),
    alerts: state.alerts.filter((a) => a.cohortId === cohortId).slice(0, 50),
    deliveries: state.deliveries.filter((d) => d.cohortId === cohortId).slice(0, 100),
    intakes: state.intakes.filter((i) => !i.cohortId || i.cohortId === cohortId).slice(0, 40),
  };
}
