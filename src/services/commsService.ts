import { auth } from '../lib/firebase.ts';
import type {
  CoachAlertRecord,
  CommsChannel,
  CommsDeliveryLog,
  CommsIntegrationStatus,
  StudentCommsPreference,
  TallySubmissionSummary,
} from '../types/domain.ts';

async function getBearerHeaders(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to access communication settings.');
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

export interface CohortCommsOverviewResponse {
  ok: boolean;
  status: CommsIntegrationStatus;
  submissions: TallySubmissionSummary[];
  alerts: CoachAlertRecord[];
  deliveries: CommsDeliveryLog[];
}

export interface WeeklyCheckInSendSummary {
  sent: number;
  failed: number;
  unavailable: number;
  optedOut: number;
  duplicateBlocked: number;
  unauthorizedSkipped: number;
}

export async function fetchCommsStatus(): Promise<CommsIntegrationStatus> {
  const headers = await getBearerHeaders();
  const res = await fetch('/api/comms/status', { headers });
  const data = (await res.json()) as CommsIntegrationStatus & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load communication integration status.');
  }
  return data;
}

export async function syncMyCommsPreferences(params: {
  cohortId: string;
  displayName?: string;
  phoneNumber?: string;
  emailEnabled: boolean;
  whatsappEnabled: boolean;
}): Promise<StudentCommsPreference> {
  const headers = await getBearerHeaders();
  const res = await fetch('/api/comms/preferences', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as { preference?: StudentCommsPreference; error?: string };
  if (!res.ok || !data.preference) {
    throw new Error(data.error || 'Unable to save communication consent preferences.');
  }
  return data.preference;
}

export async function fetchCohortCommsOverview(cohortId: string): Promise<CohortCommsOverviewResponse> {
  const headers = await getBearerHeaders();
  const res = await fetch(`/api/comms/cohorts/${encodeURIComponent(cohortId)}/overview`, { headers });
  const data = (await res.json()) as CohortCommsOverviewResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load cohort communication records.');
  }
  return data;
}

export async function sendWeeklyCheckInToStudents(params: {
  cohortId: string;
  weekId: string;
  weekLabel: string;
  formUrl?: string;
  channels: CommsChannel[];
  recipients: Array<{ userId: string; displayName: string }>;
}): Promise<{
  results: CommsDeliveryLog[];
  rejectedStudentIds: string[];
  summary: WeeklyCheckInSendSummary;
}> {
  const headers = await getBearerHeaders();
  const res = await fetch('/api/comms/weekly-checkins/send', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    results?: CommsDeliveryLog[];
    rejectedStudentIds?: string[];
    summary?: WeeklyCheckInSendSummary;
    error?: string;
  };
  if (!res.ok || !data.results || !data.summary) {
    throw new Error(data.error || 'Failed to dispatch weekly check-in messages.');
  }
  return {
    results: data.results,
    rejectedStudentIds: data.rejectedStudentIds ?? [],
    summary: data.summary,
  };
}

export async function retryCommsDelivery(params: {
  deliveryId: string;
  formUrl?: string;
}): Promise<CommsDeliveryLog> {
  const headers = await getBearerHeaders();
  const res = await fetch(`/api/comms/deliveries/${encodeURIComponent(params.deliveryId)}/retry`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ formUrl: params.formUrl }),
  });
  const data = (await res.json()) as { delivery?: CommsDeliveryLog; error?: string };
  if (!res.ok || !data.delivery) {
    throw new Error(data.error || 'Failed to retry delivery.');
  }
  return data.delivery;
}

export async function acknowledgeCohortAlert(params: {
  alertId: string;
  cohortId: string;
}): Promise<CoachAlertRecord> {
  const headers = await getBearerHeaders();
  const res = await fetch(`/api/comms/alerts/${encodeURIComponent(params.alertId)}/acknowledge`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ cohortId: params.cohortId }),
  });
  const data = (await res.json()) as { alert?: CoachAlertRecord; error?: string };
  if (!res.ok || !data.alert) {
    throw new Error(data.error || 'Failed to acknowledge alert.');
  }
  return data.alert;
}
