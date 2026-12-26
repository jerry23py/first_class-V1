import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { z } from 'zod';
import { evaluateGraduationReadiness } from './ecosystemEngine.ts';
import {
  MasteryStatus,
  type CertificateRecord,
  type CertificateVerificationResult,
  type GraduationCriteria,
  type GraduationRecord,
  type PaginationMeta,
} from '../types/domain.ts';

// --- A. Pagination helpers ---

export const DEFAULT_PAGE_SIZE = 10;
export const ALLOWED_PAGE_SIZES = [10, 20, 50] as const;

export function sanitizePageSize(raw?: number): number {
  if (!raw || !Number.isFinite(raw)) return DEFAULT_PAGE_SIZE;
  const rounded = Math.round(raw);
  if ((ALLOWED_PAGE_SIZES as readonly number[]).includes(rounded)) return rounded;
  return Math.min(Math.max(rounded, 1), 50);
}

export function computePaginationMeta(params: {
  totalRecords: number;
  page: number;
  pageSize: number;
}): PaginationMeta {
  const totalRecords = Math.max(0, Math.floor(params.totalRecords));
  const pageSize = sanitizePageSize(params.pageSize);
  const totalPages = totalRecords === 0 ? 1 : Math.ceil(totalRecords / pageSize);
  const page = Math.min(Math.max(1, Math.floor(params.page)), totalPages);
  const rangeStart = totalRecords === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = totalRecords === 0 ? 0 : Math.min(page * pageSize, totalRecords);

  return {
    page,
    pageSize,
    totalRecords,
    totalPages,
    hasPrev: page > 1,
    hasNext: page < totalPages,
    rangeStart,
    rangeEnd,
  };
}

// --- Deterministic compact hash (browser + Node safe, zero crypto dependency) ---
function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function safeSegment(raw: string, maxLen = 28): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen);
  return cleaned || 'id';
}

// --- B. Certificate issuance, verification & PDF export ---

export const certificateInputSchema = z.object({
  userId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  studentName: z.string().trim().min(2, 'Student name is required.').max(120),
  programmeId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  programmeTitle: z.string().trim().min(2, 'Programme title is required.').max(160),
  cohortId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  cohortName: z.string().trim().min(2, 'Cohort name is required.').max(140),
  criteriaId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  graduationRecordId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  certificateTitle: z.string().trim().min(3, 'Certificate title must be at least 3 characters.').max(160),
  issuedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Issued date must be YYYY-MM-DD.'),
});

/**
 * Deterministic certificate identifier scoped to cohort + student + criteria.
 * Prevents duplicate certificates for the same student completing the same cohort criteria.
 */
export function buildCertificateId(params: {
  cohortId: string;
  userId: string;
  criteriaId: string;
}): string {
  const raw = `${params.cohortId}|${params.userId}|${params.criteriaId}`;
  const digest = fnv1aHex(raw);
  const digest2 = fnv1aHex(`fc:${raw}`);
  const cohPart = safeSegment(params.cohortId, 20);
  return `FC-${cohPart}-${digest.toUpperCase()}${digest2.slice(0, 4).toUpperCase()}`;
}

export interface CertificateEligibilityResult {
  eligible: boolean;
  reasons: string[];
}

/**
 * Strict issuance gate: certificates are NEVER issued from video viewing alone.
 * Requires configured criteria with certificateEnabled, all thresholds satisfied,
 * AND human-approved graduation/alumni status.
 */
export function canIssueCertificate(params: {
  criteria: GraduationCriteria | null | undefined;
  graduationRecord: GraduationRecord | null | undefined;
}): CertificateEligibilityResult {
  const reasons: string[] = [];
  const { criteria, graduationRecord } = params;

  if (!criteria) {
    reasons.push('No graduation criteria record found.');
    return { eligible: false, reasons };
  }
  if (!graduationRecord) {
    reasons.push('No human-reviewed graduation record found for this student.');
    return { eligible: false, reasons };
  }
  if (criteria.status !== 'active') {
    reasons.push('Graduation criteria must be active before issuing a certificate.');
  }
  if (!criteria.certificateEnabled) {
    reasons.push('Certificate issuance is not enabled on the selected graduation criteria.');
  }
  if (graduationRecord.criteriaId !== criteria.id) {
    reasons.push('Graduation record does not match the selected criteria.');
  }
  if (graduationRecord.status !== 'graduated' && graduationRecord.status !== 'alumni_active') {
    reasons.push('Student status must be Graduated or Alumni (active) after human review.');
  }

  const readiness = evaluateGraduationReadiness({
    criteria,
    observedBlocksCount: graduationRecord.observedBlocksCount,
    observedAssignmentsCount: graduationRecord.observedAssignmentsCount,
    observedMasteryCount: graduationRecord.observedMasteryCount,
    observedAttendanceCount: graduationRecord.observedAttendanceCount,
  });

  if (!readiness.allCriteriaMet) {
    reasons.push(...readiness.gaps);
  }

  return {
    eligible: reasons.length === 0,
    reasons,
  };
}

/**
 * Strips internal identifiers and returns strictly non-PII verification proof fields.
 */
export function toCertificateVerificationResult(
  cert: Pick<
    CertificateRecord,
    | 'certificateId'
    | 'studentName'
    | 'programmeTitle'
    | 'cohortName'
    | 'certificateTitle'
    | 'issuedDate'
    | 'status'
  >,
): CertificateVerificationResult {
  return {
    certificateId: cert.certificateId,
    studentName: cert.studentName,
    programmeTitle: cert.programmeTitle,
    cohortName: cert.cohortName,
    certificateTitle: cert.certificateTitle,
    issuedDate: cert.issuedDate,
    status: cert.status,
  };
}

/**
 * Sanitizes text to WinAnsi-safe ASCII/Latin-1 characters for pdf-lib StandardFonts.
 */
function toPdfSafeText(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00B7/g, ' | ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

/**
 * Generates genuine binary PDF certificate bytes (Landscape A4) via pdf-lib.
 */
export async function generateCertificatePdfBytes(
  cert: Pick<
    CertificateRecord,
    | 'certificateId'
    | 'studentName'
    | 'programmeTitle'
    | 'cohortName'
    | 'certificateTitle'
    | 'issuedDate'
    | 'status'
  >,
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(toPdfSafeText(`${cert.certificateTitle} - ${cert.studentName}`));
  pdfDoc.setAuthor('FIRST CLASS');
  pdfDoc.setSubject(toPdfSafeText(`Verified Certificate ${cert.certificateId}`));
  pdfDoc.setCreator('FIRST CLASS Academic Intelligence Operating System');

  const page = pdfDoc.addPage([841.89, 595.28]); // A4 Landscape
  const { width, height } = page.getSize();

  const fontSerifBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const fontSerif = await pdfDoc.embedFont(StandardFonts.TimesRoman);
  const fontSans = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontSansBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  const navy = rgb(0.118, 0.227, 0.373); // #1E3A5F
  const ink = rgb(0.078, 0.102, 0.129); // #141A21
  const slate = rgb(0.357, 0.4, 0.459); // #5B6675
  const ruleColor = rgb(0.863, 0.882, 0.906); // #DCE1E7
  const paper = rgb(0.985, 0.988, 0.992); // subtle off-white

  // Background
  page.drawRectangle({
    x: 0,
    y: 0,
    width,
    height,
    color: paper,
  });

  // Outer institutional border
  page.drawRectangle({
    x: 28,
    y: 28,
    width: width - 56,
    height: height - 56,
    borderColor: navy,
    borderWidth: 2,
  });

  // Inner hairline frame
  page.drawRectangle({
    x: 38,
    y: 38,
    width: width - 76,
    height: height - 76,
    borderColor: ruleColor,
    borderWidth: 1,
  });

  // Top navy accent band
  page.drawRectangle({
    x: 38,
    y: height - 50,
    width: width - 76,
    height: 12,
    color: navy,
  });

  const drawCentered = (
    text: string,
    y: number,
    font: typeof fontSerif,
    size: number,
    color = ink,
  ) => {
    const safe = toPdfSafeText(text);
    const textWidth = font.widthOfTextAtSize(safe, size);
    page.drawText(safe, {
      x: (width - textWidth) / 2,
      y,
      size,
      font,
      color,
    });
  };

  drawCentered('FIRST CLASS', height - 108, fontSerifBold, 26, navy);
  drawCentered(
    'ACADEMIC INTELLIGENCE OPERATING SYSTEM',
    height - 129,
    fontSansBold,
    9,
    slate,
  );

  // Horizontal divider
  page.drawLine({
    start: { x: 180, y: height - 150 },
    end: { x: width - 180, y: height - 150 },
    thickness: 0.8,
    color: ruleColor,
  });

  drawCentered(cert.certificateTitle.toUpperCase(), height - 190, fontSansBold, 12, navy);
  drawCentered('This certifies that', height - 224, fontSerif, 14, slate);
  drawCentered(cert.studentName, height - 278, fontSerifBold, 34, ink);

  // Name underline
  page.drawLine({
    start: { x: 190, y: height - 292 },
    end: { x: width - 190, y: height - 292 },
    thickness: 1,
    color: navy,
  });

  drawCentered(
    'has satisfied the approved programme completion and competency assessment requirements for',
    height - 326,
    fontSerif,
    13,
    slate,
  );

  drawCentered(cert.programmeTitle, height - 364, fontSerifBold, 22, navy);
  drawCentered(`Cohort: ${cert.cohortName}`, height - 392, fontSans, 11, slate);

  drawCentered(
    'Verified against rubric-based assessments and approved human graduation review.',
    height - 422,
    fontSans,
    9,
    slate,
  );

  // Footer metadata columns
  const footerY = 104;
  page.drawLine({
    start: { x: 76, y: footerY + 26 },
    end: { x: width - 76, y: footerY + 26 },
    thickness: 0.8,
    color: ruleColor,
  });

  // Left: Issued Date
  page.drawText('ISSUED DATE', { x: 84, y: footerY + 8, size: 8, font: fontSansBold, color: slate });
  page.drawText(toPdfSafeText(cert.issuedDate), {
    x: 84,
    y: footerY - 10,
    size: 12,
    font: fontMono,
    color: ink,
  });

  // Center: Status
  const statusLabel = cert.status === 'valid' ? 'VERIFIED & VALID' : 'REVOKED';
  const statusW = fontSansBold.widthOfTextAtSize(statusLabel, 11);
  page.drawText('STATUS', {
    x: (width - fontSansBold.widthOfTextAtSize('STATUS', 8)) / 2,
    y: footerY + 8,
    size: 8,
    font: fontSansBold,
    color: slate,
  });
  page.drawText(statusLabel, {
    x: (width - statusW) / 2,
    y: footerY - 10,
    size: 11,
    font: fontSansBold,
    color: cert.status === 'valid' ? navy : rgb(0.6, 0.106, 0.106),
  });

  // Right: Unique Certificate ID
  const idLabelW = fontSansBold.widthOfTextAtSize('CERTIFICATE ID', 8);
  const idValue = toPdfSafeText(cert.certificateId);
  const idValW = fontMono.widthOfTextAtSize(idValue, 11);
  page.drawText('CERTIFICATE ID', {
    x: width - 84 - idLabelW,
    y: footerY + 8,
    size: 8,
    font: fontSansBold,
    color: slate,
  });
  page.drawText(idValue, {
    x: width - 84 - idValW,
    y: footerY - 10,
    size: 11,
    font: fontMono,
    color: ink,
  });

  drawCentered(
    'Verify authenticity inside FIRST CLASS using the unique Certificate ID above.',
    56,
    fontSans,
    8.5,
    slate,
  );

  return pdfDoc.save();
}

// --- C. Video Playback-Position Resume ---

export const PLAYBACK_COMPLETION_RATIO = 0.9;
export const PLAYBACK_RESUME_MIN_SECONDS = 5;
export const PLAYBACK_SAVE_INTERVAL_SECONDS = 10;

export const playbackProgressInputSchema = z.object({
  userId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  cohortId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  weekId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  blockId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  positionSeconds: z.number().finite().min(0).max(86400),
  durationSeconds: z.number().finite().min(0).max(86400),
  completed: z.boolean(),
});

/**
 * Deterministic progress document ID scoped to enrolment cohort + week + block.
 * Stored under /users/{userId}/playbackProgress/{progressId}.
 */
export function buildPlaybackProgressId(params: {
  cohortId: string;
  weekId: string;
  blockId: string;
}): string {
  const raw = `${params.cohortId}|${params.weekId}|${params.blockId}`;
  const full = `pb_${safeSegment(params.cohortId, 24)}_${safeSegment(params.weekId, 24)}_${safeSegment(params.blockId, 24)}`;
  if (full.length <= 120) return full;
  return `pb_${fnv1aHex(raw)}_${fnv1aHex(`wk:${raw}`)}`;
}

export function resolveCompletionThresholdRatio(videoCompletionPercent?: number): number {
  if (typeof videoCompletionPercent === 'number' && Number.isFinite(videoCompletionPercent)) {
    const clamped = Math.max(10, Math.min(100, videoCompletionPercent));
    return clamped / 100;
  }
  return PLAYBACK_COMPLETION_RATIO;
}

export function isPlaybackCompleted(params: {
  positionSeconds: number;
  durationSeconds: number;
  completed?: boolean;
  completionThresholdRatio?: number;
}): boolean {
  if (params.completed) return true;
  const ratio =
    typeof params.completionThresholdRatio === 'number' &&
    Number.isFinite(params.completionThresholdRatio)
      ? Math.max(0.1, Math.min(1, params.completionThresholdRatio))
      : PLAYBACK_COMPLETION_RATIO;
  if (params.durationSeconds > 0 && params.positionSeconds / params.durationSeconds >= ratio) {
    return true;
  }
  return false;
}

export function shouldOfferResume(params: {
  positionSeconds: number;
  durationSeconds: number;
  completed?: boolean;
  completionThresholdRatio?: number;
}): boolean {
  if (isPlaybackCompleted(params)) return false;
  return params.positionSeconds >= PLAYBACK_RESUME_MIN_SECONDS;
}

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function parseTimestampInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const val = Number(trimmed);
    return val >= 0 && val <= 86400 ? val : null;
  }
  const parts = trimmed.split(':');
  if (parts.length === 2 || parts.length === 3) {
    const nums = parts.map((p) => Number(p));
    if (nums.some((n) => !Number.isInteger(n) || n < 0)) return null;
    if (parts.length === 2) {
      if (nums[1] >= 60) return null;
      const total = nums[0] * 60 + nums[1];
      return total <= 86400 ? total : null;
    }
    if (nums[1] >= 60 || nums[2] >= 60) return null;
    const total = nums[0] * 3600 + nums[1] * 60 + nums[2];
    return total <= 86400 ? total : null;
  }
  return null;
}

export function buildResumedMediaUrl(
  rawUrl: string,
  seconds: number,
  kind: 'platform_video' | 'youtube' | 'vimeo' | 'direct_video' | 'external' | 'none',
): string {
  const safeSeconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  if (!rawUrl || safeSeconds < PLAYBACK_RESUME_MIN_SECONDS) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (kind === 'youtube') {
      if (parsed.pathname.includes('/embed/')) {
        parsed.searchParams.set('start', String(safeSeconds));
      } else {
        parsed.searchParams.set('t', `${safeSeconds}s`);
      }
      return parsed.toString();
    }
    if (kind === 'vimeo') {
      parsed.hash = `t=${safeSeconds}s`;
      return parsed.toString();
    }
    if (kind === 'direct_video' || kind === 'platform_video') {
      parsed.hash = `t=${safeSeconds}`;
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Architectural invariant: playback progress NEVER awards competency mastery.
 */
export function resolveMasteryFromPlayback(): MasteryStatus {
  return MasteryStatus.NOT_ASSESSED;
}
