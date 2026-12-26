/**
 * Pure retry helpers for transient Firebase Auth token-refresh / Firestore network hiccups.
 *
 * Strictly NEVER retries permission errors, missing-index errors, validation failures,
 * or Firestore quota exhaustion errors.
 */

const TRANSIENT_PATTERNS = [
  'auth/network-request-failed',
  'network-request-failed',
  'failed to fetch',
  'networkerror',
  'the client is offline',
  'code=unavailable',
  'unavailable',
  'deadline-exceeded',
];

const NON_RETRYABLE_PATTERNS = [
  'permission-denied',
  'missing or insufficient permissions',
  'quota exceeded',
  'resource-exhausted',
  'failed-precondition',
  'requires an index',
  'invalid-argument',
  'unauthenticated',
];

export function isTransientFirebaseNetworkError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '').toLowerCase()
      : '';
  const message =
    error instanceof Error
      ? error.message.toLowerCase()
      : String(error ?? '').toLowerCase();
  const combined = `${code} ${message}`;

  if (NON_RETRYABLE_PATTERNS.some((p) => combined.includes(p))) {
    return false;
  }

  return TRANSIENT_PATTERNS.some((p) => combined.includes(p));
}

export async function withTransientRetry<T>(
  operation: () => Promise<T>,
  options?: {
    maxRetries?: number;
    baseDelayMs?: number;
    sleep?: (ms: number) => Promise<void>;
    shouldRetry?: (error: unknown) => boolean;
  },
): Promise<T> {
  const maxRetries = options?.maxRetries ?? 2;
  const baseDelayMs = options?.baseDelayMs ?? 400;
  const sleep =
    options?.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const shouldRetry = options?.shouldRetry ?? isTransientFirebaseNetworkError;

  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= maxRetries || !shouldRetry(error)) {
        throw error;
      }
      const delayMs = baseDelayMs * Math.pow(2, attempt);
      attempt += 1;
      await sleep(delayMs);
    }
  }
}
