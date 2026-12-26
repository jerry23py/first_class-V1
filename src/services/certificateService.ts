import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  buildCertificateId,
  canIssueCertificate,
  certificateInputSchema,
  generateCertificatePdfBytes,
  toCertificateVerificationResult,
} from '../domain/phaseDEngine.ts';
import { db, handleFirestoreError } from '../lib/firebase.ts';
import {
  OperationType,
  type CertificateRecord,
  type CertificateVerificationResult,
  type GraduationCriteria,
  type GraduationRecord,
  type PaginatedResult,
  type SortDirection,
} from '../types/domain.ts';
import { recordAuditLog } from './firestoreService.ts';
import { fetchPaginatedCollection } from './paginationService.ts';

function mapCertificateDoc(id: string, data: Record<string, unknown>): CertificateRecord {
  return {
    id,
    ...(data as Omit<CertificateRecord, 'id'>),
  };
}

/**
 * Issues an immutable, verified certificate ONLY if all configured graduation criteria
 * are satisfied and human graduation status is graduated or alumni_active.
 * Uses a deterministic ID to strictly prevent duplicate issuance.
 */
export async function issueVerifiedCertificate(params: {
  criteria: GraduationCriteria;
  graduationRecord: GraduationRecord;
  programmeTitle: string;
  cohortName: string;
  certificateTitle: string;
  issuedDate?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<CertificateRecord> {
  const eligibility = canIssueCertificate({
    criteria: params.criteria,
    graduationRecord: params.graduationRecord,
  });
  if (!eligibility.eligible) {
    throw new Error(eligibility.reasons.join(' '));
  }

  const issuedDate = params.issuedDate ?? new Date().toISOString().slice(0, 10);
  const parsed = certificateInputSchema.safeParse({
    userId: params.graduationRecord.userId,
    studentName: params.graduationRecord.studentName,
    programmeId: params.graduationRecord.programmeId,
    programmeTitle: params.programmeTitle,
    cohortId: params.graduationRecord.cohortId,
    cohortName: params.cohortName,
    criteriaId: params.criteria.id,
    graduationRecordId: params.graduationRecord.id,
    certificateTitle: params.certificateTitle,
    issuedDate,
  });

  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || 'Certificate fields are invalid.');
  }

  const certificateId = buildCertificateId({
    cohortId: parsed.data.cohortId,
    userId: parsed.data.userId,
    criteriaId: parsed.data.criteriaId,
  });

  try {
    const certRef = doc(db, 'certificates', certificateId);
    const existing = await getDoc(certRef);
    if (existing.exists()) {
      throw new Error(`Certificate ${certificateId} has already been issued for this student and cohort criteria.`);
    }

    const payload = {
      certificateId,
      userId: parsed.data.userId,
      studentName: parsed.data.studentName,
      programmeId: parsed.data.programmeId,
      programmeTitle: parsed.data.programmeTitle,
      cohortId: parsed.data.cohortId,
      cohortName: parsed.data.cohortName,
      criteriaId: parsed.data.criteriaId,
      graduationRecordId: parsed.data.graduationRecordId,
      certificateTitle: parsed.data.certificateTitle,
      issuedDate: parsed.data.issuedDate,
      status: 'valid' as const,
      issuedBy: params.actorUid,
      createdAt: serverTimestamp(),
    };

    await setDoc(certRef, payload);

    // Sync graduation record flag so admin/student views reflect issued status
    await updateDoc(doc(db, 'graduationRecords', params.graduationRecord.id), {
      certificateIssued: true,
      reviewedBy: params.actorUid,
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'certificate_issued',
      entityType: 'certificate',
      entityId: certificateId,
      summary: `Issued verified certificate "${parsed.data.certificateTitle}" to ${parsed.data.studentName} (${parsed.data.cohortName}).`,
    });

    return {
      id: certificateId,
      ...payload,
      createdAt: new Date(),
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('already been issued')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `certificates/${certificateId}`);
  }
}

/**
 * Exact-ID verification lookup returning strictly non-PII public proof fields.
 */
export async function verifyCertificateById(
  rawCertificateId: string,
): Promise<CertificateVerificationResult | null> {
  const cleaned = rawCertificateId.trim();
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cleaned)) {
    return null;
  }
  try {
    const snap = await getDoc(doc(db, 'certificates', cleaned));
    if (!snap.exists()) return null;
    const record = mapCertificateDoc(snap.id, snap.data() as Record<string, unknown>);
    return toCertificateVerificationResult(record);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `certificates/${cleaned}`);
  }
}

export async function listMyCertificates(userId: string): Promise<CertificateRecord[]> {
  try {
    const q = query(
      collection(db, 'certificates'),
      where('userId', '==', userId),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapCertificateDoc(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'certificates');
  }
}

export async function listCertificatesPaginatedAdmin(params: {
  page: number;
  pageSize: number;
  orderDirection?: SortDirection;
  afterCursor?: unknown | null;
}): Promise<PaginatedResult<CertificateRecord>> {
  return fetchPaginatedCollection<CertificateRecord>({
    collectionPath: 'certificates',
    page: params.page,
    pageSize: params.pageSize,
    orderByField: 'createdAt',
    orderDirection: params.orderDirection ?? 'desc',
    afterCursor: params.afterCursor,
    mapDoc: mapCertificateDoc,
  });
}

/**
 * Generates and downloads a real PDF file for a verified certificate record.
 */
export async function downloadCertificatePdf(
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
): Promise<void> {
  const bytes = await generateCertificatePdfBytes(cert);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `FIRST-CLASS-Certificate-${cert.certificateId}.pdf`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
