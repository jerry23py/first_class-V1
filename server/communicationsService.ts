import type {
  CoachAlertRecord,
  CommsChannel,
  CommsDeliveryLog,
  CommsDeliveryStatus,
  CommsIntegrationStatus,
} from '../src/types/domain.ts';
import {
  fetchFirestoreDocAsUser,
  readFirestoreStr,
  verifyAdminAccess,
} from './authMiddleware.ts';
import {
  findSentDeliveryByDedupKey,
  getContactConsent,
  listCohortCoachContacts,
  recordCommsDelivery,
  type ServerContactConsentRecord,
} from './commsStore.ts';
import type { VerifiedFirebaseToken } from './firebaseTokenVerifier.ts';

function isSafeHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function getEmailProviderConfig(): {
  configured: boolean;
  provider: 'none';
  missingEnvVars: string[];
} {
  return {
    configured: false,
    provider: 'none',
    missingEnvVars: [],
  };
}

export function getWhatsAppProviderConfig(): {
  configured: boolean;
  provider: 'twilio' | 'none';
  missingEnvVars: string[];
  twilioAccountSid?: string;
  twilioAuthToken?: string;
  twilioFrom?: string;
} {
  const twilioSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const twilioToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const twilioFrom = (process.env.TWILIO_WHATSAPP_FROM || '').trim();
  if (twilioSid && twilioToken && twilioFrom) {
    return {
      configured: true,
      provider: 'twilio',
      missingEnvVars: [],
      twilioAccountSid: twilioSid,
      twilioAuthToken: twilioToken,
      twilioFrom,
    };
  }

  return {
    configured: false,
    provider: 'none',
    missingEnvVars: [
      ...(!twilioSid ? ['TWILIO_ACCOUNT_SID'] : []),
      ...(!twilioToken ? ['TWILIO_AUTH_TOKEN'] : []),
      ...(!twilioFrom ? ['TWILIO_WHATSAPP_FROM'] : []),
    ],
  };
}

export function getCommsIntegrationStatus(): CommsIntegrationStatus {
  const email = getEmailProviderConfig();
  const whatsapp = getWhatsAppProviderConfig();
  const weeklyUrl = (process.env.TALLY_WEEKLY_FORM_URL || '').trim();

  return {
    tallyWebhookConfigured: Boolean(process.env.TALLY_WEBHOOK_SECRET?.trim()),
    tallyWeeklyFormUrl: isSafeHttpsUrl(weeklyUrl) ? weeklyUrl : '',
    emailConfigured: email.configured,
    emailProvider: email.provider,
    whatsappConfigured: whatsapp.configured,
    whatsappProvider: whatsapp.provider,
    missingEmailEnvVars: email.missingEnvVars,
    missingWhatsappEnvVars: whatsapp.missingEnvVars,
  };
}

export interface ChannelSendResult {
  ok: boolean;
  provider: string;
  status: 'sent' | 'failed' | 'unavailable';
  providerMessageId?: string;
  errorReason?: string;
}

export async function sendEmailMessage(_params: {
  to: string;
  subject: string;
  text: string;
}): Promise<ChannelSendResult> {
  return {
    ok: false,
    provider: 'none',
    status: 'unavailable',
    errorReason: 'Automated email delivery is not enabled. Use WhatsApp (Twilio) or the Email quick-link.',
  };
}

export function normalizeWhatsAppDigits(phone: string): string {
  return phone.replace(/\D+/g, '');
}

export async function sendWhatsAppMessage(params: {
  toPhone: string;
  body: string;
}): Promise<ChannelSendResult> {
  const cfg = getWhatsAppProviderConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      provider: 'none',
      status: 'unavailable',
      errorReason: 'WhatsApp provider not configured.',
    };
  }
  const digits = normalizeWhatsAppDigits(params.toPhone);
  if (digits.length < 7 || digits.length > 16) {
    return {
      ok: false,
      provider: cfg.provider,
      status: 'failed',
      errorReason: 'Recipient WhatsApp phone number is invalid.',
    };
  }

  try {
    const fromFormatted = cfg.twilioFrom!.startsWith('whatsapp:')
      ? cfg.twilioFrom!
      : `whatsapp:${cfg.twilioFrom!}`;
    const toFormatted = `whatsapp:+${digits}`;
    const form = new URLSearchParams({
      From: fromFormatted,
      To: toFormatted,
      Body: params.body.slice(0, 1200),
    });
    const auth = Buffer.from(`${cfg.twilioAccountSid}:${cfg.twilioAuthToken}`).toString('base64');
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.twilioAccountSid!)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) {
      return {
        ok: false,
        provider: 'twilio',
        status: 'failed',
        errorReason: `Twilio WhatsApp API rejected message (HTTP ${response.status}).`,
      };
    }
    const data = (await response.json()) as { sid?: string };
    return {
      ok: true,
      provider: 'twilio',
      status: 'sent',
      providerMessageId: data.sid,
    };
  } catch (err) {
    return {
      ok: false,
      provider: cfg.provider,
      status: 'failed',
      errorReason: err instanceof Error ? err.message.slice(0, 180) : 'WhatsApp network error.',
    };
  }
}

export function buildWeeklyCheckInInviteText(params: {
  displayName: string;
  weekLabel: string;
  formUrl: string;
  appUrl?: string;
}): string {
  const firstName = params.displayName.trim().split(/\s+/)[0] || 'Scholar';
  const lines = [
    `Hello ${firstName},`,
    `It is time for your FIRST CLASS weekly check-in (${params.weekLabel}).`,
    `Please complete your short reflection here: ${params.formUrl}`,
  ];
  if (params.appUrl && isSafeHttpsUrl(params.appUrl)) {
    lines.push(`Portal: ${params.appUrl}`);
  }
  lines.push('Reply STOP or update your notification preferences in FIRST CLASS to opt out.');
  return lines.join('\n\n');
}

/**
 * Privacy-safe alert text: never embeds stress scores, grades, or sensitive academic notes in WhatsApp.
 */
export function buildCoachAlertMessageText(params: {
  channel: CommsChannel;
  alert: CoachAlertRecord;
  appUrl?: string;
}): string {
  const baseUrl = params.appUrl && isSafeHttpsUrl(params.appUrl) ? params.appUrl.replace(/\/+$/, '') : '';
  const link = baseUrl ? `${baseUrl}${params.alert.deepLinkPath}` : params.alert.deepLinkPath;
  if (params.channel === 'whatsapp') {
    return `FIRST CLASS Academic Coach alert: A new weekly check-in requires review (${params.alert.severity}). Sign in to view the authorised record: ${link}`;
  }
  return [
    `FIRST CLASS Academic Coach Alert (${params.alert.severity.toUpperCase()})`,
    '',
    `Student: ${params.alert.studentLabel}`,
    `Summary: ${params.alert.summary}`,
    `Signals: ${params.alert.reasons.join(' · ')}`,
    '',
    `Review authorised record in FIRST CLASS: ${link}`,
  ].join('\n');
}

export async function dispatchToRecipientChannels(params: {
  eventKind: CommsDeliveryLog['eventKind'];
  cohortId: string;
  weekId?: string;
  recipientUserId: string;
  recipientLabel: string;
  contact: ServerContactConsentRecord | null;
  channels: CommsChannel[];
  subject: string;
  emailText: string;
  whatsappText: string;
  dedupPrefix: string;
  createdBy: string;
  allowRetrySent?: boolean;
  retryDeliveryId?: string;
  emailSender?: typeof sendEmailMessage;
  whatsappSender?: typeof sendWhatsAppMessage;
}): Promise<CommsDeliveryLog[]> {
  const emailSend = params.emailSender ?? sendEmailMessage;
  const waSend = params.whatsappSender ?? sendWhatsAppMessage;
  const results: CommsDeliveryLog[] = [];

  for (const channel of params.channels) {
    const dedupKey = `${params.dedupPrefix}:${params.recipientUserId}:${channel}`;
    if (!params.allowRetrySent && !params.retryDeliveryId && findSentDeliveryByDedupKey(dedupKey)) {
      results.push(
        recordCommsDelivery({
          dedupKey,
          eventKind: params.eventKind,
          cohortId: params.cohortId,
          weekId: params.weekId,
          recipientUserId: params.recipientUserId,
          recipientLabel: params.recipientLabel,
          channel,
          provider: 'guard',
          status: 'duplicate_blocked',
          errorReason: 'Already sent for this week and channel.',
          createdBy: params.createdBy,
        }),
      );
      continue;
    }

    if (channel === 'email') {
      if (params.contact && !params.contact.emailEnabled) {
        results.push(
          recordCommsDelivery({
            id: params.retryDeliveryId,
            dedupKey,
            eventKind: params.eventKind,
            cohortId: params.cohortId,
            weekId: params.weekId,
            recipientUserId: params.recipientUserId,
            recipientLabel: params.recipientLabel,
            channel,
            provider: 'consent',
            status: 'skipped_opted_out',
            errorReason: 'Student opted out of email notifications.',
            createdBy: params.createdBy,
          }),
        );
        continue;
      }
      if (!params.contact?.email) {
        results.push(
          recordCommsDelivery({
            id: params.retryDeliveryId,
            dedupKey,
            eventKind: params.eventKind,
            cohortId: params.cohortId,
            weekId: params.weekId,
            recipientUserId: params.recipientUserId,
            recipientLabel: params.recipientLabel,
            channel,
            provider: getEmailProviderConfig().provider,
            status: 'failed',
            errorReason: 'No verified email stored in communication preferences yet.',
            createdBy: params.createdBy,
          }),
        );
        continue;
      }
      const res = await emailSend({
        to: params.contact.email,
        subject: params.subject,
        text: params.emailText,
      });
      results.push(
        recordCommsDelivery({
          id: params.retryDeliveryId,
          dedupKey,
          eventKind: params.eventKind,
          cohortId: params.cohortId,
          weekId: params.weekId,
          recipientUserId: params.recipientUserId,
          recipientLabel: params.recipientLabel,
          channel,
          provider: res.provider,
          status: res.status as CommsDeliveryStatus,
          errorReason: res.errorReason,
          providerMessageId: res.providerMessageId,
          createdBy: params.createdBy,
        }),
      );
    } else {
      if (params.contact && !params.contact.whatsappEnabled) {
        results.push(
          recordCommsDelivery({
            id: params.retryDeliveryId,
            dedupKey,
            eventKind: params.eventKind,
            cohortId: params.cohortId,
            weekId: params.weekId,
            recipientUserId: params.recipientUserId,
            recipientLabel: params.recipientLabel,
            channel,
            provider: 'consent',
            status: 'skipped_opted_out',
            errorReason: 'Student opted out of WhatsApp notifications.',
            createdBy: params.createdBy,
          }),
        );
        continue;
      }
      if (!params.contact?.phoneNumber) {
        results.push(
          recordCommsDelivery({
            id: params.retryDeliveryId,
            dedupKey,
            eventKind: params.eventKind,
            cohortId: params.cohortId,
            weekId: params.weekId,
            recipientUserId: params.recipientUserId,
            recipientLabel: params.recipientLabel,
            channel,
            provider: getWhatsAppProviderConfig().provider,
            status: 'failed',
            errorReason: 'No WhatsApp phone number saved in communication preferences yet.',
            createdBy: params.createdBy,
          }),
        );
        continue;
      }
      const res = await waSend({
        toPhone: params.contact.phoneNumber,
        body: params.whatsappText,
      });
      results.push(
        recordCommsDelivery({
          id: params.retryDeliveryId,
          dedupKey,
          eventKind: params.eventKind,
          cohortId: params.cohortId,
          weekId: params.weekId,
          recipientUserId: params.recipientUserId,
          recipientLabel: params.recipientLabel,
          channel,
          provider: res.provider,
          status: res.status as CommsDeliveryStatus,
          errorReason: res.errorReason,
          providerMessageId: res.providerMessageId,
          createdBy: params.createdBy,
        }),
      );
    }
  }

  return results;
}

/**
 * Notify assigned Academic Coaches for a cohort when a processed report requires attention.
 * Never exposes sensitive academic scores inside WhatsApp messages.
 */
export async function notifyAssignedCoachesOfAlert(params: {
  alert: CoachAlertRecord;
  appUrl?: string;
}): Promise<CommsDeliveryLog[]> {
  const coaches = listCohortCoachContacts(params.alert.cohortId);
  const activeChannels: CommsChannel[] = getEmailProviderConfig().configured
    ? ['email', 'whatsapp']
    : ['whatsapp'];
  const logs: CommsDeliveryLog[] = [];
  for (const coach of coaches) {
    const sent = await dispatchToRecipientChannels({
      eventKind: 'coach_alert',
      cohortId: params.alert.cohortId,
      recipientUserId: coach.userId,
      recipientLabel: coach.displayName || 'Academic Coach',
      contact: getContactConsent(coach.userId),
      channels: activeChannels,
      subject: `FIRST CLASS Coach Alert (${params.alert.severity.toUpperCase()})`,
      emailText: buildCoachAlertMessageText({ channel: 'email', alert: params.alert, appUrl: params.appUrl }),
      whatsappText: buildCoachAlertMessageText({ channel: 'whatsapp', alert: params.alert, appUrl: params.appUrl }),
      dedupPrefix: `coach_alert:${params.alert.submissionId}`,
      createdBy: 'system_tally_webhook',
    });
    logs.push(...sent);
  }
  return logs;
}

export async function verifyCohortCoachOrAdmin(params: {
  verified: VerifiedFirebaseToken;
  bearerToken: string;
  cohortId: string;
  projectId: string;
  databaseId: string;
  superAdminEmails: Set<string>;
}): Promise<{ allowed: boolean; isAdmin: boolean; reason?: string }> {
  const adminCheck = await verifyAdminAccess({
    verified: params.verified,
    bearerToken: params.bearerToken,
    projectId: params.projectId,
    databaseId: params.databaseId,
    superAdminEmails: params.superAdminEmails,
  });
  if (adminCheck.allowed) {
    return { allowed: true, isAdmin: true };
  }

  try {
    const mem = await fetchFirestoreDocAsUser({
      projectId: params.projectId,
      databaseId: params.databaseId,
      docPath: `cohortMemberships/${params.cohortId}_${params.verified.uid}`,
      bearerToken: params.bearerToken,
    });
    if (!mem.ok) {
      return { allowed: false, isAdmin: false, reason: 'You are not assigned as an Academic Coach for this cohort.' };
    }
    const role = readFirestoreStr(mem.fields, 'roleInCohort');
    const status = readFirestoreStr(mem.fields, 'status');
    if (role !== 'coach' || status !== 'active') {
      return { allowed: false, isAdmin: false, reason: 'Active Academic Coach role in this cohort is required.' };
    }
    return { allowed: true, isAdmin: false };
  } catch {
    return { allowed: false, isAdmin: false, reason: 'Unable to verify cohort assignment.' };
  }
}

export async function verifyStudentBelongsToCohort(params: {
  cohortId: string;
  studentUserId: string;
  bearerToken: string;
  projectId: string;
  databaseId: string;
}): Promise<{ valid: boolean; displayName?: string }> {
  try {
    const mem = await fetchFirestoreDocAsUser({
      projectId: params.projectId,
      databaseId: params.databaseId,
      docPath: `cohortMemberships/${params.cohortId}_${params.studentUserId}`,
      bearerToken: params.bearerToken,
    });
    if (!mem.ok) return { valid: false };
    const role = readFirestoreStr(mem.fields, 'roleInCohort');
    const status = readFirestoreStr(mem.fields, 'status');
    if (role !== 'student' || status !== 'active') return { valid: false };
    return {
      valid: true,
      displayName: readFirestoreStr(mem.fields, 'displayName') || undefined,
    };
  } catch {
    return { valid: false };
  }
}
