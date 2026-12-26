import type { VerifiedFirebaseToken } from './firebaseTokenVerifier.ts';

export interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  nullValue?: null;
}

interface FirestoreRestDoc {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

function getFirestoreDocUrl(projectId: string, databaseId: string, docPath: string): string {
  const encodedPath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${encodedPath}`;
}

export async function fetchFirestoreDocAsUser(params: {
  projectId: string;
  databaseId: string;
  docPath: string;
  bearerToken: string;
}): Promise<{ ok: true; fields: Record<string, FirestoreRestValue> } | { ok: false; status: number }> {
  const url = getFirestoreDocUrl(params.projectId, params.databaseId, params.docPath);
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${params.bearerToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    return { ok: false, status: res.status };
  }
  const body = (await res.json()) as FirestoreRestDoc;
  return { ok: true, fields: body.fields ?? {} };
}

export function readFirestoreStr(fields: Record<string, FirestoreRestValue>, key: string): string {
  return typeof fields[key]?.stringValue === 'string' ? fields[key].stringValue! : '';
}

export function readFirestoreBool(fields: Record<string, FirestoreRestValue>, key: string): boolean {
  return fields[key]?.booleanValue === true;
}

export interface AdminAccessResult {
  allowed: boolean;
  isSuperAdmin: boolean;
  reason?: string;
}

/**
 * Authoritative server-side Admin & Super Admin check.
 * Honors BOTH the configured SUPER_ADMIN_EMAILS allowlist AND active `admins/{uid}`
 * records (matching firestore.rules `isActiveAdmin` / `isSuperAdmin`). Fails closed.
 */
export async function verifyAdminAccess(params: {
  verified: VerifiedFirebaseToken;
  bearerToken: string;
  projectId: string;
  databaseId: string;
  superAdminEmails: Set<string>;
  requireSuperAdmin?: boolean;
  deniedMessage?: string;
}): Promise<AdminAccessResult> {
  if (params.verified.emailVerified && params.superAdminEmails.has(params.verified.email.toLowerCase())) {
    return { allowed: true, isSuperAdmin: true };
  }

  let adminDoc: { ok: true; fields: Record<string, FirestoreRestValue> } | { ok: false; status: number };
  try {
    adminDoc = await fetchFirestoreDocAsUser({
      projectId: params.projectId,
      databaseId: params.databaseId,
      docPath: `admins/${params.verified.uid}`,
      bearerToken: params.bearerToken,
    });
  } catch {
    return {
      allowed: false,
      isSuperAdmin: false,
      reason: 'Unable to verify administrator credentials.',
    };
  }

  if (!adminDoc.ok) {
    return {
      allowed: false,
      isSuperAdmin: false,
      reason:
        params.deniedMessage ??
        (params.requireSuperAdmin
          ? 'Super Administrator access required.'
          : 'Active administrator access is required.'),
    };
  }

  const status = readFirestoreStr(adminDoc.fields, 'status');
  if (status && status !== 'active') {
    return {
      allowed: false,
      isSuperAdmin: false,
      reason: 'Administrator account is suspended or revoked.',
    };
  }

  const role = readFirestoreStr(adminDoc.fields, 'role');
  const isSuper = role === 'super_admin';

  if (params.requireSuperAdmin && !isSuper) {
    return {
      allowed: false,
      isSuperAdmin: false,
      reason: params.deniedMessage ?? 'Super Administrator access required.',
    };
  }

  return { allowed: true, isSuperAdmin: isSuper };
}

export async function verifySuperAdminAccess(params: {
  verified: VerifiedFirebaseToken;
  bearerToken: string;
  projectId: string;
  databaseId: string;
  superAdminEmails: Set<string>;
}): Promise<AdminAccessResult> {
  return verifyAdminAccess({
    ...params,
    requireSuperAdmin: true,
    deniedMessage: 'Super Administrator access required.',
  });
}
