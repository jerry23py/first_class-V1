import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import {
  generateAiCoachBriefing,
  serverAiCoachRequestSchema,
} from './server/aiCoachService.ts';
import { verifySuperAdminAccess } from './server/authMiddleware.ts';
import {
  MAX_AVATAR_UPLOAD_BYTES,
  deleteUserAvatar,
  getUserAvatar,
  isValidAvatarUserId,
  saveUserAvatar,
} from './server/avatarStore.ts';
import {
  courseOutlineParseRequestSchema,
  parseCourseOutlineWithGemini,
} from './server/courseImportService.ts';
import {
  extractBearerToken,
  verifyFirebaseIdToken,
} from './server/firebaseTokenVerifier.ts';
import {
  verifyAdminForMedia,
  verifyStudentVideoAccess,
} from './server/mediaAuth.ts';
import {
  loadCohortProgressionForUser,
  verifyStudentWeekAccess,
} from './server/progressionAuth.ts';
import {
  MAX_CAPTIONS_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  SUPPORTED_VIDEO_MIME_MAP,
  attachCaptionsToAsset,
  deleteVideoAsset,
  generateVideoId,
  getMediaStorageDir,
  getVideoAsset,
  hasValidVideoMagicBytes,
  isValidVideoId,
  loadVideoAssets,
  parseHttpByteRange,
  resolveConfinedMediaPath,
  resolveVideoExtension,
  sanitizeOriginalFilename,
  signMediaPlaybackTicket,
  upsertVideoAsset,
  verifyMediaPlaybackTicket,
} from './server/mediaStore.ts';
import {
  buildOpsTelemetrySnapshot,
  enforceRateLimit,
  recordAiCoachCall,
  recordHttpRequest,
  recordVerifiedWebhook,
} from './server/opsStore.ts';
import { z } from 'zod';
import {
  buildWeeklyCheckInInviteText,
  dispatchToRecipientChannels,
  getCommsIntegrationStatus,
  notifyAssignedCoachesOfAlert,
  verifyCohortCoachOrAdmin,
  verifyStudentBelongsToCohort,
} from './server/communicationsService.ts';
import {
  acknowledgeCoachAlert,
  getCohortCommsOverview,
  getCommsDeliveryById,
  getContactConsent,
  recordTallySubmission,
  upsertContactConsent,
} from './server/commsStore.ts';
import {
  parseTallySubmission,
  processTallyWebhookPayload,
  tallyWebhookPayloadSchema,
  verifyTallySignature,
} from './server/tallyWebhookService.ts';
import {
  executeHostRoomControl,
  getLiveKitConfig,
  getPublicLiveStatus,
  mintLiveKitParticipantToken,
  verifyAndDecodeLiveKitWebhook,
  verifyLiveSessionAccess,
} from './server/liveKitService.ts';
import {
  recordLiveAttendanceEvent,
  summarizeSessionLedger,
} from './server/liveStore.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const BOOTSTRAPPED_ADMIN_EMAIL = 'starpress2001@gmail.com';

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

function getSuperAdminEmails(): Set<string> {
  const configured = (process.env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const emails = new Set<string>(configured);
  emails.add(BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase());
  return emails;
}

const superAdminEmails = getSuperAdminEmails();

function loadFirebaseConfig(): { projectId: string; databaseId: string; storageBucket: string } {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
    projectId?: string;
    firestoreDatabaseId?: string;
    storageBucket?: string;
  };
  const resolvedProjectId = (process.env.FIREBASE_PROJECT_ID || raw.projectId || '').trim();
  if (!resolvedProjectId) {
    throw new Error('Firebase projectId is missing from firebase-applet-config.json.');
  }
  return {
    projectId: resolvedProjectId,
    databaseId: (process.env.FIRESTORE_DATABASE_ID || raw.firestoreDatabaseId || '(default)').trim(),
    storageBucket: (raw.storageBucket || '').trim(),
  };
}

const fbConfig = loadFirebaseConfig();
const projectId = fbConfig.projectId;
const databaseId = fbConfig.databaseId;

async function verifySuperAdminRequest(req: Request, res: Response): Promise<boolean> {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return false;
  }
  try {
    const verified = await verifyFirebaseIdToken(token, projectId);
    const access = await verifySuperAdminAccess({
      verified,
      bearerToken: token,
      projectId,
      databaseId,
      superAdminEmails,
    });
    if (!access.allowed) {
      res.status(403).json({ error: access.reason || 'Super Administrator access required.' });
      return false;
    }
    return true;
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Invalid authentication token.',
    });
    return false;
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers (preserve iframe compatibility for AI Studio preview)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-XSS-Protection', '0');
    next();
  });

  // Telemetry counter middleware (API routes only)
  app.use('/api', (_req, res, next) => {
    res.on('finish', () => {
      recordHttpRequest(res.statusCode);
    });
    next();
  });

  // LiveKit signed webhook receiver (must run before express.json to preserve exact signed bytes)
  app.post(
    '/api/live/webhooks/livekit',
    express.raw({ type: '*/*', limit: '256kb' }),
    async (req: Request, res: Response) => {
      const ip = req.ip || 'unknown';
      const allowed = await enforceRateLimit(`webhook:livekit:${ip}`, 120, 60);
      if (!allowed) {
        res.status(429).json({ error: 'Webhook rate limit exceeded.' });
        return;
      }
      const config = getLiveKitConfig();
      if (!config.configured) {
        res.status(503).json({ error: 'LiveKit is not configured on this server.' });
        return;
      }
      const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
      if (!rawBody) {
        res.status(400).json({ error: 'Empty webhook payload.' });
        return;
      }
      try {
        const event = await verifyAndDecodeLiveKitWebhook({
          config,
          rawBody,
          authHeader: req.header('authorization'),
        });
        const eventType = event.event;
        const roomName = event.room?.name || '';
        const timestampMs = event.createdAt ? Number(event.createdAt) * 1000 : Date.now();
        if (
          eventType === 'room_started' ||
          eventType === 'room_finished' ||
          eventType === 'participant_joined' ||
          eventType === 'participant_left'
        ) {
          let role: 'host' | 'participant' = 'participant';
          if (event.participant?.metadata) {
            try {
              const meta = JSON.parse(event.participant.metadata) as { role?: string };
              if (meta.role === 'host') role = 'host';
            } catch {
              role = 'participant';
            }
          }
          recordLiveAttendanceEvent({
            eventId: event.id || `${eventType}_${roomName}_${event.participant?.sid || ''}_${timestampMs}`,
            eventType,
            roomName,
            timestampMs: Number.isFinite(timestampMs) ? timestampMs : Date.now(),
            userId: event.participant?.identity,
            displayName: event.participant?.name,
            role,
            participantSid: event.participant?.sid,
          });
          recordVerifiedWebhook({
            id: event.id || `lk_${eventType}_${Date.now()}`,
            formName: 'livekit',
            eventType,
            legacyRiskBand: 'none',
            receivedAt: new Date(Number.isFinite(timestampMs) ? timestampMs : Date.now()).toISOString(),
          });
        }
        res.status(200).json({ ok: true });
      } catch (err) {
        console.warn('Rejected LiveKit webhook:', err instanceof Error ? err.message : 'invalid');
        res.status(401).json({ error: 'Invalid LiveKit webhook signature.' });
      }
    },
  );

  // Capture raw request body exclusively for webhook HMAC signature verification
  app.use(
    express.json({
      limit: '128kb',
      verify: (req, _res, buf) => {
        const rawReq = req as RawBodyRequest;
        if (rawReq.originalUrl?.startsWith('/api/webhooks/')) {
          rawReq.rawBody = Buffer.from(buf);
        }
      },
    }),
  );

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'first-class-aios' });
  });

  // Module 20: Protected Platform Ops telemetry endpoint (verified Super Admin only)
  app.get('/api/ops/telemetry', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const ipAllowed = await enforceRateLimit(`ops:ip:${ip}`, 30, 60);
    if (!ipAllowed) {
      res.status(429).json({ error: 'Too many telemetry requests. Please wait a moment.' });
      return;
    }
    if (!(await verifySuperAdminRequest(req, res))) return;
    res.status(200).json(buildOpsTelemetrySnapshot());
  });

  // Super Admin Control Centre: read-only boolean integration configuration status (never exposes secrets)
  app.get('/api/super-admin/integration-status', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const ipAllowed = await enforceRateLimit(`sa-status:ip:${ip}`, 30, 60);
    if (!ipAllowed) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
      return;
    }
    if (!(await verifySuperAdminRequest(req, res))) return;

    const commsStatus = getCommsIntegrationStatus();
    res.status(200).json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      tallyWebhookConfigured: commsStatus.tallyWebhookConfigured,
      tallyWeeklyFormConfigured: Boolean(commsStatus.tallyWeeklyFormUrl),
      emailConfigured: commsStatus.emailConfigured,
      emailProvider: commsStatus.emailProvider,
      whatsappConfigured: commsStatus.whatsappConfigured,
      whatsappProvider: commsStatus.whatsappProvider,
      upstashRedisConfigured: Boolean(
        process.env.UPSTASH_REDIS_REST_URL?.trim() &&
          process.env.UPSTASH_REDIS_REST_TOKEN?.trim(),
      ),
      superAdminAllowlistConfigured: Boolean(process.env.SUPER_ADMIN_EMAILS?.trim()),
      liveKitConfigured: getLiveKitConfig().configured,
      liveRecordingConfigured: getLiveKitConfig().recordingConfigured,
      emailVerificationEnforced: true,
      externalStorageMigrationDeferred: true,
      smsWhatsappDeferred: !commsStatus.whatsappConfigured,
      paymentsDeferred: true,
      timestamp: new Date().toISOString(),
    });
  });

  // Module 12 / Tally Webhook Integration (HMAC-SHA256 verified, idempotent, multi-purpose)
  app.post('/api/webhooks/tally', async (req: RawBodyRequest, res: Response) => {
    const ip = req.ip || 'unknown';
    const allowed = await enforceRateLimit(`webhook:tally:${ip}`, 30, 60);
    if (!allowed) {
      res.status(429).json({ error: 'Webhook rate limit exceeded.' });
      return;
    }

    const secret = process.env.TALLY_WEBHOOK_SECRET?.trim() || '';
    if (!secret) {
      res.status(503).json({
        error: 'Tally webhook receiver is not configured. Set TALLY_WEBHOOK_SECRET in Settings > Secrets.',
      });
      return;
    }

    const rawBody = req.rawBody;
    const signature = req.header('tally-signature');
    if (!rawBody || !verifyTallySignature(rawBody, signature, secret)) {
      res.status(401).json({ error: 'Invalid Tally webhook signature.' });
      return;
    }

    const parsed = tallyWebhookPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid Tally webhook payload.',
      });
      return;
    }

    try {
      const processedLegacy = processTallyWebhookPayload(parsed.data);
      const parsedSubmission = parseTallySubmission(parsed.data);

      const stored = recordTallySubmission({
        dedupKey: parsedSubmission.dedupKey,
        summary: parsedSubmission.summary,
        intake: parsedSubmission.intake,
        alert:
          parsedSubmission.summary.requiresAttention && parsedSubmission.summary.cohortId
            ? {
                submissionId: parsedSubmission.summary.submissionId,
                cohortId: parsedSubmission.summary.cohortId,
                studentId: parsedSubmission.summary.studentId,
                studentLabel: parsedSubmission.summary.studentLabel || 'Student',
                severity: parsedSubmission.alertSeverity || 'warning',
                reasons: parsedSubmission.summary.attentionReasons,
                summary:
                  parsedSubmission.summary.category === 'weekly_checkin'
                    ? 'A weekly check-in requires Academic Coach attention.'
                    : parsedSubmission.summary.statusNote || 'A form submission requires review.',
                deepLinkPath: `/staff?cohort=${encodeURIComponent(parsedSubmission.summary.cohortId)}&tab=comms`,
              }
            : undefined,
      });

      if (stored.duplicate) {
        res.status(200).json({
          accepted: true,
          duplicate: true,
          submissionId: stored.submission.submissionId,
          category: stored.submission.category,
        });
        return;
      }

      if (stored.alertCreated) {
        void notifyAssignedCoachesOfAlert({
          alert: stored.alertCreated,
          appUrl: process.env.APP_URL?.trim(),
        }).catch(() => {
          console.warn('Coach notification dispatch failed for alert', stored.alertCreated?.id);
        });
      }

      recordVerifiedWebhook({
        id: processedLegacy.id,
        formName: processedLegacy.formName,
        eventType: `${parsedSubmission.summary.category}:${processedLegacy.eventType}`,
        legacyRiskBand: processedLegacy.legacyRiskBand,
        receivedAt: processedLegacy.receivedAt,
      });

      res.status(202).json({
        accepted: true,
        duplicate: false,
        category: parsedSubmission.summary.category,
        processingStatus: parsedSubmission.summary.processingStatus,
        requiresAttention: parsedSubmission.summary.requiresAttention,
        event: processedLegacy,
        note: 'Legacy weekly self-report risk bands (0-3/4-7/8+) are kept separate from the Academic Risk Engine.',
      });
    } catch {
      console.warn('Tally webhook processing failed for a verified payload (PII omitted).');
      res.status(500).json({ error: 'Unable to process Tally submission.' });
    }
  });

  // --- Coordinated Tally, Email & WhatsApp API Routes ---
  const safeIdRe = /^[a-zA-Z0-9_-]{1,128}$/;

  const commsPrefSchema = z.object({
    cohortId: z.string().regex(safeIdRe),
    displayName: z.string().trim().min(1).max(120).optional(),
    phoneNumber: z.string().trim().max(32).optional(),
    emailEnabled: z.boolean(),
    whatsappEnabled: z.boolean(),
  });

  const weeklyCheckInSendSchema = z.object({
    cohortId: z.string().regex(safeIdRe),
    weekId: z.string().regex(safeIdRe),
    weekLabel: z.string().trim().min(2).max(120),
    formUrl: z.string().trim().max(300).optional(),
    channels: z.array(z.enum(['email', 'whatsapp'])).min(1).max(2),
    recipients: z
      .array(
        z.object({
          userId: z.string().regex(safeIdRe),
          displayName: z.string().trim().min(1).max(120),
        }),
      )
      .min(1)
      .max(200),
  });

  app.get('/api/comms/status', async (req: Request, res: Response) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      await verifyFirebaseIdToken(token, projectId);
      res.status(200).json({ ok: true, ...getCommsIntegrationStatus() });
    } catch {
      res.status(401).json({ error: 'Invalid authentication token.' });
    }
  });

  app.post('/api/comms/preferences', async (req: Request, res: Response) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const parsed = commsPrefSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid communication preferences.' });
      return;
    }
    try {
      const verified = await verifyFirebaseIdToken(token, projectId);
      const coachCheck = await verifyCohortCoachOrAdmin({
        verified,
        bearerToken: token,
        cohortId: parsed.data.cohortId,
        projectId,
        databaseId,
        superAdminEmails,
      });
      const role: 'student' | 'coach' | 'admin' = coachCheck.isAdmin
        ? 'admin'
        : coachCheck.allowed
          ? 'coach'
          : 'student';

      const saved = upsertContactConsent({
        userId: verified.uid,
        cohortId: parsed.data.cohortId,
        displayName: parsed.data.displayName || verified.email || 'FIRST CLASS User',
        email: verified.emailVerified ? verified.email : undefined,
        phoneNumber: parsed.data.phoneNumber || undefined,
        emailEnabled: parsed.data.emailEnabled,
        whatsappEnabled: parsed.data.whatsappEnabled,
        role,
      });

      res.status(200).json({
        ok: true,
        preference: {
          userId: saved.userId,
          cohortId: saved.cohortId,
          hasEmail: Boolean(saved.email),
          hasPhoneNumber: Boolean(saved.phoneNumber),
          emailEnabled: saved.emailEnabled,
          whatsappEnabled: saved.whatsappEnabled,
          updatedAt: saved.updatedAt,
        },
      });
    } catch {
      res.status(401).json({ error: 'Unable to save communication preferences.' });
    }
  });

  app.get('/api/comms/cohorts/:cohortId/overview', async (req: Request, res: Response) => {
    const cohortId = String(req.params.cohortId || '');
    if (!safeIdRe.test(cohortId)) {
      res.status(400).json({ error: 'Invalid cohort ID.' });
      return;
    }
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const verified = await verifyFirebaseIdToken(token, projectId);
      const access = await verifyCohortCoachOrAdmin({
        verified,
        bearerToken: token,
        cohortId,
        projectId,
        databaseId,
        superAdminEmails,
      });
      if (!access.allowed) {
        res.status(403).json({ error: access.reason || 'Authorised Academic Coach access required.' });
        return;
      }
      res.status(200).json({
        ok: true,
        status: getCommsIntegrationStatus(),
        ...getCohortCommsOverview(cohortId),
      });
    } catch {
      res.status(401).json({ error: 'Invalid authentication token.' });
    }
  });

  app.post('/api/comms/weekly-checkins/send', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const ipAllowed = await enforceRateLimit(`comms:send:${ip}`, 20, 60);
    if (!ipAllowed) {
      res.status(429).json({ error: 'Rate limit exceeded for weekly check-in sends. Please wait a minute.' });
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const parsed = weeklyCheckInSendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid weekly check-in send request.' });
      return;
    }

    const status = getCommsIntegrationStatus();
    const resolvedFormUrl = (parsed.data.formUrl || '').trim() || status.tallyWeeklyFormUrl;
    if (!resolvedFormUrl || !/^https:\/\/.+/i.test(resolvedFormUrl)) {
      res.status(400).json({
        error: 'A valid https:// Tally weekly check-in URL is required (pass formUrl or set TALLY_WEEKLY_FORM_URL).',
      });
      return;
    }

    try {
      const verified = await verifyFirebaseIdToken(token, projectId);
      const access = await verifyCohortCoachOrAdmin({
        verified,
        bearerToken: token,
        cohortId: parsed.data.cohortId,
        projectId,
        databaseId,
        superAdminEmails,
      });
      if (!access.allowed) {
        res.status(403).json({ error: access.reason || 'Authorised Academic Coach access required.' });
        return;
      }

      const uniqueChannels = Array.from(new Set(parsed.data.channels));
      const uniqueRecipients = Array.from(
        new Map(parsed.data.recipients.map((r) => [r.userId, r])).values(),
      );
      const appUrl = process.env.APP_URL?.trim();
      const results = [];
      const rejectedStudentIds: string[] = [];

      for (const recipient of uniqueRecipients) {
        const membership = await verifyStudentBelongsToCohort({
          cohortId: parsed.data.cohortId,
          studentUserId: recipient.userId,
          bearerToken: token,
          projectId,
          databaseId,
        });
        if (!membership.valid) {
          rejectedStudentIds.push(recipient.userId);
          continue;
        }
        const safeName = membership.displayName || recipient.displayName;
        const personalizedUrl = `${resolvedFormUrl}${resolvedFormUrl.includes('?') ? '&' : '?'}cohort_id=${encodeURIComponent(parsed.data.cohortId)}&week_id=${encodeURIComponent(parsed.data.weekId)}&user_id=${encodeURIComponent(recipient.userId)}`;
        const messageText = buildWeeklyCheckInInviteText({
          displayName: safeName,
          weekLabel: parsed.data.weekLabel,
          formUrl: personalizedUrl,
          appUrl,
        });

        const logs = await dispatchToRecipientChannels({
          eventKind: 'weekly_checkin_invite',
          cohortId: parsed.data.cohortId,
          weekId: parsed.data.weekId,
          recipientUserId: recipient.userId,
          recipientLabel: safeName,
          contact: getContactConsent(recipient.userId),
          channels: uniqueChannels,
          subject: `FIRST CLASS Weekly Check-In — ${parsed.data.weekLabel}`,
          emailText: messageText,
          whatsappText: messageText,
          dedupPrefix: `weekly_checkin:${parsed.data.cohortId}:${parsed.data.weekId}`,
          createdBy: verified.uid,
        });
        results.push(...logs);
      }

      res.status(200).json({
        ok: true,
        results,
        rejectedStudentIds,
        summary: {
          sent: results.filter((r) => r.status === 'sent').length,
          failed: results.filter((r) => r.status === 'failed').length,
          unavailable: results.filter((r) => r.status === 'unavailable').length,
          optedOut: results.filter((r) => r.status === 'skipped_opted_out').length,
          duplicateBlocked: results.filter((r) => r.status === 'duplicate_blocked').length,
          unauthorizedSkipped: rejectedStudentIds.length,
        },
      });
    } catch {
      res.status(401).json({ error: 'Invalid authentication token.' });
    }
  });

  app.post('/api/comms/deliveries/:deliveryId/retry', async (req: Request, res: Response) => {
    const deliveryId = String(req.params.deliveryId || '');
    if (!safeIdRe.test(deliveryId)) {
      res.status(400).json({ error: 'Invalid delivery ID.' });
      return;
    }
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const existing = getCommsDeliveryById(deliveryId);
    if (!existing) {
      res.status(404).json({ error: 'Delivery record not found.' });
      return;
    }
    if (existing.status === 'sent') {
      res.status(409).json({ error: 'Message was already sent successfully.' });
      return;
    }

    try {
      const verified = await verifyFirebaseIdToken(token, projectId);
      const access = await verifyCohortCoachOrAdmin({
        verified,
        bearerToken: token,
        cohortId: existing.cohortId,
        projectId,
        databaseId,
        superAdminEmails,
      });
      if (!access.allowed) {
        res.status(403).json({ error: access.reason || 'Authorised Academic Coach access required.' });
        return;
      }

      const formUrl =
        (typeof req.body?.formUrl === 'string' && /^https:\/\/.+/i.test(req.body.formUrl.trim())
          ? req.body.formUrl.trim()
          : '') || getCommsIntegrationStatus().tallyWeeklyFormUrl;
      const retryUrl = formUrl
        ? `${formUrl}${formUrl.includes('?') ? '&' : '?'}cohort_id=${encodeURIComponent(existing.cohortId)}&week_id=${encodeURIComponent(existing.weekId || '')}&user_id=${encodeURIComponent(existing.recipientUserId)}`
        : process.env.APP_URL?.trim() || '';

      const messageText = buildWeeklyCheckInInviteText({
        displayName: existing.recipientLabel,
        weekLabel: existing.weekId || 'Current Week',
        formUrl: retryUrl,
        appUrl: process.env.APP_URL?.trim(),
      });

      const [updated] = await dispatchToRecipientChannels({
        eventKind: existing.eventKind,
        cohortId: existing.cohortId,
        weekId: existing.weekId,
        recipientUserId: existing.recipientUserId,
        recipientLabel: existing.recipientLabel,
        contact: getContactConsent(existing.recipientUserId),
        channels: [existing.channel],
        subject: `FIRST CLASS Weekly Check-In Reminder`,
        emailText: messageText,
        whatsappText: messageText,
        dedupPrefix: `retry:${existing.id}`,
        createdBy: verified.uid,
        allowRetrySent: true,
        retryDeliveryId: existing.id,
      });

      res.status(200).json({ ok: true, delivery: updated });
    } catch {
      res.status(401).json({ error: 'Invalid authentication token.' });
    }
  });

  app.post('/api/comms/alerts/:alertId/acknowledge', async (req: Request, res: Response) => {
    const alertId = String(req.params.alertId || '');
    const cohortId = String(req.body?.cohortId || '');
    if (!safeIdRe.test(alertId) || !safeIdRe.test(cohortId)) {
      res.status(400).json({ error: 'Valid alertId and cohortId are required.' });
      return;
    }
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const verified = await verifyFirebaseIdToken(token, projectId);
      const access = await verifyCohortCoachOrAdmin({
        verified,
        bearerToken: token,
        cohortId,
        projectId,
        databaseId,
        superAdminEmails,
      });
      if (!access.allowed) {
        res.status(403).json({ error: access.reason || 'Authorised Academic Coach access required.' });
        return;
      }
      const updated = acknowledgeCoachAlert(alertId, verified.uid);
      if (!updated) {
        res.status(404).json({ error: 'Coach alert not found.' });
        return;
      }
      res.status(200).json({ ok: true, alert: updated });
    } catch {
      res.status(401).json({ error: 'Invalid authentication token.' });
    }
  });

  app.post('/api/ai-coach/briefings', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const ipAllowed = await enforceRateLimit(`ai:ip:${ip}`, 20, 60);
    if (!ipAllowed) {
      res.status(429).json({
        error: 'Rate limit reached for AI Academic Coach briefings. Please wait a minute and try again.',
      });
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in again.' });
      return;
    }

    let verified;
    try {
      verified = await verifyFirebaseIdToken(token, projectId);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid authentication token.';
      res.status(401).json({ error: message });
      return;
    }

    const userAllowed = await enforceRateLimit(`ai:uid:${verified.uid}`, 6, 60);
    if (!userAllowed) {
      res.status(429).json({
        error: 'Rate limit reached for AI Academic Coach briefings. Please wait a minute and try again.',
      });
      return;
    }

    const parsed = serverAiCoachRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid AI Coach request payload.',
      });
      return;
    }

    try {
      recordAiCoachCall();
      const briefing = await generateAiCoachBriefing(verified.uid, parsed.data);
      res.status(200).json(briefing);
    } catch (err) {
      const status =
        typeof (err as { statusCode?: number }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : typeof (err as { status?: number }).status === 'number'
            ? (err as { status: number }).status
            : 502;
      const rawMessage = err instanceof Error ? err.message : 'Upstream AI Coach request failed.';
      console.error('AI Coach briefing error:', rawMessage);

      if (status === 403 || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
        res.status(403).json({
          error: 'The server Gemini API key could not be verified. Please check Settings > Secrets.',
        });
        return;
      }
      if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'Gemini quota reached. Please try again shortly or review your API key quota in Settings > Secrets.',
        });
        return;
      }
      res.status(status >= 400 && status < 600 ? status : 502).json({
        error: rawMessage,
      });
    }
  });

  // =========================================================================
  // Sequential Curriculum Progression & Backend Lock Enforcement (Part A)
  // =========================================================================

  app.get('/api/curriculum/:cohortId/weeks', async (req: Request, res: Response) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    let verified;
    try {
      verified = await verifyFirebaseIdToken(token, projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }
    const cohortId = String(req.params.cohortId || '').trim();
    const result = await loadCohortProgressionForUser({
      userId: verified.uid,
      cohortId,
      bearerToken: token,
      projectId,
      databaseId,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.reason });
      return;
    }
    res.status(200).json({
      ok: true,
      weeks: result.weeks,
      progression: result.overview,
    });
  });

  app.get('/api/curriculum/:cohortId/weeks/:weekId/content', async (req: Request, res: Response) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    let verified;
    try {
      verified = await verifyFirebaseIdToken(token, projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }
    const cohortId = String(req.params.cohortId || '').trim();
    const weekId = String(req.params.weekId || '').trim();
    const result = await verifyStudentWeekAccess({
      userId: verified.uid,
      cohortId,
      weekId,
      bearerToken: token,
      projectId,
      databaseId,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.reason, gate: result.gate ?? null });
      return;
    }
    res.status(200).json({
      ok: true,
      week: result.week,
      gate: result.gate,
      blocks: result.blocks,
    });
  });

  // =========================================================================
  // Student Profile Photo Storage (Magic-byte validated, path-confined, 2 MB)
  // =========================================================================

  app.post('/api/profile/avatar', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const allowed = await enforceRateLimit(`avatar-upload:ip:${ip}`, 20, 60);
    if (!allowed) {
      res.status(429).json({ error: 'Upload rate limit reached. Please wait a minute and retry.' });
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    let verified;
    try {
      verified = await verifyFirebaseIdToken(token, projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }

    const contentLength = Number(req.header('content-length') || 0);
    if (contentLength > MAX_AVATAR_UPLOAD_BYTES) {
      res.status(413).json({ error: 'Profile photo exceeds the 2 MB upload limit.' });
      return;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;

    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      total += chunk.length;
      if (total > MAX_AVATAR_UPLOAD_BYTES) {
        aborted = true;
        res.status(413).json({ error: 'Profile photo exceeds the 2 MB upload limit.' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      try {
        const buffer = Buffer.concat(chunks);
        const record = saveUserAvatar(verified.uid, buffer);
        const photoUrl = `/api/profile/avatar/${encodeURIComponent(verified.uid)}?v=${Date.now()}`;
        res.status(201).json({
          ok: true,
          photoUrl,
          mimeType: record.mimeType,
          sizeBytes: record.sizeBytes,
          updatedAt: record.updatedAt,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to save profile photo.';
        res.status(400).json({ error: message });
      }
    });

    req.on('error', () => {
      if (!aborted && !res.headersSent) {
        res.status(400).json({ error: 'Profile photo upload interrupted.' });
      }
    });
  });

  app.delete('/api/profile/avatar', async (req: Request, res: Response) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    let verified;
    try {
      verified = await verifyFirebaseIdToken(token, projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }

    const removed = deleteUserAvatar(verified.uid);
    res.status(200).json({ ok: true, removed });
  });

  app.get('/api/profile/avatar/:userId', (req: Request, res: Response) => {
    const userId = String(req.params.userId || '').trim();
    if (!isValidAvatarUserId(userId)) {
      res.status(400).json({ error: 'Invalid user identifier.' });
      return;
    }
    const found = getUserAvatar(userId);
    if (!found) {
      res.status(404).json({ error: 'Profile photo not found.' });
      return;
    }
    res.setHeader('Content-Type', found.record.mimeType);
    res.setHeader('Content-Length', String(found.record.sizeBytes));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'private, max-age=300');
    fs.createReadStream(found.filePath).pipe(res);
  });

  // =========================================================================
  // Intelligent Bulk Course & Topic Extraction (Part C — Server-side Gemini)
  // =========================================================================

  app.post('/api/courses/parse-outline', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const ipAllowed = await enforceRateLimit(`course-parse:ip:${ip}`, 20, 60);
    if (!ipAllowed) {
      res.status(429).json({ error: 'Too many course import requests. Please wait a minute and try again.' });
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in again.' });
      return;
    }

    let verified;
    try {
      verified = await verifyFirebaseIdToken(token, projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid authentication token.' });
      return;
    }

    const userAllowed = await enforceRateLimit(`course-parse:uid:${verified.uid}`, 8, 60);
    if (!userAllowed) {
      res.status(429).json({ error: 'Course outline parse limit reached. Please wait a moment and try again.' });
      return;
    }

    const parsed = courseOutlineParseRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid course outline payload.',
      });
      return;
    }

    try {
      const extracted = await parseCourseOutlineWithGemini(parsed.data);
      res.status(200).json({ ok: true, ...extracted });
    } catch (err) {
      const status =
        typeof (err as { statusCode?: number }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : typeof (err as { status?: number }).status === 'number'
            ? (err as { status: number }).status
            : 502;
      const rawMessage = err instanceof Error ? err.message : 'AI course outline extraction failed.';
      console.error('Course outline parse error:', rawMessage);
      if (status === 403 || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
        res.status(403).json({
          error: 'The server Gemini API key could not be verified. Please check Settings > Secrets.',
        });
        return;
      }
      if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'Gemini quota reached. Please try again shortly or review your API key quota.',
        });
        return;
      }
      res.status(status >= 400 && status < 600 ? status : 502).json({ error: rawMessage });
    }
  });

  // =========================================================================
  // Curriculum Video Storage, Auth-Gated Tickets & HTTP Byte-Range Streaming
  // =========================================================================

  app.get('/api/media/status', async (req: Request, res: Response) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      await verifyFirebaseIdToken(token, projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }
    res.status(200).json({
      ok: true,
      activeStorageBackend: 'platform_disk',
      supportsByteRangeStreaming: true,
      maxUploadMb: Math.round(MAX_VIDEO_UPLOAD_BYTES / (1024 * 1024)),
      supportedExtensions: ['.mp4', '.m4v', '.webm', '.mov', '.ogg'],
      firebaseStorageBucket: fbConfig.storageBucket || null,
      firebaseStorageNote:
        'Firebase Storage bucket is listed in project config but not yet activated in Firebase Console; uploaded videos use the authenticated FIRST CLASS server media store with HTTP 206 byte-range streaming.',
    });
  });

  app.get('/api/media/videos', async (req: Request, res: Response) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const verified = await verifyFirebaseIdToken(token, projectId);
      const adminCheck = await verifyAdminForMedia({
        verified,
        bearerToken: token,
        projectId,
        databaseId,
        superAdminEmails,
      });
      if (!adminCheck.allowed) {
        res.status(403).json({ error: adminCheck.reason ?? 'Administrator access required.' });
        return;
      }
      const assets = loadVideoAssets().map((a) => ({
        videoId: a.videoId,
        title: a.title,
        originalFilename: a.originalFilename,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        hasCaptions: Boolean(a.captionsFilename),
        captionLabel: a.captionLabel ?? null,
        storageBackend: a.storageBackend,
        resourceUrl: `/api/media/videos/${a.videoId}`,
        uploadedByEmail: a.uploadedByEmail,
        createdAt: a.createdAt,
      }));
      res.status(200).json({ ok: true, videos: assets });
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
    }
  });

  app.post('/api/media/videos/upload', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const allowed = await enforceRateLimit(`media-upload:ip:${ip}`, 20, 60);
    if (!allowed) {
      res.status(429).json({ error: 'Upload rate limit reached. Please wait a minute and retry.' });
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    let verified;
    try {
      verified = await verifyFirebaseIdToken(token, projectId);
      const adminCheck = await verifyAdminForMedia({
        verified,
        bearerToken: token,
        projectId,
        databaseId,
        superAdminEmails,
      });
      if (!adminCheck.allowed) {
        res.status(403).json({ error: adminCheck.reason ?? 'Administrator access required.' });
        return;
      }
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }

    const contentLength = Number(req.header('content-length') || 0);
    if (contentLength > MAX_VIDEO_UPLOAD_BYTES) {
      res.status(413).json({
        error: `Video file exceeds the ${Math.round(MAX_VIDEO_UPLOAD_BYTES / (1024 * 1024))} MB upload limit.`,
      });
      return;
    }

    const rawFileNameHeader = req.header('x-file-name') || 'lesson.mp4';
    let decodedName = rawFileNameHeader;
    try {
      decodedName = decodeURIComponent(rawFileNameHeader);
    } catch {
      decodedName = rawFileNameHeader;
    }
    const originalFilename = sanitizeOriginalFilename(decodedName);
    const declaredMime = (req.header('x-mime-type') || req.header('content-type') || '').trim();
    const ext = resolveVideoExtension(originalFilename, declaredMime);
    if (!ext) {
      res.status(400).json({
        error: 'Unsupported video format. Upload MP4, M4V, WebM, MOV, or OGG.',
      });
      return;
    }

    let title = originalFilename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    const titleHeader = req.header('x-video-title');
    if (titleHeader) {
      try {
        title = decodeURIComponent(titleHeader).trim().slice(0, 180) || title;
      } catch {
        title = titleHeader.trim().slice(0, 180) || title;
      }
    }

    const storageDir = getMediaStorageDir();
    if (!fs.existsSync(storageDir)) {
      fs.mkdirSync(storageDir, { recursive: true, mode: 0o750 });
    }

    const videoId = generateVideoId();
    const storageFilename = `${videoId}${ext}`;
    const finalPath = resolveConfinedMediaPath(storageFilename);
    const tmpPath = `${finalPath}.uploading.${process.pid}.${Date.now()}`;

    const writeStream = fs.createWriteStream(tmpPath, { mode: 0o640 });
    const hasher = crypto.createHash('sha256');
    const headerChunks: Buffer[] = [];
    let headerBytes = 0;
    let receivedBytes = 0;
    let aborted = false;

    const cleanupTmp = () => {
      try {
        writeStream.destroy();
      } catch {
        // ignore
      }
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
    };

    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      receivedBytes += chunk.length;
      if (receivedBytes > MAX_VIDEO_UPLOAD_BYTES) {
        aborted = true;
        cleanupTmp();
        res.status(413).json({
          error: `Video file exceeds the ${Math.round(MAX_VIDEO_UPLOAD_BYTES / (1024 * 1024))} MB upload limit.`,
        });
        req.destroy();
        return;
      }
      if (headerBytes < 64) {
        headerChunks.push(chunk.subarray(0, Math.min(chunk.length, 64 - headerBytes)));
        headerBytes = Math.min(64, headerBytes + chunk.length);
      }
      hasher.update(chunk);
      if (!writeStream.write(chunk)) {
        req.pause();
        writeStream.once('drain', () => {
          if (!aborted) req.resume();
        });
      }
    });

    req.on('error', () => {
      if (aborted) return;
      aborted = true;
      cleanupTmp();
      if (!res.headersSent) {
        res.status(400).json({ error: 'Upload stream was interrupted. Please try again.' });
      }
    });

    req.on('end', () => {
      if (aborted) return;
      writeStream.end(() => {
        if (receivedBytes < 12) {
          cleanupTmp();
          res.status(400).json({ error: 'Uploaded video file is empty or corrupted.' });
          return;
        }
        const header = Buffer.concat(headerChunks);
        if (!hasValidVideoMagicBytes(header, ext)) {
          cleanupTmp();
          res.status(400).json({
            error: 'File contents do not match a supported video container (MP4, M4V, MOV, WebM, or OGG).',
          });
          return;
        }

        try {
          fs.renameSync(tmpPath, finalPath);
          const mimeType = SUPPORTED_VIDEO_MIME_MAP[ext] ?? 'video/mp4';
          const asset = {
            videoId,
            originalFilename,
            mimeType,
            extension: ext,
            sizeBytes: receivedBytes,
            sha256: hasher.digest('hex'),
            title: title || 'Curriculum video',
            storageBackend: 'platform_disk' as const,
            storageFilename,
            uploadedBy: verified.uid,
            uploadedByEmail: verified.email,
            createdAt: new Date().toISOString(),
          };
          upsertVideoAsset(asset);
          res.status(201).json({
            ok: true,
            videoId: asset.videoId,
            resourceUrl: `/api/media/videos/${asset.videoId}`,
            mimeType: asset.mimeType,
            sizeBytes: asset.sizeBytes,
            originalFilename: asset.originalFilename,
            title: asset.title,
            storageBackend: asset.storageBackend,
            hasCaptions: false,
            captionLabel: null,
          });
        } catch (err) {
          cleanupTmp();
          console.error('Failed to finalize uploaded video:', err);
          res.status(500).json({ error: 'Failed to store uploaded video.' });
        }
      });
    });
  });

  app.put('/api/media/videos/:videoId/captions', async (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '');
    if (!isValidVideoId(videoId)) {
      res.status(400).json({ error: 'Invalid video identifier.' });
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const verified = await verifyFirebaseIdToken(token, projectId);
      const adminCheck = await verifyAdminForMedia({
        verified,
        bearerToken: token,
        projectId,
        databaseId,
        superAdminEmails,
      });
      if (!adminCheck.allowed) {
        res.status(403).json({ error: adminCheck.reason ?? 'Administrator access required.' });
        return;
      }
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }

    const labelHeader = req.header('x-caption-label') || 'English';
    let captionLabel = labelHeader;
    try {
      captionLabel = decodeURIComponent(labelHeader);
    } catch {
      captionLabel = labelHeader;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_CAPTIONS_UPLOAD_BYTES) {
        tooLarge = true;
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        res.status(413).json({ error: 'Captions file exceeds the 2 MB limit.' });
        return;
      }
      try {
        const updated = attachCaptionsToAsset({
          videoId,
          vttContent: Buffer.concat(chunks),
          captionLabel,
        });
        if (!updated) {
          res.status(404).json({ error: 'Video asset not found.' });
          return;
        }
        res.status(200).json({
          ok: true,
          videoId: updated.videoId,
          hasCaptions: true,
          captionLabel: updated.captionLabel ?? 'English',
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid WebVTT captions file.',
        });
      }
    });
  });

  app.delete('/api/media/videos/:videoId', async (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '');
    if (!isValidVideoId(videoId)) {
      res.status(400).json({ error: 'Invalid video identifier.' });
      return;
    }
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const verified = await verifyFirebaseIdToken(token, projectId);
      const adminCheck = await verifyAdminForMedia({
        verified,
        bearerToken: token,
        projectId,
        databaseId,
        superAdminEmails,
      });
      if (!adminCheck.allowed) {
        res.status(403).json({ error: adminCheck.reason ?? 'Administrator access required.' });
        return;
      }
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }

    const deleted = deleteVideoAsset(videoId);
    if (!deleted) {
      res.status(404).json({ error: 'Video asset not found.' });
      return;
    }
    res.status(200).json({ ok: true, deleted: videoId });
  });

  // Short-lived playback ticket issuance — enforces enrolment, published status & releaseAt!
  app.post('/api/media/videos/:videoId/playback-ticket', async (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '');
    if (!isValidVideoId(videoId)) {
      res.status(400).json({ error: 'Invalid video identifier.' });
      return;
    }
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Please sign in to watch this lesson video.' });
      return;
    }

    let verified;
    try {
      verified = await verifyFirebaseIdToken(token, projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid authentication token.' });
      return;
    }

    const asset = getVideoAsset(videoId);
    if (!asset) {
      res.status(404).json({ error: 'Uploaded video could not be found. It may have been removed or moved.' });
      return;
    }

    const body = (req.body ?? {}) as {
      cohortId?: unknown;
      weekId?: unknown;
      blockId?: unknown;
      preview?: unknown;
    };
    const isPreview = body.preview === true;

    if (isPreview) {
      const adminCheck = await verifyAdminForMedia({
        verified,
        bearerToken: token,
        projectId,
        databaseId,
        superAdminEmails,
      });
      if (!adminCheck.allowed) {
        res.status(403).json({ error: 'Administrator access required to preview unpublished videos.' });
        return;
      }
      const { ticket, expiresAt } = signMediaPlaybackTicket({
        videoId,
        userId: verified.uid,
        cohortId: 'preview',
        weekId: 'preview',
        blockId: 'preview',
        preview: true,
      });
      res.status(200).json({
        ok: true,
        streamUrl: `/api/media/videos/${videoId}/stream?ticket=${encodeURIComponent(ticket)}`,
        captionsUrl: asset.captionsFilename
          ? `/api/media/videos/${videoId}/captions?ticket=${encodeURIComponent(ticket)}`
          : null,
        captionLabel: asset.captionLabel ?? null,
        mimeType: asset.mimeType,
        sizeBytes: asset.sizeBytes,
        originalFilename: asset.originalFilename,
        expiresAt,
        storageBackend: asset.storageBackend,
      });
      return;
    }

    const cohortId = typeof body.cohortId === 'string' ? body.cohortId.trim() : '';
    const weekId = typeof body.weekId === 'string' ? body.weekId.trim() : '';
    const blockId = typeof body.blockId === 'string' ? body.blockId.trim() : '';

    const access = await verifyStudentVideoAccess({
      videoId,
      userId: verified.uid,
      cohortId,
      weekId,
      blockId,
      bearerToken: token,
      projectId,
      databaseId,
    });
    if (!access.allowed) {
      res.status(access.status).json({ error: access.reason });
      return;
    }

    const { ticket, expiresAt } = signMediaPlaybackTicket({
      videoId,
      userId: verified.uid,
      cohortId,
      weekId,
      blockId,
      preview: false,
    });

    res.status(200).json({
      ok: true,
      streamUrl: `/api/media/videos/${videoId}/stream?ticket=${encodeURIComponent(ticket)}`,
      captionsUrl: asset.captionsFilename
        ? `/api/media/videos/${videoId}/captions?ticket=${encodeURIComponent(ticket)}`
        : null,
      captionLabel: asset.captionLabel ?? null,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      originalFilename: asset.originalFilename,
      expiresAt,
      storageBackend: asset.storageBackend,
    });
  });

  // HTTP 206 Partial Content byte-range video streaming (ticket-protected — never guessable!)
  app.get('/api/media/videos/:videoId/stream', (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '');
    if (!isValidVideoId(videoId)) {
      res.status(400).json({ error: 'Invalid video identifier.' });
      return;
    }
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
    const payload = verifyMediaPlaybackTicket(ticket, videoId);
    if (!payload) {
      res.status(403).json({
        error: 'Playback authorization is missing, invalid, or expired. Refresh the lesson to continue.',
      });
      return;
    }

    const asset = getVideoAsset(videoId);
    if (!asset) {
      res.status(404).json({ error: 'Video file not found.' });
      return;
    }

    let filePath: string;
    try {
      filePath = resolveConfinedMediaPath(asset.storageFilename);
    } catch {
      res.status(400).json({ error: 'Invalid media path.' });
      return;
    }
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Stored video file is unavailable.' });
      return;
    }

    const stat = fs.statSync(filePath);
    const totalSize = stat.size;
    const rangeResult = parseHttpByteRange(req.headers.range, totalSize);

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (rangeResult === 'invalid') {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.status(416).end();
      return;
    }

    if (rangeResult) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${rangeResult.start}-${rangeResult.end}/${totalSize}`);
      res.setHeader('Content-Length', String(rangeResult.chunkSize));
      const stream = fs.createReadStream(filePath, {
        start: rangeResult.start,
        end: rangeResult.end,
      });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      });
      stream.pipe(res);
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(totalSize));
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    stream.pipe(res);
  });

  app.get('/api/media/videos/:videoId/captions', (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '');
    if (!isValidVideoId(videoId)) {
      res.status(400).json({ error: 'Invalid video identifier.' });
      return;
    }
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
    const payload = verifyMediaPlaybackTicket(ticket, videoId);
    if (!payload) {
      res.status(403).json({ error: 'Captions authorization is missing or expired.' });
      return;
    }
    const asset = getVideoAsset(videoId);
    if (!asset || !asset.captionsFilename) {
      res.status(404).json({ error: 'No captions attached for this video.' });
      return;
    }
    let filePath: string;
    try {
      filePath = resolveConfinedMediaPath(asset.captionsFilename);
    } catch {
      res.status(400).json({ error: 'Invalid captions path.' });
      return;
    }
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Captions file not found.' });
      return;
    }
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(filePath);
  });

  // --- FIRST CLASS LIVE — Native Virtual Classroom (LiveKit) ---
  app.get('/api/live/status', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const allowed = await enforceRateLimit(`live-status:ip:${ip}`, 60, 60);
    if (!allowed) {
      res.status(429).json({ error: 'Too many requests.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(getPublicLiveStatus());
  });

  app.post('/api/live/sessions/:cohortId/:sessionId/token', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!(await enforceRateLimit(`live-token:ip:${ip}`, 40, 60))) {
      res.status(429).json({ error: 'Too many classroom join requests. Please wait a moment.' });
      return;
    }
    const bearerToken = extractBearerToken(req.header('authorization'));
    if (!bearerToken) {
      res.status(401).json({ error: 'Authentication required to join this live class.' });
      return;
    }
    let verified;
    try {
      verified = await verifyFirebaseIdToken(bearerToken, projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }
    if (!(await enforceRateLimit(`live-token:uid:${verified.uid}`, 20, 60))) {
      res.status(429).json({ error: 'Too many join attempts. Please wait a moment.' });
      return;
    }

    const cohortId = String(req.params.cohortId || '');
    const sessionId = String(req.params.sessionId || '');
    const audioOnly = Boolean((req.body as { audioOnly?: boolean } | undefined)?.audioOnly);

    const access = await verifyLiveSessionAccess({
      verified,
      bearerToken,
      projectId,
      databaseId,
      superAdminEmails,
      cohortId,
      sessionId,
      requireHost: false,
    });
    if (!access.allowed) {
      res.status(access.status).json({ error: access.reason || 'Access denied.' });
      return;
    }

    const config = getLiveKitConfig();
    if (!config.configured) {
      res.status(503).json({
        error: 'FIRST CLASS LIVE video server is not configured yet.',
        configured: false,
        missingEnvVars: getPublicLiveStatus().missingEnvVars,
        roomName: access.roomName,
        role: access.isHost ? 'host' : 'participant',
      });
      return;
    }

    try {
      const minted = await mintLiveKitParticipantToken({
        config,
        access,
        userId: verified.uid,
        cohortId,
        sessionId,
        audioOnly,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        ...minted,
        sessionTitle: access.sessionTitle,
        durationMinutes: access.durationMinutes,
        isLocked: access.isLocked,
        allowParticipantMic: access.allowParticipantMic,
        allowParticipantScreenShare: access.allowParticipantScreenShare,
        recordingPolicy: access.recordingPolicy,
        recordingConsentRequired: access.recordingConsentRequired,
        recordingConfigured: config.recordingConfigured,
      });
    } catch (err) {
      console.error('Failed to mint LiveKit token:', err);
      res.status(500).json({ error: 'Failed to authorize classroom session token.' });
    }
  });

  app.post('/api/live/sessions/:cohortId/:sessionId/controls', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!(await enforceRateLimit(`live-ctrl:ip:${ip}`, 60, 60))) {
      res.status(429).json({ error: 'Too many moderation actions.' });
      return;
    }
    const bearerToken = extractBearerToken(req.header('authorization'));
    if (!bearerToken) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    let verified;
    try {
      verified = await verifyFirebaseIdToken(bearerToken, projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }

    const cohortId = String(req.params.cohortId || '');
    const sessionId = String(req.params.sessionId || '');
    const body = (req.body || {}) as {
      action?: string;
      targetIdentity?: string;
    };
    const allowedActions = new Set([
      'mute_participant',
      'mute_all',
      'remove_participant',
      'stop_screen_share',
      'grant_speak',
      'revoke_speak',
      'grant_screen_share',
      'revoke_screen_share',
      'end_room',
    ]);
    if (!body.action || !allowedActions.has(body.action)) {
      res.status(400).json({ error: 'Invalid classroom host action.' });
      return;
    }

    const access = await verifyLiveSessionAccess({
      verified,
      bearerToken,
      projectId,
      databaseId,
      superAdminEmails,
      cohortId,
      sessionId,
      requireHost: true,
    });
    if (!access.allowed) {
      res.status(access.status).json({ error: access.reason || 'Host access required.' });
      return;
    }

    const config = getLiveKitConfig();
    if (!config.configured) {
      res.status(503).json({ error: 'LiveKit server is not configured.' });
      return;
    }

    try {
      const result = await executeHostRoomControl({
        config,
        roomName: access.roomName,
        action: body.action as Parameters<typeof executeHostRoomControl>[0]['action'],
        targetIdentity: body.targetIdentity,
      });
      if (body.action === 'end_room') {
        recordLiveAttendanceEvent({
          eventId: `host_end_${access.roomName}_${Date.now()}`,
          eventType: 'room_finished',
          roomName: access.roomName,
          timestampMs: Date.now(),
          expectedDurationMinutes: access.durationMinutes,
        });
      }
      res.status(200).json(result);
    } catch (err) {
      console.error('LiveKit host control failed:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to execute classroom host action.',
      });
    }
  });

  app.get('/api/live/sessions/:cohortId/:sessionId/attendance', async (req: Request, res: Response) => {
    const bearerToken = extractBearerToken(req.header('authorization'));
    if (!bearerToken) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    let verified;
    try {
      verified = await verifyFirebaseIdToken(bearerToken, projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
      return;
    }
    const cohortId = String(req.params.cohortId || '');
    const sessionId = String(req.params.sessionId || '');
    const access = await verifyLiveSessionAccess({
      verified,
      bearerToken,
      projectId,
      databaseId,
      superAdminEmails,
      cohortId,
      sessionId,
      requireHost: false,
    });
    if (!access.allowed && access.status !== 403) {
      res.status(access.status).json({ error: access.reason || 'Access denied.' });
      return;
    }
    // Allow reading attendance after a session ended for cohort members (own row) or hosts (all rows)
    const hostCheck = await verifyLiveSessionAccess({
      verified,
      bearerToken,
      projectId,
      databaseId,
      superAdminEmails,
      cohortId,
      sessionId,
      requireHost: true,
    });
    const isEndedOrCancelled =
      access.reason === 'This live class has already ended.' ||
      access.reason === 'This live class was cancelled.';
    if (!access.allowed && !hostCheck.allowed && !isEndedOrCancelled) {
      res.status(access.status).json({ error: access.reason || 'Access denied.' });
      return;
    }

    try {
      const summary = summarizeSessionLedger(cohortId, sessionId, access.durationMinutes || 60);
      res.setHeader('Cache-Control', 'no-store');
      if (hostCheck.allowed) {
        res.status(200).json({ ok: true, scope: 'host', ...summary });
        return;
      }
      // Privacy guard: students only ever see their own attendance telemetry
      const own = summary.participants.filter((p) => p.userId === verified.uid);
      res.status(200).json({
        ok: true,
        scope: 'self',
        cohortId,
        sessionId,
        roomName: summary.roomName,
        roomStartedAt: summary.roomStartedAt,
        roomFinishedAt: summary.roomFinishedAt,
        totalUniqueParticipants: own.length,
        activeParticipants: own.filter((p) => p.activeConnectionSids.length > 0).length,
        participants: own,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to read live attendance ledger.',
      });
    }
  });

  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FIRST CLASS server listening on http://localhost:${PORT} (${isProduction ? 'production' : 'development'})`);
  });
}

void startServer();
