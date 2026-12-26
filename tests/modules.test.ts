import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  buildIcsEventContent,
  evaluateCohortInterventions,
  filterActiveAlumniEvents,
  matchOpportunitiesForStudent,
  summarizeDiagnosticBaseline,
} from '../src/domain/modulesEngine.ts';
import {
  classifyLegacyWeeklySelfReportRisk,
  processTallyWebhookPayload,
  tallyWebhookPayloadSchema,
  verifyTallySignature,
} from '../server/tallyWebhookService.ts';
import {
  MasteryStatus,
  type AlumniEvent,
  type InterventionRecord,
  type InterventionRule,
  type Opportunity,
  type StudentAcademicProfile,
} from '../src/types/domain.ts';

test('Module 04 diagnostic summary never invents a composite numeric score', () => {
  const summary = summarizeDiagnosticBaseline({
    performance_readiness: 4,
    study_discipline: 2,
    consistency: null,
    time_management: 5,
    exam_preparation: 1,
    academic_confidence: 3,
    goal_alignment: null,
  });

  assert.equal(summary.answeredCount, 5);
  assert.equal(summary.totalDomains, 7);
  assert.equal(summary.evidenceCoveragePct, 71);
  assert.deepEqual(summary.strongestDomains, ['Performance Readiness', 'Time Management']);
  assert.deepEqual(summary.focusDomains, ['Study Discipline', 'Examination Preparation']);
  assert.deepEqual(summary.unansweredDomains, ['Weekly Consistency', 'Goal Alignment']);
  assert.equal(summary.scoreLabel, 'No approved composite score');
});

test('Modules 08/18 ICS builder generates valid RFC 5545 event text with escaping', () => {
  const ics = buildIcsEventContent({
    uid: 'pod/123 test',
    title: 'Weekly Check-In, Cohort A; Q&A',
    scheduledAt: '2027-02-01T15:30:00Z',
    durationMinutes: 45,
    description: 'Line 1\nLine 2',
    location: 'https://meet.example.org/room',
  });

  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('BEGIN:VEVENT'));
  assert.ok(ics.includes('DTSTART:20270201T153000Z'));
  assert.ok(ics.includes('DTEND:20270201T161500Z'));
  assert.ok(ics.includes('SUMMARY:Weekly Check-In\\, Cohort A\\; Q&A'));
  assert.ok(ics.includes('DESCRIPTION:Line 1\\nLine 2'));
  assert.ok(ics.includes('END:VCALENDAR'));
});

test('Module 12 cohort evaluator respects open records, cooldowns, and insufficient_information guard', () => {
  const nowMs = Date.parse('2027-03-01T12:00:00Z');
  const rules: InterventionRule[] = [
    {
      id: 'rule_mastery',
      title: 'Low mastery check',
      signalType: 'low_mastery',
      thresholdDescription: '1+ not yet demonstrated',
      evidenceSource: 'masteryRecords',
      cooldownDays: 7,
      recipientRole: 'academic_coach',
      recommendedAction: 'Schedule coaching check-in',
      status: 'active',
      createdBy: 'admin_1',
    },
    {
      id: 'rule_att',
      title: 'Attendance check',
      signalType: 'poor_attendance',
      thresholdDescription: '2+ absences',
      evidenceSource: 'attendance',
      cooldownDays: 7,
      recipientRole: 'academic_coach',
      recommendedAction: 'Follow up with student',
      status: 'active',
      createdBy: 'admin_1',
    },
  ];

  const existingInterventions: InterventionRecord[] = [
    {
      id: 'intv_open',
      userId: 'stu_open',
      studentName: 'Open Student',
      cohortId: 'coh_1',
      signalType: 'low_mastery',
      detectionOutcome: 'risk_detected',
      interventionType: 'coaching',
      evidenceSummary: 'Already open',
      recommendedAction: 'Follow up',
      requiresHumanReview: true,
      status: 'open',
      createdBy: 'admin_1',
      updatedBy: 'admin_1',
      createdAt: new Date(nowMs - 2 * 86_400_000),
    },
    {
      id: 'intv_cool',
      userId: 'stu_cool',
      studentName: 'Cooldown Student',
      cohortId: 'coh_1',
      signalType: 'low_mastery',
      detectionOutcome: 'risk_detected',
      interventionType: 'coaching',
      evidenceSummary: 'Recently resolved',
      recommendedAction: 'Monitor',
      requiresHumanReview: false,
      status: 'resolved',
      createdBy: 'admin_1',
      updatedBy: 'admin_1',
      createdAt: new Date(nowMs - 2 * 86_400_000),
    },
  ];

  const result = evaluateCohortInterventions({
    rules,
    existingInterventions,
    nowMs,
    students: [
      {
        userId: 'stu_open',
        studentName: 'Open Student',
        submissions: [],
        masteryRecords: [{ status: MasteryStatus.NOT_YET_DEMONSTRATED }],
        attendanceRecords: [],
      },
      {
        userId: 'stu_cool',
        studentName: 'Cooldown Student',
        submissions: [],
        masteryRecords: [{ status: MasteryStatus.NOT_YET_DEMONSTRATED }],
        attendanceRecords: [],
      },
      {
        userId: 'stu_empty',
        studentName: 'No Evidence Student',
        submissions: [],
        masteryRecords: [],
        attendanceRecords: [],
      },
      {
        userId: 'stu_flag',
        studentName: 'Flagged Student',
        submissions: [],
        masteryRecords: [{ status: MasteryStatus.NOT_YET_DEMONSTRATED }],
        attendanceRecords: [{ status: 'absent' }, { status: 'absent' }],
      },
    ],
  });

  assert.equal(result.evaluatedRulesCount, 2);
  assert.equal(result.skippedOpenCount, 1);
  assert.equal(result.skippedCooldownCount, 1);
  assert.equal(result.candidates.length, 2);
  assert.ok(result.candidates.every((c) => c.userId === 'stu_flag'));
});

test('Module 13 opportunity matching sorts strong fits first with transparent reasons', () => {
  const profile: StudentAcademicProfile = {
    userId: 'u1',
    institution: 'University of Lagos',
    department: 'Electrical Engineering',
    level: '300 Level',
    programmeName: 'Systems Engineering',
    cgpaScale: 5,
    cgpaSource: 'self_reported',
    goalTitle: 'Publish renewable research paper',
    onboardingCompleted: true,
  };

  const opportunities: Opportunity[] = [
    {
      id: 'opp_general',
      title: 'Humanities Essay Prize',
      category: 'competition',
      source: 'Global Arts',
      eligibilitySummary: 'Open to literature undergraduates worldwide.',
      locationOrRemote: 'Remote',
      applicationUrl: 'https://example.org/essay',
      verificationDate: '2026-12-01',
      status: 'published',
      createdBy: 'a1',
      updatedBy: 'a1',
    },
    {
      id: 'opp_strong',
      title: 'Renewable Research Fellowship',
      category: 'research',
      source: 'Energy Lab',
      eligibilitySummary: 'Electrical Engineering undergraduates at University of Lagos working on renewable research.',
      locationOrRemote: 'Lagos',
      applicationUrl: 'https://example.org/energy',
      verificationDate: '2026-12-01',
      status: 'published',
      createdBy: 'a1',
      updatedBy: 'a1',
    },
  ];

  const ranked = matchOpportunitiesForStudent({ opportunities, profile });
  assert.equal(ranked[0].opportunity.id, 'opp_strong');
  assert.equal(ranked[0].tier, 'strong_fit');
  assert.ok(ranked[0].matchReasons.length >= 2);
  assert.equal(ranked[1].tier, 'general_listing');
});

test('Module 18 filterActiveAlumniEvents returns only published events sorted chronologically', () => {
  const base: Omit<AlumniEvent, 'id' | 'title' | 'status' | 'scheduledAt'> = {
    eventType: 'networking',
    durationMinutes: 60,
    locationOrRemote: 'Remote',
    description: 'Networking mixer',
    createdBy: 'admin_1',
    updatedBy: 'admin_1',
  };
  const filtered = filterActiveAlumniEvents([
    { ...base, id: 'e2', title: 'Later', status: 'published', scheduledAt: '2027-05-01T14:00' },
    { ...base, id: 'e_draft', title: 'Draft', status: 'draft', scheduledAt: '2027-01-01T14:00' },
    { ...base, id: 'e1', title: 'Earlier', status: 'published', scheduledAt: '2027-02-01T14:00' },
  ]);

  assert.deepEqual(filtered.map((e) => e.id), ['e1', 'e2']);
});

test('Tally webhook verifies HMAC-SHA256 signatures and keeps legacy weekly risk bands separate', () => {
  const secret = 'test_webhook_secret_12345';
  const payloadObj = {
    eventId: 'evt_1',
    eventType: 'FORM_RESPONSE',
    data: {
      formName: 'Weekly Check-In',
      fields: [{ label: 'Weekly stress risk score', value: 8 }],
    },
  };
  const raw = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const sigHex = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const sigB64 = crypto.createHmac('sha256', secret).update(raw).digest('base64');

  assert.equal(verifyTallySignature(raw, sigHex, secret), true);
  assert.equal(verifyTallySignature(raw, sigB64, secret), true);
  assert.equal(verifyTallySignature(raw, 'bad_signature', secret), false);
  assert.equal(verifyTallySignature(raw, undefined, secret), false);

  assert.equal(classifyLegacyWeeklySelfReportRisk(null), 'NOT_MEASURED');
  assert.equal(classifyLegacyWeeklySelfReportRisk(2), 'SAFE');
  assert.equal(classifyLegacyWeeklySelfReportRisk(3), 'SAFE');
  assert.equal(classifyLegacyWeeklySelfReportRisk(4), 'WARNING');
  assert.equal(classifyLegacyWeeklySelfReportRisk(7), 'WARNING');
  assert.equal(classifyLegacyWeeklySelfReportRisk(8), 'DANGER');

  const parsed = tallyWebhookPayloadSchema.parse(payloadObj);
  const processed = processTallyWebhookPayload(parsed);
  assert.equal(processed.legacyRiskBand, 'DANGER');
  assert.equal(processed.riskModel, 'LEGACY_WEEKLY_SELF_REPORT_0_3_4_7_8_PLUS');
});
