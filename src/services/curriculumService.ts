import { auth } from '../lib/firebase.ts';

export interface GatedWeekGatePayload {
  isUnlocked: boolean;
  lockReason?: string | null;
  state?: string;
}

/**
 * Authoritative client wrapper for server-gated curriculum week content.
 * Separated from courseImportService.ts so Programme Delivery and Course Import
 * each own a single clear service module.
 */
export async function fetchGatedWeekContent(params: {
  cohortId: string;
  weekId: string;
}): Promise<
  | { ok: true; blocks: unknown[]; gate: GatedWeekGatePayload | null }
  | { ok: false; status: number; error: string; gate: GatedWeekGatePayload | null }
> {
  const user = auth.currentUser;
  if (!user) {
    return { ok: false, status: 401, error: 'Authentication required.', gate: null };
  }
  const token = await user.getIdToken();
  const res = await fetch(
    `/api/curriculum/${encodeURIComponent(params.cohortId)}/weeks/${encodeURIComponent(params.weekId)}/content`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    },
  );
  const body = (await res.json().catch(() => ({}))) as {
    blocks?: unknown[];
    error?: string;
    gate?: GatedWeekGatePayload | null;
  };
  const gate =
    body.gate && typeof body.gate === 'object' && typeof body.gate.isUnlocked === 'boolean'
      ? body.gate
      : null;
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: body.error || 'Unable to verify access for this week.',
      gate,
    };
  }
  return { ok: true, blocks: Array.isArray(body.blocks) ? body.blocks : [], gate };
}
