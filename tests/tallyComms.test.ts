import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildCoachAlertMessageText,
  dispatchToRecipientChannels,
} from '../server/communicationsService.ts';
import {
  getCohortCommsOverview,
  getCommsDeliveryById,
  recordTallySubmission,
} from '../server/commsStore.ts';
import {
  extractWeeklyCheckInFields,
  parseTallySubmission,
  resolveTallyFieldValue,
  resolveTallyFormCategory,
  tallyWebhookPayloadSchema,
  verifyTallySignature,
} from '../server/tallyWebhookService.ts';

function withTempCommsDir<T>(fn: () => T | Promise<T>): Promise<T> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-comms-test-'));
  const prev = process.env.COMMS_STORAGE_DIR;
  process.env.COMMS_STORAGE_DIR = tmpDir;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prev === undefined) delete process.env.COMMS_STORAGE_DIR;
      else process.env.COMMS_STORAGE_DIR = prev;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
}

test('Tally signature verification accepts valid hex and base64 HMAC-SHA256 and rejects tampered payloads', () => {
  const secret = 'test_tally_hmac_secret';
  const raw = Buffer.from(JSON.stringify({ eventId: 'evt_1', data: { formName: 'Weekly Check-In' } }));
  const hexSig = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const b64Sig = crypto.createHmac('sha256', secret).update(raw).digest('base64');

  assert.equal(verifyTallySignature(raw, hexSig, secret), true);
  assert.equal(verifyTallySignature(raw, b64Sig, secret), true);
  assert.equal(verifyTallySignature(raw, 'bad-signature', secret), false);
  assert.equal(verifyTallySignature(raw, undefined, secret), false);
  assert.equal(verifyTallySignature(raw, hexSig, ''), false);
});

test('Tally option UUID resolution maps single and multi-select option IDs to human labels', () => {
  const single = resolveTallyFieldValue({
    key: 'mood',
    label: 'Mood',
    value: 'opt_calm',
    options: [
      { id: 'opt_calm', text: 'Calm & focused' },
      { id: 'opt_stressed', text: 'Overwhelmed' },
    ],
  });
  assert.equal(single, 'Calm & focused');

  const multi = resolveTallyFieldValue({
    key: 'challenges',
    label: 'Challenges',
    value: ['c1', 'c2'],
    options: [
      { id: 'c1', text: 'Time management' },
      { id: 'c2', text: 'Lab deadlines' },
    ],
  });
  assert.equal(multi, 'Time management, Lab deadlines');
});

test('Tally form category routing uses form_purpose and form name, and never treats unknown forms as weekly reports', () => {
  const byName = tallyWebhookPayloadSchema.parse({
    eventId: 'e1',
    data: { formId: 'any_form_id', formName: 'FIRST CLASS Weekly Check-In', fields: [] },
  });
  assert.equal(resolveTallyFormCategory(byName), 'weekly_checkin');

  const byPurpose = tallyWebhookPayloadSchema.parse({
    eventId: 'e2',
    data: {
      formId: 'other_id',
      formName: 'Untitled',
      fields: [{ key: 'form_purpose', value: 'registration_coach' }],
    },
  });
  assert.equal(resolveTallyFormCategory(byPurpose), 'registration_coach');

  const unknown = tallyWebhookPayloadSchema.parse({
    eventId: 'e3',
    data: { formId: 'mystery_form', formName: 'Random Survey', fields: [] },
  });
  assert.equal(resolveTallyFormCategory(unknown), 'unknown');
  const parsedUnknown = parseTallySubmission(unknown);
  assert.equal(parsedUnknown.summary.processingStatus, 'ignored_unknown_form');
  assert.equal(parsedUnknown.summary.requiresAttention, false);
});

test('Weekly check-in parser extracts structured fields and flags attention signals separately from Academic Risk Engine', () => {
  const payload = tallyWebhookPayloadSchema.parse({
    eventId: 'evt_wk_1',
    eventType: 'FORM_RESPONSE',
    data: {
      submissionId: 'sub_wk_1',
      formName: 'FIRST CLASS Weekly Check-In',
      fields: [
        { key: 'cohort_id', value: 'coh_1' },
        { key: 'week_id', value: 'wk_3' },
        { key: 'student_id', value: 'stu_1' },
        { key: 'full_name', value: 'Ada Okafor' },
        { key: 'study_hours', value: 14 },
        { key: 'lectures_attended', value: 2 },
        { key: 'total_lectures', value: 6 },
        {
          key: 'assignments_on_time',
          value: 'opt_late',
          options: [
            { id: 'opt_yes', text: 'All on time' },
            { id: 'opt_late', text: 'Some late' },
          ],
        },
        { key: 'revision_frequency', value: 'Twice a week' },
        { key: 'sleep_hours', value: 6 },
        { key: 'stress_level', value: 5 },
        { key: 'energy_level', value: 2 },
        { key: 'biggest_challenges', value: 'Balancing lab reports with exams' },
        { key: 'mood', value: 'Stretched' },
        { key: 'productivity', value: 3 },
        { key: 'on_track', value: 'no' },
        { key: 'needs_help', value: 'yes' },
      ],
    },
  });

  const extracted = extractWeeklyCheckInFields(payload.data.fields ?? []);
  assert.equal(extracted.studyHours, 14);
  assert.equal(extracted.lecturesAttended, 2);
  assert.equal(extracted.totalLectures, 6);
  assert.equal(extracted.assignmentsOnTime, 'Some late');
  assert.equal(extracted.revisionFrequency, 'Twice a week');
  assert.equal(extracted.sleepHours, 6);
  assert.equal(extracted.stressLevel, 5);
  assert.equal(extracted.energyLevel, 2);
  assert.equal(extracted.mood, 'Stretched');
  assert.equal(extracted.productivity, 3);
  assert.equal(extracted.onTrackWithGoals, false);
  assert.equal(extracted.needsHelp, true);

  const parsed = parseTallySubmission(payload);
  assert.equal(parsed.summary.category, 'weekly_checkin');
  assert.equal(parsed.summary.requiresAttention, true);
  assert.equal(parsed.alertSeverity, 'urgent');
  assert.ok(parsed.summary.attentionReasons.some((r) => r.includes('support')));
  assert.ok(parsed.summary.attentionReasons.some((r) => r.includes('stress')));
  assert.ok(parsed.summary.attentionReasons.some((r) => r.includes('off track')));
  assert.ok(parsed.summary.attentionReasons.some((r) => r.includes('attendance')));
});

test('Registration and onboarding intakes enforce verification/approval, baseline preservation, and hashed duplicate detection', async () => {
  await withTempCommsDir(() => {
    const missingEmail = parseTallySubmission(
      tallyWebhookPayloadSchema.parse({
        eventId: 'evt_reg_bad',
        data: { formName: 'Student Registration', fields: [{ key: 'full_name', value: 'No Email' }] },
      }),
    );
    assert.equal(missingEmail.summary.processingStatus, 'validation_failed');
    assert.equal(missingEmail.intake, undefined);

    const onboard = parseTallySubmission(
      tallyWebhookPayloadSchema.parse({
        eventId: 'evt_onb_1',
        data: {
          submissionId: 'sub_onb_1',
          formName: 'Student Onboarding Form',
          fields: [
            { key: 'cohort_id', value: 'coh_1' },
            { key: 'email', value: 'scholar@example.edu' },
            { key: 'phone', value: '+234 801 234 5678' },
            { key: 'institution', value: 'UNILAG' },
            { key: 'academic_goal', value: 'First Class Honours' },
          ],
        },
      }),
    );
    assert.equal(onboard.intake?.preservesExistingBaseline, true);
    assert.equal(onboard.intake?.requiresVerificationOrApproval, false);

    const first = recordTallySubmission({
      dedupKey: onboard.dedupKey,
      summary: onboard.summary,
      intake: onboard.intake,
    });
    assert.equal(first.duplicate, false);
    assert.equal(first.intakeRecorded?.duplicateEmailDetected, false);
    assert.ok(first.intakeRecorded?.emailHash);
    assert.equal('rawEmail' in (first.intakeRecorded ?? {}), false);

    const regDup = parseTallySubmission(
      tallyWebhookPayloadSchema.parse({
        eventId: 'evt_reg_dup',
        data: {
          submissionId: 'sub_reg_dup',
          formName: 'Academic Coach Application',
          fields: [
            { key: 'cohort_id', value: 'coh_1' },
            { key: 'email', value: 'SCHOLAR@example.edu' },
            { key: 'whatsapp', value: '+2348012345678' },
          ],
        },
      }),
    );
    assert.equal(regDup.intake?.requiresVerificationOrApproval, true);
    assert.equal(regDup.intake?.status, 'pending_approval');

    const second = recordTallySubmission({
      dedupKey: regDup.dedupKey,
      summary: regDup.summary,
      intake: regDup.intake,
    });
    assert.equal(second.intakeRecorded?.duplicateEmailDetected, true);
    assert.equal(second.intakeRecorded?.duplicatePhoneDetected, true);
  });
});

test('recordTallySubmission deduplicates webhook retries and avoids duplicate coach alerts', async () => {
  await withTempCommsDir(() => {
    const parsed = parseTallySubmission(
      tallyWebhookPayloadSchema.parse({
        eventId: 'evt_dupe_1',
        data: {
          submissionId: 'sub_dupe_1',
          formName: 'Weekly Check-In',
          fields: [
            { key: 'cohort_id', value: 'coh_dupe' },
            { key: 'needs_help', value: 'yes' },
          ],
        },
      }),
    );

    const alertInput = {
      submissionId: parsed.summary.submissionId,
      cohortId: 'coh_dupe',
      studentLabel: 'Student A',
      severity: 'urgent' as const,
      reasons: parsed.summary.attentionReasons,
      summary: 'Weekly check-in needs review',
      deepLinkPath: '/staff',
    };

    const first = recordTallySubmission({
      dedupKey: parsed.dedupKey,
      summary: parsed.summary,
      alert: alertInput,
    });
    const retry = recordTallySubmission({
      dedupKey: parsed.dedupKey,
      summary: parsed.summary,
      alert: alertInput,
    });

    assert.equal(first.duplicate, false);
    assert.ok(first.alertCreated);
    assert.equal(retry.duplicate, true);
    assert.equal(retry.alertCreated, null);

    const overview = getCohortCommsOverview('coh_dupe');
    assert.equal(overview.submissions.length, 1);
    assert.equal(overview.alerts.length, 1);
  });
});

test('dispatchToRecipientChannels handles independent channels, opt-outs, unavailable status, duplicate guards, and retries', async () => {
  await withTempCommsDir(async () => {
    const contact = {
      userId: 'stu_1',
      cohortId: 'coh_1',
      displayName: 'Tunde Ade',
      email: 'tunde@example.edu',
      phoneNumber: '+2348091112222',
      emailEnabled: true,
      whatsappEnabled: false,
      updatedAt: new Date().toISOString(),
    };

    // Email succeeds, WhatsApp skipped due to opt-out
    const first = await dispatchToRecipientChannels({
      eventKind: 'weekly_checkin_invite',
      cohortId: 'coh_1',
      weekId: 'wk_1',
      recipientUserId: 'stu_1',
      recipientLabel: 'Tunde Ade',
      contact,
      channels: ['email', 'whatsapp'],
      subject: 'Week 1 Check-In',
      emailText: 'Please complete your check-in.',
      whatsappText: 'Please complete your check-in.',
      dedupPrefix: 'weekly_checkin:coh_1:wk_1',
      createdBy: 'coach_1',
      emailSender: async () => ({
        ok: true,
        provider: 'mock_email',
        status: 'sent',
        providerMessageId: 'msg_1',
      }),
      whatsappSender: async () => {
        throw new Error('Must not call WhatsApp sender when opted out');
      },
    });
    assert.equal(first.find((d) => d.channel === 'email')?.status, 'sent');
    assert.equal(first.find((d) => d.channel === 'whatsapp')?.status, 'skipped_opted_out');

    // Second send for same week/channel is blocked as duplicate
    const dup = await dispatchToRecipientChannels({
      eventKind: 'weekly_checkin_invite',
      cohortId: 'coh_1',
      weekId: 'wk_1',
      recipientUserId: 'stu_1',
      recipientLabel: 'Tunde Ade',
      contact,
      channels: ['email'],
      subject: 'Week 1 Check-In',
      emailText: 'Duplicate attempt',
      whatsappText: '',
      dedupPrefix: 'weekly_checkin:coh_1:wk_1',
      createdBy: 'coach_1',
      emailSender: async () => {
        throw new Error('Must not re-send already sent weekly check-in');
      },
    });
    assert.equal(dup[0]?.status, 'duplicate_blocked');

    // Unavailable provider returns honest unavailable status and retry updates attemptCount
    const unavail = await dispatchToRecipientChannels({
      eventKind: 'weekly_checkin_invite',
      cohortId: 'coh_1',
      weekId: 'wk_2',
      recipientUserId: 'stu_1',
      recipientLabel: 'Tunde Ade',
      contact,
      channels: ['email'],
      subject: 'Week 2 Check-In',
      emailText: 'Week 2',
      whatsappText: '',
      dedupPrefix: 'weekly_checkin:coh_1:wk_2',
      createdBy: 'coach_1',
      emailSender: async () => ({
        ok: false,
        provider: 'none',
        status: 'unavailable',
        errorReason: 'Provider not configured',
      }),
    });
    assert.equal(unavail[0]?.status, 'unavailable');

    const retried = await dispatchToRecipientChannels({
      eventKind: 'weekly_checkin_invite',
      cohortId: 'coh_1',
      weekId: 'wk_2',
      recipientUserId: 'stu_1',
      recipientLabel: 'Tunde Ade',
      contact,
      channels: ['email'],
      subject: 'Week 2 Check-In',
      emailText: 'Week 2',
      whatsappText: '',
      dedupPrefix: 'weekly_checkin:coh_1:wk_2',
      createdBy: 'coach_1',
      retryDeliveryId: unavail[0].id,
      emailSender: async () => ({
        ok: true,
        provider: 'mock_email',
        status: 'sent',
        providerMessageId: 'msg_2',
      }),
    });
    assert.equal(retried[0]?.status, 'sent');
    const persisted = getCommsDeliveryById(unavail[0].id);
    assert.equal(persisted?.attemptCount, 2);
    assert.equal(persisted?.status, 'sent');
  });
});

test('WhatsApp coach alert messages never leak sensitive scores, challenges, or student names', () => {
  const alert = {
    id: 'alt_1',
    submissionId: 'sub_1',
    cohortId: 'coh_1',
    studentLabel: 'Ada Okafor',
    severity: 'urgent' as const,
    reasons: ['High reported stress (5)', 'Student requested support'],
    summary: 'Urgent stress score 5/5 in chemistry',
    deepLinkPath: '/staff',
    status: 'open' as const,
    createdAt: new Date().toISOString(),
  };

  const whatsapp = buildCoachAlertMessageText({
    channel: 'whatsapp',
    alert,
    appUrl: 'https://firstclass.example.app',
  });
  assert.equal(whatsapp.includes('Ada Okafor'), false);
  assert.equal(whatsapp.includes('stress'), false);
  assert.equal(whatsapp.includes('5/5'), false);
  assert.equal(whatsapp.includes('https://firstclass.example.app/staff'), true);

  const email = buildCoachAlertMessageText({
    channel: 'email',
    alert,
    appUrl: 'https://firstclass.example.app',
  });
  assert.equal(email.includes('Ada Okafor'), true);
  assert.equal(email.includes('High reported stress (5)'), true);
});
